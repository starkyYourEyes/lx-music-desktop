// Adapted from fssdyql/LX-music-BLive-desktop (feeaea7), transitions.ts.
// Use native media events outside fades and the tail window. Each instance
// belongs to one element and is retired before a preloaded element takes over.
type GetSource = () => MediaElementAudioSourceNode

// Read each channel separately: downmixing can cancel out-of-phase stereo.
const createMeter = (source: MediaElementAudioSourceNode) => {
  const splitter = source.context.createChannelSplitter(2)
  const meters = [0, 1].map(channel => {
    const meter = source.context.createAnalyser()
    meter.fftSize = 4096
    splitter.connect(meter, channel)
    return meter
  })
  source.connect(splitter)
  const data = new Float32Array(4096)
  return {
    silent: (volume: number) => {
      if (source.context.state != 'running') return false
      // Allow a low noise floor (-54 dBFS RMS), but keep transients above -40 dBFS.
      const energyLimit = data.length * (volume * 0.002) ** 2
      for (const meter of meters) {
        meter.getFloatTimeDomainData(data)
        let energy = 0
        for (const sample of data) {
          if (Math.abs(sample) > volume * 0.01) return false
          energy += sample * sample
        }
        if (energy > energyLimit) return false
      }
      return true
    },
    close: () => {
      source.disconnect(splitter)
      splitter.disconnect()
    },
  }
}

type Action = 'pause' | 'change' | 'seek' | 'resume' | 'tail'

export const createTransitions = (audio: HTMLAudioElement, getSource: GetSource, onSilentEnd: () => void) => {
  let duration = 0
  let skipTail = false
  let playing = !audio.paused && audio.readyState >= 3
  let skipped = false
  let baseVolume = audio.volume
  let level = 1
  let action: Action | null = null
  let rampTimer: ReturnType<typeof setTimeout> | undefined
  let tailTimer: ReturnType<typeof setTimeout> | undefined
  let meter: ReturnType<typeof createMeter> | undefined
  let silentSince = -1
  let seekTarget: number | null = null
  let seekIn = false
  let change: PromiseWithResolvers<void> | null = null

  const setLevel = (value: number) => {
    level = value
    // Keep the existing output path, including a non-default element sink.
    audio.volume = baseVolume * level
  }
  const releaseMeter = () => {
    clearTimeout(tailTimer)
    tailTimer = undefined
    meter?.close()
    meter = undefined
    silentSince = -1
  }
  const cancelRamp = () => {
    clearTimeout(rampTimer)
    action = null
  }
  const stop = () => {
    releaseMeter()
    cancelRamp()
    change?.resolve()
    change = null
    seekTarget = null
    playing = skipped = seekIn = false
    setLevel(1)
  }
  const finish = (current: Action) => {
    cancelRamp()
    if (current == 'change') {
      playing = false
      change?.resolve()
    } else if (current == 'pause') {
      playing = false
      audio.pause()
    } else if (current == 'seek') {
      const target = seekTarget
      seekTarget = null
      if (target != null) audio.currentTime = target
      if (!audio.seeking) resume()
    } else if (current == 'resume') checkTail()
  }
  const fade = (next: Action, ms: number) => {
    if (action == next) return
    releaseMeter()
    cancelRamp()
    const to = next == 'resume' ? 1 : 0
    const from = level
    if (!ms || from == to || !playing || audio.paused || audio.ended) {
      if (ms) setLevel(to)
      finish(next)
      return
    }
    action = next
    const start = performance.now()
    const tick = () => {
      const elapsed = performance.now() - start
      if (elapsed >= ms) {
        setLevel(to)
        finish(next)
        return
      }
      const t = elapsed / ms
      setLevel(from + (to - from) * t * t * (3 - 2 * t))
      rampTimer = setTimeout(tick, Math.min(10, Math.ceil(ms - elapsed)))
    }
    tick()
  }
  const checkTail = () => {
    clearTimeout(tailTimer)
    tailTimer = undefined
    const time = audio.currentTime
    const remaining = audio.duration - time
    if (action != null || change != null || skipped || !playing || audio.loop || audio.paused || audio.ended || audio.seeking ||
        audio.readyState < 3 || !Number.isFinite(remaining) || remaining <= 0 || !(audio.playbackRate > 0)) {
      releaseMeter()
      return
    }
    const remainingMs = remaining * 1000 / audio.playbackRate
    if (duration && remainingMs <= duration) {
      fade('tail', remainingMs)
      return
    }
    if (skipTail && !audio.muted && baseVolume >= 0.001 && remaining <= Math.min(8, audio.duration * 0.15)) {
      if (!meter) {
        const source = getSource()
        meter = createMeter(source)
        if (source.context.state == 'suspended') {
          void (source.context as AudioContext).resume().catch(console.error)
        }
      }
      if (!meter.silent(baseVolume)) silentSince = -1
      else if (silentSince < 0 || time < silentSince) silentSince = time
      else if (time - silentSince >= 0.5 * audio.playbackRate) {
        // Seeking to duration can get stuck at the last decodable frame.
        skipped = true
        releaseMeter()
        audio.pause()
        onSilentEnd()
        return
      }
      tailTimer = setTimeout(checkTail, 40)
    } else {
      releaseMeter()
      // timeupdate can be 250 ms apart, longer than the shortest fade.
      if (duration && remainingMs <= duration + 500) {
        tailTimer = setTimeout(checkTail, Math.max(10, Math.ceil(remainingMs - duration)))
      }
    }
  }
  const resume = () => {
    if (!playing || change != null || skipped || action == 'seek' || audio.seeking || audio.paused) return
    const ms = seekIn ? Math.min(45, duration) : duration
    seekIn = false
    if (level < 1 || action == 'pause') fade('resume', ms)
    else if (!action) checkTail()
  }
  const resetTail = () => {
    releaseMeter()
    if (action == 'tail' || (!action && playing && level == 0 && !seekIn && !change)) {
      cancelRamp()
      setLevel(1)
    }
  }
  const suspend = () => {
    playing = false
    releaseMeter()
    if (action == 'resume' || action == 'tail') cancelRamp()
  }
  const listeners: Record<string, () => void> = {
    playing() {
      if (change != null || skipped || audio.paused) return
      playing = true
      if (action != 'pause') resume()
    },
    seeking: resetTail,
    seeked() {
      if (seekIn && audio.readyState >= 3 && action != 'pause') resume()
    },
    ratechange: resetTail,
    timeupdate: checkTail,
    waiting: suspend,
    pause: suspend,
    ended: suspend,
    emptied: suspend,
    error: suspend,
  }
  for (const [name, fn] of Object.entries(listeners)) audio.addEventListener(name, fn)

  return {
    configure(ms: number, skip: boolean) {
      releaseMeter()
      duration = ms > 0 && Number.isFinite(ms) ? Math.max(50, Math.min(1000, ms)) : 0
      skipTail = skip
      if (!duration) {
        if (action) finish(action)
        setLevel(1)
      }
      checkTail()
    },
    prepare(shouldPlay: boolean) {
      stop()
      if (duration && shouldPlay) setLevel(0)
    },
    fadeOut() {
      if (!duration || !playing || audio.paused || audio.ended) return null
      if (!change) {
        seekTarget = null
        change = Promise.withResolvers()
        fade('change', duration)
      }
      return change
    },
    play() {
      if (change) return
      if (skipped) {
        skipped = false
        audio.currentTime = 0
      }
      if (action == 'pause') {
        cancelRamp()
        resume()
      }
      if (audio.paused && duration) setLevel(0)
      void audio.play().catch(() => {})
    },
    pause() {
      if (change) return
      seekTarget = null
      seekIn = false
      fade('pause', duration)
    },
    seek(time: number, interactive: boolean) {
      if (change != null || !Number.isFinite(time)) return
      resetTail()
      skipped = false
      if (interactive && duration && playing && !audio.paused && action != 'pause') {
        seekTarget = time
        seekIn = true
        fade('seek', Math.min(35, duration / 2))
      } else {
        if (action == 'seek') {
          cancelRamp()
          seekTarget = null
        }
        audio.currentTime = time
        if (seekIn && !audio.seeking && action != 'pause') resume()
      }
    },
    position: () => change ? 0 : seekTarget ?? audio.currentTime,
    pausing: () => action == 'pause',
    changing: () => change != null,
    suppressEnded: () => skipped || change != null || action == 'pause',
    volume(value: number) {
      baseVolume = value
      setLevel(level)
      releaseMeter()
    },
    resetTail,
    releaseMeter,
    stop,
    dispose() {
      stop()
      for (const [name, fn] of Object.entries(listeners)) audio.removeEventListener(name, fn)
    },
  }
}
