import type { PlaybackResource } from '@renderer/core/music/playback/coordinator'
import type { FeatureLoadMode } from '@common/performance/featurePolicy'
import type { createTransitions } from './transitions'

interface HTMLAudioElementChrome extends HTMLAudioElement {
  setSinkId: (id: string) => Promise<void>
}
// TS 5.9's lib.dom lacks AudioContext.setSinkId and the sinkId option (Chromium >= 110). '' selects the default output.
interface AudioContextChrome extends AudioContext {
  setSinkId: (id: string) => Promise<void>
}
interface AudioContextOptionsChrome extends AudioContextOptions {
  sinkId?: string
}
export type PlayerResourceContext = PlaybackResource & { resourceGeneration: number }

export interface ResourceMediaEvent {
  resource: PlayerResourceContext
  currentSrc: string
}

export interface SetResourceOptions {
  startTime?: number
  shouldPlay?: boolean
  resource: PlaybackResource
  preloadedAudio?: HTMLAudioElement | null
  crossfadeMs?: number
}

export interface PlayerResourceController {
  setResource: (url: string, options: SetResourceOptions) => PlayerResourceContext
  fadeOut: () => { promise: Promise<void> } | null
  setPlaybackIntent: (play: boolean) => boolean
  /** Whether the current song is meant to sound, or is only loaded ahead or paused */
  getPlaybackIntent: () => boolean
  setStop: () => void
  getResourceContext: () => PlayerResourceContext | null
  replaceResourceContext: (expected: PlayerResourceContext, resource: PlaybackResource) => boolean
  clearResourceIf: (expected: PlaybackResource | PlayerResourceContext) => boolean
  isCurrentResourceEvent: (event: PlayerResourceContext, currentSrc: string) => boolean
  onCanplay: (handler: (event: ResourceMediaEvent) => void) => () => void
  onError: (handler: (event: ResourceMediaEvent) => void) => () => void
  onLoadstart: (handler: (event: ResourceMediaEvent) => void) => () => void
  onLoadeddata: (handler: (event: ResourceMediaEvent) => void) => () => void
  onWaiting: (handler: (event: ResourceMediaEvent) => void) => () => void
}

export type CreatePlayerResourceController = (deps: {
  audio: HTMLAudioElement
  transitions?: () => ReturnType<typeof createTransitions> | undefined
  adoptAudio?: (next: HTMLAudioElement, crossfadeMs: number) => Promise<void>
  cancelMix?: () => void
  canonicalizeUrl: (value: string) => string
}) => PlayerResourceController

let audio: HTMLAudioElementChrome | null = null
const audioListeners = new Map<string, Set<EventListener>>()
const addAudioListener = (name: string, listener: EventListener) => {
  let listeners = audioListeners.get(name)
  if (!listeners) audioListeners.set(name, listeners = new Set())
  listeners.add(listener)
  audio?.addEventListener(name, listener)
}
const removeAudioListener = (name: string, listener: EventListener) => {
  audioListeners.get(name)?.delete(listener)
  audio?.removeEventListener(name, listener)
}
let audioContext: AudioContextChrome
let mediaSource: MediaElementAudioSourceNode
let analyser: AnalyserNode | null = null
// https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext
// https://benzleung.gitbooks.io/web-audio-api-mini-guide/content/chapter5-1.html
// Same shape as EqBand in @common/soundEffect/types; this module takes no imports.
interface EqBand {
  type: 'peaking' | 'lowshelf' | 'highshelf'
  freq: number
  gain: number
  q: number
}
interface EqualizerInput {
  /** Correction bands first, then scene bands. */
  bands: readonly EqBand[]
  /** Linear gain ahead of the filters. */
  preamp: number
}
// A headphone correction (up to 16 bands) followed by a scene (up to 16 bands)
const EQ_MAX_BANDS = 32
const EQ_BAND_TYPES: ReadonlySet<string> = new Set(['peaking', 'lowshelf', 'highshelf'])
// A change in the number or types of bands builds a new chain beside the old one and crossfades:
// the preamp first drops to the lower of the two preamps (10 ms), the chains crossfade (30 ms),
// then the preamp moves to its new value (10 ms).
const EQ_CROSSFADE_START = 0.01
const EQ_CROSSFADE_END = 0.04
const EQ_CROSSFADE_PREAMP_END = 0.05
// How long a faded-out chain stays connected. Its output is already exactly 0 after the crossfade,
// so this is only margin: for the audio clock lagging the timers, and for the filters' own ringing
// to die away (time constant Q / (π f), 160 ms at the extreme Q 10 at 20 Hz).
const EQ_RETIRE_DELAY = 0.3
// One filter chain: preamp → filters → output gain → equalizerOutputNode.
interface EqualizerChain {
  filters: BiquadFilterNode[]
  output: GainNode
}
// The audible chain; unset until the effects graph exists.
let equalizerChain: EqualizerChain
// The previous chain while it fades out and until it is disconnected; at most one.
let retiringEqualizerChain: EqualizerChain | null = null
// Audio time at which the running crossfade ends; inputs arriving before then wait for it.
let equalizerCrossfadeEnd = 0
let equalizerInputPending = false
let equalizerChainTimer: ReturnType<typeof setTimeout> | null = null
// 半音
// export const semitones = [-1.5, -1, -0.5, 0.5, 1, 1.5, 2, 2.5, 3, 3.5] as const

// Dry path of the reverb section.
let convolverSourceGainNode: GainNode
// Feeds every impulse slot; fed by the EQ output (or the pitch shifter).
let reverbSendNode: GainNode
interface AudioTask { timer: ReturnType<typeof setTimeout> | null }
// One impulse: send → input gain → convolver → output (wet) gain → space mix.
interface ReverbSlot {
  buffer: AudioBuffer
  input: GainNode
  convolver: ConvolverNode
  output: GainNode
  task: AudioTask | null
}
// The audible impulse, and older ones still ringing out after a change.
let reverbSlot: ReverbSlot | null = null
let retiringReverbSlots: ReverbSlot[] = []
// The gains the reverb section is set to (the dry gain is 1 without an impulse).
let convolverDryGain = 1
let convolverWetGain = 0
// Dry and wet summed; feeds the panner and, while panning is off, its bypass.
let spaceMixNode: GainNode
let pannerOutputGainNode: GainNode
let pannerBypassGainNode: GainNode
// Changes in the reverb and panner glide instead of stepping: gains settle in about 15 ms,
// impulses and the panner bypass crossfade over 20 ms.
const SPACE_TIME_CONSTANT = 0.005
const SPACE_CROSSFADE = 0.02
// Stopping the panner draws the source back to the centre over this time before it is bypassed.
const PANNER_STOP_RAMP = 0.1
// A panner just switched to HRTF starts its output abruptly a few milliseconds late; it stays
// bypassed until then.
const PANNER_WARMUP = 0.05
// Impulses left ringing out at once; beyond this the oldest is faded out.
const REVERB_MAX_RETIRING = 2
// Kept a little past the end of its tail before an impulse is disconnected.
const REVERB_RETIRE_MARGIN = 0.05
let gainNode: GainNode
let limiter: DynamicsCompressorNode
let limiterMakeupGainNode: GainNode
let originalGainNode: GainNode
let equalizerGainNode: GainNode
// Where every chain ends; feeds the pitch shifter when attached, otherwise the reverb inputs.
let equalizerOutputNode: GainNode
let soundEffectMode: 'original' | 'effects' = 'effects'
let panner: PannerNode
let pitchShifterNode: AudioWorkletNode
let pitchShifterNodePitchFactor: AudioParam | null
let pitchShifterNodeLoadStatus: 'none' | 'loading' | 'unconnect' | 'connected' = 'none'
let pitchShifterNodeTempValue = 1
let pitchWorkletPromise: Promise<void> | null = null
let pitchWorkletLoaded = false
let pitchLoadGeneration = 0
let effectLoadError: string | null = null
let defaultChannelCount = 2
export const soundR = 0.5
// Safety limiter at the end of the effects branch: transparent below -1 dBFS.
export const LIMITER_THRESHOLD_DB = -1
export const LIMITER_KNEE = 0
export const LIMITER_RATIO = 20
export const LIMITER_ATTACK = 0.003
export const LIMITER_RELEASE = 0.1
// Cancels Chromium's automatic makeup gain, (1 / fullRangeGain) ** 0.6 = 10 ** (0.95 * 0.6 / 20) ≈ 1.06782
// by the spec formula; 1.0678084 is what Electron's compressor actually applies (measured offline).
export const LIMITER_MAKEUP_GAIN = 1 / 1.0678084

type AudioFeature = 'soundEffects' | 'audioVisualization'
let featurePolicy: Record<AudioFeature, FeatureLoadMode> = {
  soundEffects: 'onDemand', audioVisualization: 'onDemand',
}
// Once the element feeds a media source, only the context's sink decides where it plays.
let outputDeviceId = 'default'
const contextSinkId = (id: string) => id == 'default' ? '' : id
let maxOutputChannels = false
let tailDetectionEnabled = false
let analyserUsers = 0
let effectDisposalTimer: ReturnType<typeof setTimeout> | null = null
// The latest setEqualizer input, applied whenever the effects graph is (re)built or reactivated.
let savedEqualizer: EqualizerInput = { bands: [], preamp: 1 }
const featureListeners = new Set<() => void>()
const effectsAllowed = () => featurePolicy.soundEffects != 'off'
const effectsActive = () => effectsAllowed() && soundEffectMode == 'effects'
const notifyFeatureState = () => { for (const listener of featureListeners) listener() }

export const getAudioFeatureState = () => {
  const outputRemovable = audioContext != null && !maxOutputChannels && !tailDetectionEnabled &&
    featurePolicy.soundEffects == 'off' && featurePolicy.audioVisualization == 'off'
  const effectsRestartRequired = featurePolicy.soundEffects == 'off' && (outputRemovable || pitchWorkletLoaded || advancedModuleLoaded)
  return {
    effectsLoaded: equalizerChain != null,
    effectsActive: equalizerChain != null && effectsActive(),
    analyserLoaded: analyser != null,
    analyserActive: analyser != null && analyserUsers > 0,
    error: effectLoadError,
    // The media source cannot be detached from its element. Never close its context:
    // only a new player can remove it, and maximum-channel output still needs it.
    restartRequired: outputRemovable || effectsRestartRequired,
    effectsRestartRequired,
    visualizationRestartRequired: outputRemovable,
  }
}

export const subscribeAudioFeatureState = (listener: () => void) => {
  featureListeners.add(listener)
  return () => { featureListeners.delete(listener) }
}

const releaseAnalyser = () => {
  if (!analyser) return
  mediaSource.disconnect(analyser)
  analyser.disconnect()
  analyser = null
  notifyFeatureState()
}

export const setAudioFeaturePolicy = (policy: typeof featurePolicy) => {
  featurePolicy = { ...policy }
  if (policy.audioVisualization == 'off' ||
    (policy.audioVisualization != 'resident' && !analyserUsers)) releaseAnalyser()
  applySoundEffectMode()
  if (!effectsActive()) releaseEffects()
  notifyFeatureState()
}

export const prepareAudioFeature = (feature: AudioFeature) => {
  if (featurePolicy[feature] != 'resident') return
  if (feature == 'soundEffects') initEffectNodes()
  else getAnalyser()
  notifyFeatureState()
}

export const acquireAnalyser = () => {
  const node = getAnalyser()
  if (!node) return null
  analyserUsers++
  notifyFeatureState()
  let released = false
  return {
    analyser: node,
    release() {
      if (released) return
      released = true
      analyserUsers--
      if (!analyserUsers && featurePolicy.audioVisualization != 'resident') releaseAnalyser()
      notifyFeatureState()
    },
  }
}


let transitions: ReturnType<typeof createTransitions> | undefined
let attachTransitions: (() => void) | undefined
const silentEndListeners = new Set<() => void>()

// Only the current and the already-buffered element participate. The retiring
// element keeps its existing output path until the handoff is complete.
let mix: { finish: () => void, volume: (value: number) => void, outgoing: HTMLAudioElement } | undefined
export const isCrossfading = () => mix != null
export const cancelCrossfade = () => { mix?.finish() }
export const getCrossfadeMs = (seconds: number) => {
  if (!audio || mix != null || audio.paused || audio.ended || audio.seeking || audio.loop || audio.readyState < 3) return 0
  if (transitions && (transitions.pausing() || transitions.changing())) return 0
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  const ms = (audio.duration - audio.currentTime) * 1000 / audio.playbackRate
  return ms >= 150 && ms <= Math.min(10, seconds) * 1000 ? ms : 0
}

const releaseAudio = (element: HTMLAudioElement, source?: MediaElementAudioSourceNode) => {
  source?.disconnect()
  element.autoplay = false
  element.pause()
  element.removeAttribute('src')
  element.load()
}

const startCrossfade = (
  outgoing: HTMLAudioElement, incoming: HTMLAudioElement, source: MediaElementAudioSourceNode | undefined, duration: number,
) => {
  let volume = incoming.volume
  let timer: ReturnType<typeof setTimeout>
  let started = false
  let fraction = 0
  const startVolume = volume ? outgoing.volume / volume : 1
  const render = () => {
    const angle = fraction * Math.PI / 2
    outgoing.volume = Math.min(1, volume * startVolume * Math.cos(angle))
    incoming.volume = volume * Math.sin(angle)
  }
  const finish = () => {
    if (mix?.outgoing !== outgoing) return
    mix = undefined
    clearTimeout(timer)
    for (const el of [incoming, outgoing]) {
      for (const event of ['ended', 'error', 'pause', 'emptied']) el.removeEventListener(event, finish)
    }
    incoming.removeEventListener('playing', begin)
    releaseAudio(outgoing, source)
    incoming.volume = volume
  }
  const begin = () => {
    if (started || mix?.outgoing !== outgoing) return
    started = true
    clearTimeout(timer)
    const start = performance.now()
    const ms = Math.min(duration, (outgoing.duration - outgoing.currentTime) * 1000 / outgoing.playbackRate)
    const tick = () => {
      const elapsed = performance.now() - start
      if (!(elapsed < ms)) {
        finish()
        return
      }
      fraction = elapsed / ms
      render()
      timer = setTimeout(tick, Math.min(16, Math.ceil(ms - elapsed)))
    }
    tick()
  }
  mix = { outgoing, finish, volume(value) { volume = value; render() } }
  incoming.volume = 0
  for (const el of [incoming, outgoing]) {
    for (const event of ['ended', 'error', 'pause', 'emptied']) el.addEventListener(event, finish)
  }
  incoming.addEventListener('playing', begin)
  // Bound ownership even when the output device or the new decoder stalls.
  timer = setTimeout(finish, duration + 250)
}

export const configureTransitions = (create: typeof createTransitions, fadeMs: number, skipTail: boolean) => {
  cancelCrossfade()
  if (tailDetectionEnabled != skipTail) {
    tailDetectionEnabled = skipTail
    notifyFeatureState()
  }
  if (!fadeMs && !skipTail) {
    transitions?.configure(0, false)
    transitions?.dispose()
    transitions = attachTransitions = undefined
    return
  }
  attachTransitions = () => {
    transitions ??= create(audio!, () => {
      initAdvancedAudioFeatures()
      return mediaSource
    }, () => {
      for (const listener of silentEndListeners) listener()
    })
    transitions.configure(fadeMs, skipTail)
  }
  attachTransitions()
}

export const createAudio = () => {
  if (audio) return
  audio = new window.Audio() as HTMLAudioElementChrome
  audio.controls = false
  audio.autoplay = true
  audio.preload = 'auto'
  audio.crossOrigin = 'anonymous'
  resourceControllerInstance = createPlayerResourceController({
    audio,
    transitions: () => transitions,
    cancelMix: cancelCrossfade,
    async adoptAudio(next, crossfadeMs) {
      const previous = audio!
      const previousSource = audioContext ? mediaSource : undefined
      const level = previous.volume
      transitions?.dispose()
      transitions = undefined
      for (const [name, listeners] of audioListeners) {
        for (const listener of listeners) {
          previous.removeEventListener(name, listener)
          next.addEventListener(name, listener)
        }
      }
      next.volume = previous.volume
      next.muted = previous.muted
      next.defaultPlaybackRate = previous.defaultPlaybackRate
      next.playbackRate = previous.playbackRate
      next.preservesPitch = previous.preservesPitch
      next.loop = previous.loop
      next.preload = 'auto'
      audio = next as HTMLAudioElementChrome
      attachTransitions?.()
      if (crossfadeMs > 0 && !previous.paused && !previous.ended && next.readyState >= 3) {
        previous.volume = level
        startCrossfade(previous, next, previousSource, crossfadeMs)
      } else releaseAudio(previous, previousSource)
      if (audioContext) {
        mediaSource = audioContext.createMediaElementSource(next)
        handleMediaListChange()
      } else if (outputDeviceId != 'default') {
        // The buffered media is fine; only the output is unavailable. Rejecting here would be read
        // as a media error and discard a valid URL, so keep the element on the default output, as
        // the device watcher does when it cannot select the saved device.
        await audio.setSinkId(outputDeviceId).catch((error: unknown) => {
          console.warn('output device unavailable for the preloaded audio; using the default output', error)
        })
      }
    },
    canonicalizeUrl(value) {
      try { return new URL(value, window.location.href).href } catch { return value }
    },
  })
}

const initAnalyser = () => {
  analyser = audioContext.createAnalyser()
  analyser.fftSize = 256
}

const connectToReverb = (node: AudioNode) => {
  node.connect(convolverSourceGainNode)
  node.connect(reverbSendNode)
}

// Runs `task` once the audio clock has rendered up to `time`: timers can fire before the output has
// rendered what was scheduled. Returns a handle for cancelAudioTask.
const runAtAudioTime = (time: number, task: () => void): AudioTask => {
  const handle: AudioTask = { timer: null }
  const arm = (delay: number) => {
    handle.timer = setTimeout(() => {
      handle.timer = null
      if (!audioContext) return
      const remaining = time - audioContext.currentTime
      if (remaining > 0) {
        arm(audioContext.state == 'running' ? Math.max(remaining * 1000 + 2, 5) : 100)
        return
      }
      task()
    }, delay)
  }
  arm(Math.max((time - audioContext.currentTime) * 1000, 0))
  return handle
}
const cancelAudioTask = (handle: AudioTask | null) => {
  if (!handle) return
  if (handle.timer) clearTimeout(handle.timer)
  handle.timer = null
}

// Nothing is audible through the effects branch: rendering has not started, or the mode crossfade is closed.
const effectsBranchSilent = () => audioContext.currentTime == 0 || gainNode.gain.value == 0

/** Moves a gain to `value`: at once while the branch is silent, otherwise with a short glide. */
const glideParam = (param: AudioParam, value: number, immediate: boolean) => {
  const now = audioContext.currentTime
  param.cancelAndHoldAtTime(now)
  if (immediate) param.setValueAtTime(value, now)
  else param.setTargetAtTime(value, now, SPACE_TIME_CONSTANT)
}
/** Holds the current value until `start`, then ramps linearly to `value` at `end`. */
const rampParam = (param: AudioParam, value: number, end: number, start = audioContext.currentTime) => {
  const now = audioContext.currentTime
  param.cancelAndHoldAtTime(now)
  // Anchor the start: with no event spanning `now`, a ramp would start from the last event instead.
  param.setValueAtTime(param.value, now)
  if (start > now) param.setValueAtTime(param.value, start)
  param.linearRampToValueAtTime(value, end)
}

const createEqualizerChain = (bands: readonly EqBand[], gain: number): EqualizerChain => {
  const filters = bands.map(band => {
    const filter = audioContext.createBiquadFilter()
    filter.type = band.type
    filter.frequency.value = band.freq
    filter.gain.value = band.gain
    filter.Q.value = band.q
    return filter
  })
  const output = audioContext.createGain()
  output.gain.value = gain
  let tail: AudioNode = equalizerGainNode
  for (const filter of filters) tail = tail.connect(filter)
  tail.connect(output)
  output.connect(equalizerOutputNode)
  return { filters, output }
}

const disconnectEqualizerChain = (chain: EqualizerChain) => {
  equalizerGainNode.disconnect(chain.filters[0] ?? chain.output)
  for (const node of [...chain.filters, chain.output]) node.disconnect()
}

const initConvolver = () => {
  // Created one after the other: the lifecycle test finds the send right after the dry gain.
  convolverSourceGainNode = audioContext.createGain()
  reverbSendNode = audioContext.createGain()
  spaceMixNode = audioContext.createGain()
  convolverDryGain = 1
  convolverWetGain = 0
}

const initPanner = () => {
  panner = audioContext.createPanner()
  pannerOutputGainNode = audioContext.createGain()
  pannerOutputGainNode.gain.value = 0
  pannerBypassGainNode = audioContext.createGain()
}

const initGain = () => {
  gainNode = audioContext.createGain()
  equalizerGainNode = audioContext.createGain()
  equalizerOutputNode = audioContext.createGain()
  gainNode.gain.value = 0
  limiter = audioContext.createDynamicsCompressor()
  limiter.threshold.value = LIMITER_THRESHOLD_DB
  limiter.knee.value = LIMITER_KNEE
  limiter.ratio.value = LIMITER_RATIO
  limiter.attack.value = LIMITER_ATTACK
  limiter.release.value = LIMITER_RELEASE
  limiterMakeupGainNode = audioContext.createGain()
  limiterMakeupGainNode.gain.value = LIMITER_MAKEUP_GAIN
}

// Chromium does not throw for an unavailable sinkId: it fires error, moves to the default output and suspends.
// Resume on the default output like the setSinkId fallback does; only the first failure is handled.
const recoverUnavailableInitialSink = (context: AudioContextChrome) => {
  let failed = false
  const handleError = () => { failed = true }
  const handleStateChange = () => {
    if (!failed || context.state != 'suspended') return
    context.removeEventListener('error', handleError)
    context.removeEventListener('statechange', handleStateChange)
    console.warn('output device unavailable for the audio context; using the default output')
    context.resume().catch((error: unknown) => {
      console.warn('audio context could not resume on the default output', error)
    })
  }
  context.addEventListener('error', handleError)
  context.addEventListener('statechange', handleStateChange)
}

const initAdvancedAudioFeatures = () => {
  if (audioContext) return
  if (!audio) throw new Error('audio not defined')
  const sinkId = contextSinkId(outputDeviceId)
  let openedOnSink = false
  if (sinkId) {
    // Open on the chosen device: a later setSinkId would let the captured element play on the default output first.
    try {
      const options: AudioContextOptionsChrome = { latencyHint: 'playback', sinkId }
      audioContext = new window.AudioContext(options) as AudioContextChrome
      openedOnSink = true
    } catch {
      // Fall back to the default output below.
    }
  }
  if (!openedOnSink) audioContext = new window.AudioContext({ latencyHint: 'playback' }) as AudioContextChrome
  defaultChannelCount = audioContext.destination.channelCount
  if (openedOnSink) recoverUnavailableInitialSink(audioContext)
  else if (sinkId) {
    // An unavailable device leaves the context on the default output instead of failing playback.
    applyContextSink(outputDeviceId).catch((error: unknown) => {
      console.warn('output device unavailable for the audio context; using the default output', error)
    })
  }

  mediaSource = audioContext.createMediaElementSource(audio)
  originalGainNode = audioContext.createGain()
  mediaSource.connect(originalGainNode)
  originalGainNode.connect(audioContext.destination)

  window.app_event.on('playerDeviceChanged', handleMediaListChange)
  notifyFeatureState()
}

const applyContextSink = async(id: string) => {
  await audioContext.setSinkId(contextSinkId(id))
  // The new device may offer a different number of channels.
  if (maxOutputChannels) setMaxOutputChannelCount(true)
}

const initEffectNodes = () => {
  if (equalizerChain || !effectsAllowed()) return
  initAdvancedAudioFeatures()
  initConvolver()
  initPanner()
  initGain()
  mediaSource.connect(equalizerGainNode)
  // The branch is still silent (its output gain starts at 0), so the saved curve is set directly.
  equalizerChain = createEqualizerChain(savedEqualizer.bands, 1)
  equalizerGainNode.gain.value = savedEqualizer.preamp
  connectToReverb(equalizerOutputNode)
  convolverSourceGainNode.connect(spaceMixNode)
  // Panning off: the bypass carries the signal; panning on: the panner does.
  spaceMixNode.connect(panner)
  spaceMixNode.connect(pannerBypassGainNode)
  panner.connect(pannerOutputGainNode)
  pannerOutputGainNode.connect(gainNode)
  pannerBypassGainNode.connect(gainNode)
  gainNode.connect(limiter)
  limiter.connect(limiterMakeupGainNode)
  limiterMakeupGainNode.connect(audioContext.destination)

  applySoundEffectMode()
  if (!effectsActive()) releaseEffects()
  notifyFeatureState()
}

const handleMediaListChange = () => {
  transitions?.releaseMeter()
  mediaSource.disconnect()
  mediaSource.connect(originalGainNode)
  if (analyser) mediaSource.connect(analyser)
  if (equalizerChain && isConnected) mediaSource.connect(advancedNode ?? equalizerGainNode)
}

// let isConnected = true
// const connectAudioNode = () => {
//   if (isConnected) return
//   console.log('connect Node')
//   mediaSource.connect(analyser)
//   isConnected = true
//   if (pitchShifterNodeTempValue == 1 && pitchShifterNodeLoadStatus == 'connected') {
//     disconnectPitchShifterNode()
//   }
// }

// const disconnectAudioNode = () => {
//   if (!isConnected) return
//   console.log('disconnect Node')
//   mediaSource.disconnect()
//   isConnected = false
//   if (pitchShifterNodeTempValue == 1 && pitchShifterNodeLoadStatus == 'connected') {
//     disconnectPitchShifterNode()
//   }
// }

export const getAudioContext = () => {
  initAdvancedAudioFeatures()
  return audioContext
}

let unsubMediaListChangeEvent: (() => void) | null = null
export const setMaxOutputChannelCount = (enable: boolean) => {
  maxOutputChannels = enable
  if (enable) {
    initAdvancedAudioFeatures()
    audioContext.destination.channelCountMode = 'max'
    audioContext.destination.channelCount = audioContext.destination.maxChannelCount
    // navigator.mediaDevices.addEventListener('devicechange', handleMediaListChange)
    if (!unsubMediaListChangeEvent) {
      let handleMediaListChange = () => {
        setMaxOutputChannelCount(true)
      }
      window.app_event.on('playerDeviceChanged', handleMediaListChange)
      unsubMediaListChangeEvent = () => {
        window.app_event.off('playerDeviceChanged', handleMediaListChange)
        unsubMediaListChangeEvent = null
      }
    }
  } else {
    unsubMediaListChangeEvent?.()
    if (audioContext && audioContext.destination.channelCountMode != 'explicit') {
      audioContext.destination.channelCount = defaultChannelCount
      // audioContext.destination.channelInterpretation
      audioContext.destination.channelCountMode = 'explicit'
    }
  }
  notifyFeatureState()
}

export const getAnalyser = (): AnalyserNode | null => {
  if (featurePolicy.audioVisualization == 'off') return null
  initAdvancedAudioFeatures()
  if (!analyser) {
    initAnalyser()
    mediaSource.connect(analyser!)
    notifyFeatureState()
  }
  return analyser
}

export const getEffectsSampleRate = (): number | null => audioContext == null ? null : audioContext.sampleRate

export const setSoundEffectMode = (mode: 'original' | 'effects') => {
  soundEffectMode = mode == 'original' ? 'original' : 'effects'
  if (effectsActive()) applySavedEqualizer()
  applySoundEffectMode()
  if (!effectsActive()) releaseEffects()
  notifyFeatureState()
}

const applySoundEffectMode = () => {
  if (effectDisposalTimer) {
    clearTimeout(effectDisposalTimer)
    effectDisposalTimer = null
  }
  if (!audioContext) return
  const active = effectsActive() && equalizerChain != null
  if (active && !isConnected) connectNode()
  const now = audioContext.currentTime
  for (const [node, target] of [
    [originalGainNode, active ? 0 : 1],
    [gainNode, active ? 1 : 0],
  ] as const) {
    if (!node) continue
    node.gain.cancelAndHoldAtTime(now)
    node.gain.setValueAtTime(node.gain.value, now)
    if (now == 0) node.gain.setValueAtTime(target, now)
    else node.gain.linearRampToValueAtTime(target, now + 0.02)
  }
}

// The module stays registered on the shared context. Only an enabled EQ owns a processor.
let advancedModule: Promise<void> | null = null
let advancedModuleLoaded = false
let advancedNode: AudioWorkletNode | null = null
let advancedGeneration = 0

export const disableAdvancedEq = () => {
  advancedGeneration++
  const node = advancedNode
  if (!node) return
  advancedNode = null
  if (isConnected) {
    mediaSource.disconnect(node)
    mediaSource.connect(equalizerGainNode)
  }
  node.onprocessorerror = null
  node.port.postMessage(null)
  node.port.close()
  node.disconnect()
}

export const enableAdvancedEq = async(onError: () => void, getInitialConfig?: () => object) => {
  if (!effectsActive()) return null
  if (advancedNode) return advancedNode
  const generation = ++advancedGeneration
  initEffectNodes()
  advancedModule ??= audioContext.audioWorklet.addModule(new URL(
    /* webpackChunkName: 'advanced_eq.audioWorklet' */
    './advancedEq/processor.js',
    import.meta.url,
  )).then(() => {
    advancedModuleLoaded = true
    notifyFeatureState()
  }).catch(error => {
    advancedModule = null
    throw error
  })
  await advancedModule
  if (generation != advancedGeneration || !effectsActive() || !equalizerChain) return null

  return connectAdvancedEq(onError, getInitialConfig?.())
}

const connectAdvancedEq = (onError: () => void, processorOptions?: object) => {
  const node = new AudioWorkletNode(audioContext, 'blive-advanced-eq', { outputChannelCount: [2], processorOptions })
  node.onprocessorerror = () => {
    if (advancedNode != node) return
    disableAdvancedEq()
    onError()
  }
  // Select one EQ path. Pitch, space and the final limiter remain downstream of either one.
  node.connect(equalizerOutputNode)
  if (isConnected) {
    mediaSource.disconnect(equalizerGainNode)
    mediaSource.connect(node)
  }
  advancedNode = node
  return node
}

const releaseEffects = () => {
  disableAdvancedEq()
  pitchLoadGeneration++
  if (pitchShifterNodeLoadStatus == 'loading') pitchShifterNodeLoadStatus = 'none'
  if (!equalizerChain) return
  const dispose = () => {
    effectDisposalTimer = null
    if (effectsActive()) return
    // The branch has faded out, so panning can stop at once.
    finishPannerStop()
    if (pitchShifterNodeLoadStatus == 'connected') disconnectPitchShifterNode()
    if (isConnected) mediaSource.disconnect(equalizerGainNode)
    isConnected = false
    if (effectsAllowed() && featurePolicy.soundEffects == 'resident') return
    pitchShifterNode?.disconnect()
    pitchShifterNode?.port.close()
    pitchShifterNode = undefined!
    pitchShifterNodePitchFactor = null
    pitchShifterNodeLoadStatus = 'none'
    for (const slot of [reverbSlot, ...retiringReverbSlots]) if (slot) disposeReverbSlot(slot)
    reverbSlot = null
    retiringReverbSlots = []
    clearEqualizerChainTimer()
    for (const chain of [equalizerChain, retiringEqualizerChain]) if (chain) disconnectEqualizerChain(chain)
    for (const node of [equalizerGainNode, equalizerOutputNode, convolverSourceGainNode, reverbSendNode, spaceMixNode,
      panner, pannerOutputGainNode, pannerBypassGainNode, gainNode, limiter, limiterMakeupGainNode]) node.disconnect()
    equalizerChain = undefined!
    retiringEqualizerChain = null
    equalizerCrossfadeEnd = 0
    equalizerInputPending = false
    equalizerGainNode = equalizerOutputNode = convolverSourceGainNode = reverbSendNode = spaceMixNode = undefined!
    panner = pannerOutputGainNode = pannerBypassGainNode = gainNode = limiter = limiterMakeupGainNode = undefined!
    isConnected = true
    notifyFeatureState()
  }
  // Let the existing 20 ms crossfade finish before disconnecting its branch.
  if (audioContext.currentTime == 0) dispose()
  else effectDisposalTimer = setTimeout(dispose, 30)
}

const clampFinite = (value: number, min: number, max: number, fallback: number) =>
  Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback

// The headphone-correction limits (CORRECTION_LIMITS in @common/soundEffect/types), which contain
// the scene limits: scene bands arrive already clamped to their narrower range.
const sanitizeBand = (band: EqBand): EqBand => ({
  type: EQ_BAND_TYPES.has(band.type) ? band.type : 'peaking',
  freq: clampFinite(band.freq, 20, 20000, 1000),
  gain: clampFinite(band.gain, -24, 24, 0),
  q: clampFinite(band.q, 0.1, 10, 1),
})

const filterParams = (filter: BiquadFilterNode) => [filter.frequency, filter.gain, filter.Q]
const bandValues = (band: EqBand) => [band.freq, band.gain, band.q]

const clearEqualizerChainTimer = () => {
  if (equalizerChainTimer) clearTimeout(equalizerChainTimer)
  equalizerChainTimer = null
}

// Runs `task` once the audio clock has rendered up to `time`: timers can fire before the output
// has rendered what was scheduled, for example when it renders in large blocks or is suspended.
const scheduleEqualizerTask = (time: number, delay: number, task: () => void) => {
  equalizerChainTimer = setTimeout(() => {
    equalizerChainTimer = null
    if (!equalizerChain) return
    const remaining = time - audioContext.currentTime
    if (remaining > 0) {
      scheduleEqualizerTask(time, audioContext.state == 'running' ? Math.max(remaining * 1000 + 2, 5) : 100, task)
      return
    }
    task()
  }, delay)
}

const retireEqualizerChain = () => {
  if (!retiringEqualizerChain) return
  disconnectEqualizerChain(retiringEqualizerChain)
  retiringEqualizerChain = null
}

const finishEqualizerCrossfade = () => {
  equalizerCrossfadeEnd = 0
  if (equalizerInputPending) {
    equalizerInputPending = false
    // May start the next crossfade, which retires the faded-out chain itself.
    applySavedEqualizer()
  }
  if (retiringEqualizerChain && !equalizerChainTimer) {
    scheduleEqualizerTask(audioContext.currentTime + EQ_RETIRE_DELAY, EQ_RETIRE_DELAY * 1000, retireEqualizerChain)
  }
}

// Builds the new chain beside the audible one and crossfades between them. Both chains carry the same
// signal, so the outputs are strongly correlated: a linear (amplitude-complementary) crossfade keeps their
// sum at unity where the curves agree, where an equal-power one would bulge by up to 3 dB. With the preamp
// held at the lower of the old and new preamps meanwhile, the sum never exceeds the louder chain at its own
// preamp.
const crossfadeEqualizerChain = (bands: readonly EqBand[], preamp: number, now: number) => {
  // Only called once the previous crossfade has been rendered: the retiring chain is silent.
  clearEqualizerChainTimer()
  equalizerInputPending = false
  retireEqualizerChain()
  const previous = equalizerChain
  const next = createEqualizerChain(bands, 0)
  const preampParam = equalizerGainNode.gain
  const transitionPreamp = Math.min(preampParam.value, preamp)
  preampParam.linearRampToValueAtTime(transitionPreamp, now + EQ_CROSSFADE_START)
  preampParam.setValueAtTime(transitionPreamp, now + EQ_CROSSFADE_END)
  preampParam.linearRampToValueAtTime(preamp, now + EQ_CROSSFADE_PREAMP_END)
  const fadeOut = previous.output.gain
  fadeOut.cancelAndHoldAtTime(now)
  fadeOut.setValueAtTime(fadeOut.value, now + EQ_CROSSFADE_START)
  fadeOut.linearRampToValueAtTime(0, now + EQ_CROSSFADE_END)
  next.output.gain.setValueAtTime(0, now + EQ_CROSSFADE_START)
  next.output.gain.linearRampToValueAtTime(1, now + EQ_CROSSFADE_END)
  equalizerChain = next
  retiringEqualizerChain = previous
  equalizerCrossfadeEnd = now + EQ_CROSSFADE_END
  scheduleEqualizerTask(equalizerCrossfadeEnd, EQ_CROSSFADE_END * 1000, finishEqualizerCrossfade)
}

const applySavedEqualizer = () => {
  if (!effectsActive()) return
  const { bands, preamp } = savedEqualizer
  if (!equalizerChain) {
    // A flat curve alone does not need the effects graph; building it applies the saved curve.
    if (preamp != 1 || bands.some(band => band.gain != 0)) initEffectNodes()
    return
  }
  const now = audioContext.currentTime
  const { filters } = equalizerChain
  const preampParam = equalizerGainNode.gain
  const reshaped = filters.length != bands.length || filters.some((filter, i) => filter.type != bands[i].type)
  // Nothing is audible through the branch: rendering has not started, or the mode crossfade is closed.
  if (now == 0 || gainNode.gain.value == 0) {
    clearEqualizerChainTimer()
    retireEqualizerChain()
    equalizerCrossfadeEnd = 0
    equalizerInputPending = false
    if (reshaped) {
      disconnectEqualizerChain(equalizerChain)
      equalizerChain = createEqualizerChain(bands, 1)
    } else {
      for (const param of [equalizerChain.output.gain, ...filters.flatMap(filterParams)]) param.cancelAndHoldAtTime(now)
      equalizerChain.output.gain.setValueAtTime(1, now)
      filters.forEach((filter, i) => {
        const targets = bandValues(bands[i])
        filterParams(filter).forEach((param, j) => param.setValueAtTime(targets[j], now))
      })
    }
    preampParam.cancelAndHoldAtTime(now)
    preampParam.setValueAtTime(preamp, now)
    return
  }
  // A crossfade is running: the newest input is applied when it ends.
  if (now < equalizerCrossfadeEnd) {
    equalizerInputPending = true
    return
  }
  // Applied now: a crossfade ending later must not apply it a second time.
  equalizerInputPending = false

  preampParam.cancelAndHoldAtTime(now)
  preampParam.setValueAtTime(preampParam.value, now)
  if (reshaped) {
    crossfadeEqualizerChain(bands, preamp, now)
    return
  }

  // Attenuate before boosting, then restore gain after the new curve settles.
  // The envelope also covers interrupted/overlapping slider changes.
  for (const filter of filters) for (const param of filterParams(filter)) param.cancelAndHoldAtTime(now)
  const transitionPreamp = Math.min(preampParam.value, preamp)
  preampParam.linearRampToValueAtTime(transitionPreamp, now + 0.01)
  preampParam.setValueAtTime(transitionPreamp, now + 0.03)
  preampParam.linearRampToValueAtTime(preamp, now + 0.05)
  filters.forEach((filter, i) => {
    const targets = bandValues(bands[i])
    filterParams(filter).forEach((param, j) => {
      param.setValueAtTime(param.value, now + 0.01)
      param.linearRampToValueAtTime(targets[j], now + 0.03)
    })
  })
}

/**
 * Sets the EQ chain: preamp, then one filter per band. Bands beyond 32 are dropped and values are
 * clamped to the supported ranges; the preamp is a linear gain of at most 1.
 */
export const setEqualizer = (input: EqualizerInput) => {
  savedEqualizer = {
    bands: input.bands.slice(0, EQ_MAX_BANDS).map(sanitizeBand),
    preamp: clampFinite(input.preamp, 0, 1, 1),
  }
  applySavedEqualizer()
}

const disposeReverbSlot = (slot: ReverbSlot) => {
  cancelAudioTask(slot.task)
  slot.task = null
  reverbSendNode.disconnect(slot.input)
  for (const node of [slot.input, slot.convolver, slot.output]) node.disconnect()
  slot.convolver.buffer = null
}

const createReverbSlot = (buffer: AudioBuffer, immediate: boolean): ReverbSlot => {
  const slot: ReverbSlot = {
    buffer,
    input: audioContext.createGain(),
    convolver: audioContext.createConvolver(),
    output: audioContext.createGain(),
    task: null,
  }
  slot.convolver.buffer = buffer
  slot.output.gain.value = convolverWetGain
  reverbSendNode.connect(slot.input)
  slot.input.connect(slot.convolver)
  slot.convolver.connect(slot.output)
  slot.output.connect(spaceMixNode)
  if (!immediate) {
    // The impulse's own onset would step if the music reached it at full level at once.
    const now = audioContext.currentTime
    slot.input.gain.setValueAtTime(0, now)
    slot.input.gain.linearRampToValueAtTime(1, now + SPACE_CROSSFADE)
  }
  return slot
}

const dropRetiringReverbSlot = (slot: ReverbSlot) => {
  retiringReverbSlots = retiringReverbSlots.filter(item => item != slot)
  disposeReverbSlot(slot)
}

/** Stops feeding an impulse; its tail rings out at its own level and is disconnected once silent. */
const retireReverbSlot = (slot: ReverbSlot) => {
  const now = audioContext.currentTime
  rampParam(slot.input.gain, 0, now + SPACE_CROSSFADE)
  retiringReverbSlots.push(slot)
  // Once its input has been silent for the impulse's length, the convolver outputs exactly zero.
  const duration = Number.isFinite(slot.buffer.duration) ? slot.buffer.duration : 0
  slot.task = runAtAudioTime(now + SPACE_CROSSFADE + duration + REVERB_RETIRE_MARGIN, () => { dropRetiringReverbSlot(slot) })
  if (retiringReverbSlots.length > REVERB_MAX_RETIRING) {
    // Too many tails at once: fade the oldest out instead of letting it ring.
    const oldest = retiringReverbSlots[0]
    cancelAudioTask(oldest.task)
    rampParam(oldest.output.gain, 0, now + SPACE_CROSSFADE)
    oldest.task = runAtAudioTime(now + SPACE_CROSSFADE + REVERB_RETIRE_MARGIN, () => { dropRetiringReverbSlot(oldest) })
  }
}

/**
 * Sets the reverb: `buffer` is the impulse (null for none), `dryGain` and `wetGain` the dry and wet
 * gains (reverbGains in @common/soundEffect/mix). Without an impulse the dry gain is 1. During
 * playback a new impulse fades in while the previous one rings out, and the gains glide.
 */
export const setConvolver = (buffer: AudioBuffer | null, dryGain: number, wetGain: number) => {
  if (!effectsActive() || (!buffer && !equalizerChain)) return
  initEffectNodes()
  const immediate = effectsBranchSilent()
  convolverDryGain = buffer ? dryGain : 1
  convolverWetGain = buffer ? wetGain : 0
  if (buffer !== (reverbSlot?.buffer ?? null)) {
    if (immediate) {
      for (const slot of [reverbSlot, ...retiringReverbSlots]) if (slot) disposeReverbSlot(slot)
      retiringReverbSlots = []
    } else if (reverbSlot) retireReverbSlot(reverbSlot)
    reverbSlot = buffer ? createReverbSlot(buffer, immediate) : null
  } else if (reverbSlot) glideParam(reverbSlot.output.gain, convolverWetGain, immediate)
  glideParam(convolverSourceGainNode.gain, convolverDryGain, immediate)
}

export const setConvolverMainGain = (gain: number) => {
  if (!reverbSlot || !effectsActive()) return
  if (convolverDryGain == gain) return
  convolverDryGain = gain
  glideParam(convolverSourceGainNode.gain, gain, effectsBranchSilent())
}

export const setConvolverSendGain = (gain: number) => {
  if (!reverbSlot || !effectsActive()) return
  if (convolverWetGain == gain) return
  convolverWetGain = gain
  glideParam(reverbSlot.output.gain, gain, effectsBranchSilent())
}

const PANNER_SMOOTHING = 0.1
const pannerInfo = {
  soundR: 0.5,
  period: 18,
}
interface PannerDrivers {
  oscillators: OscillatorNode[]
  frequency: ConstantSourceNode
  radii: GainNode[]
  /** Set while the source is drawn back to the centre before the drivers stop. */
  stopTask: AudioTask | null
}
let pannerDrivers: PannerDrivers | null = null

export const setPannerSoundR = (r: number) => {
  pannerInfo.soundR = r
  if (!pannerDrivers || pannerDrivers.stopTask != null || !audioContext) return
  for (const gain of pannerDrivers.radii) gain.gain.setTargetAtTime(r, audioContext.currentTime, PANNER_SMOOTHING)
}

export const setPannerPeriod = (seconds: number) => {
  pannerInfo.period = seconds
  if (!pannerDrivers || !audioContext) return
  pannerDrivers.frequency.offset.setTargetAtTime(1 / seconds, audioContext.currentTime, PANNER_SMOOTHING)
}

/** Stops the drivers, recentres the source and bypasses the panner at once. */
const finishPannerStop = () => {
  const drivers = pannerDrivers
  pannerDrivers = null
  if (!drivers) return
  cancelAudioTask(drivers.stopTask)
  for (const node of [drivers.frequency, ...drivers.oscillators]) {
    try { node.stop() } catch {}
    node.disconnect()
  }
  for (const gain of drivers.radii) gain.disconnect()
  if (!panner) return
  // HRTF colors even a centered source; the panner is bypassed now, so the cheap model is restored.
  panner.panningModel = 'equalpower'
  panner.positionX.value = 0
  panner.positionY.value = 0
  panner.positionZ.value = 0
  glideParam(pannerOutputGainNode.gain, 0, true)
  glideParam(pannerBypassGainNode.gain, 1, true)
}

/**
 * Stops panning. During playback the source is first drawn back to the centre while the bypass
 * crossfades in; the drivers stop and the panning model changes only once the panner is silent.
 */
export const stopPanner = () => {
  const drivers = pannerDrivers
  if (!drivers || drivers.stopTask) return
  if (effectsBranchSilent()) {
    finishPannerStop()
    return
  }
  const now = audioContext.currentTime
  const end = now + PANNER_STOP_RAMP + SPACE_CROSSFADE
  for (const gain of drivers.radii) rampParam(gain.gain, 0, now + PANNER_STOP_RAMP)
  rampParam(pannerOutputGainNode.gain, 0, end)
  rampParam(pannerBypassGainNode.gain, 1, end)
  drivers.stopTask = runAtAudioTime(end, finishPannerStop)
}

export const startPanner = () => {
  if (!effectsActive()) return
  initEffectNodes()
  if (!panner) return
  const immediate = effectsBranchSilent()
  const now = audioContext.currentTime
  if (pannerDrivers) {
    if (!pannerDrivers.stopTask) return
    // Turned back on while stopping: the model is still HRTF, so glide back out.
    cancelAudioTask(pannerDrivers.stopTask)
    pannerDrivers.stopTask = null
    for (const gain of pannerDrivers.radii) {
      gain.gain.cancelAndHoldAtTime(now)
      gain.gain.setTargetAtTime(pannerInfo.soundR, now, PANNER_SMOOTHING)
    }
    rampParam(pannerOutputGainNode.gain, 1, now + SPACE_CROSSFADE)
    rampParam(pannerBypassGainNode.gain, 0, now + SPACE_CROSSFADE)
    return
  }
  // The sources revolve on the audio thread: X follows a sine, Z a cosine, both scaled by the radius.
  const sine = audioContext.createPeriodicWave(new Float32Array([0, 0]), new Float32Array([0, 1]))
  const cosine = audioContext.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0]))
  const frequency = audioContext.createConstantSource()
  frequency.offset.value = 1 / pannerInfo.period
  const oscillators: OscillatorNode[] = []
  const radii: GainNode[] = []
  for (const [wave, position] of [[sine, panner.positionX], [cosine, panner.positionZ]] as const) {
    const oscillator = audioContext.createOscillator()
    oscillator.setPeriodicWave(wave)
    oscillator.frequency.value = 0
    frequency.connect(oscillator.frequency)
    const radius = audioContext.createGain()
    // During playback the source starts at the centre and moves out once the panner is audible.
    radius.gain.value = immediate ? pannerInfo.soundR : 0
    if (!immediate) radius.gain.setTargetAtTime(pannerInfo.soundR, now + PANNER_WARMUP + SPACE_CROSSFADE, PANNER_SMOOTHING)
    oscillator.connect(radius)
    radius.connect(position)
    oscillators.push(oscillator)
    radii.push(radius)
  }
  // Safe to change here: the panner is still bypassed.
  panner.panningModel = 'HRTF'
  panner.positionX.value = 0
  panner.positionY.value = 0
  panner.positionZ.value = 0
  pannerDrivers = { oscillators, frequency, radii, stopTask: null }
  frequency.start()
  for (const oscillator of oscillators) oscillator.start()
  if (immediate) {
    glideParam(pannerOutputGainNode.gain, 1, true)
    glideParam(pannerBypassGainNode.gain, 0, true)
  } else {
    rampParam(pannerOutputGainNode.gain, 1, now + PANNER_WARMUP + SPACE_CROSSFADE, now + PANNER_WARMUP)
    rampParam(pannerBypassGainNode.gain, 0, now + PANNER_WARMUP + SPACE_CROSSFADE, now + PANNER_WARMUP)
  }
}

let isConnected = true
const connectNode = () => {
  if (isConnected) return
  if (equalizerChain) mediaSource.connect(advancedNode ?? equalizerGainNode)
  isConnected = true
  if (pitchShifterNodeTempValue == 1 && pitchShifterNodeLoadStatus == 'connected') {
    disconnectPitchShifterNode()
  }
}
const disconnectNode = () => {
  if (!isConnected) return
  if (equalizerChain) mediaSource.disconnect(advancedNode ?? equalizerGainNode)
  isConnected = false
  if (pitchShifterNodeTempValue == 1 && pitchShifterNodeLoadStatus == 'connected') {
    disconnectPitchShifterNode()
  }
}
const connectPitchShifterNode = () => {
  console.log('connect Pitch Shifter Node')
  addAudioListener('playing', connectNode)
  addAudioListener('pause', disconnectNode)
  addAudioListener('waiting', disconnectNode)
  addAudioListener('emptied', disconnectNode)
  if (audio!.paused) disconnectNode()

  equalizerOutputNode.disconnect()
  equalizerOutputNode.connect(pitchShifterNode)

  connectToReverb(pitchShifterNode)
  pitchShifterNodeLoadStatus = 'connected'
  pitchShifterNodePitchFactor = pitchShifterNode.parameters.get('pitchFactor')!
  pitchShifterNodePitchFactor.value = pitchShifterNodeTempValue
}
const disconnectPitchShifterNode = () => {
  console.log('disconnect Pitch Shifter Node')
  equalizerOutputNode.disconnect()
  connectToReverb(equalizerOutputNode)
  pitchShifterNode.disconnect()
  pitchShifterNodeLoadStatus = 'unconnect'
  pitchShifterNodePitchFactor = null

  removeAudioListener('playing', connectNode)
  removeAudioListener('pause', disconnectNode)
  removeAudioListener('waiting', disconnectNode)
  removeAudioListener('emptied', disconnectNode)
  connectNode()
}
const loadPitchShifterNode = () => {
  pitchShifterNodeLoadStatus = 'loading'
  const token = ++pitchLoadGeneration
  effectLoadError = null
  initEffectNodes()
  // source -> preamp -> EQ chain(s) -> EQ output -> audioWorklet(pitch shifter) -> (reverb send -> impulses, dry) -> space mix -> panner / bypass -> gain -> limiter -> makeup
  pitchWorkletPromise ??= audioContext.audioWorklet.addModule(new URL(
    /* webpackChunkName: 'pitch_shifter.audioWorklet' */
    './pitch-shifter/phase-vocoder.js',
    import.meta.url,
  )).then(() => {
    pitchWorkletLoaded = true
    notifyFeatureState()
  }).catch(error => {
    pitchWorkletPromise = null
    throw error
  })
  void pitchWorkletPromise.then(() => {
    if (token != pitchLoadGeneration) return
    if (pitchShifterNodeTempValue == 1 || !effectsActive() || !equalizerChain) {
      pitchShifterNodeLoadStatus = 'none'
      return
    }
    // https://github.com/olvb/phaze/issues/26#issuecomment-1574629971
    pitchShifterNode = new AudioWorkletNode(audioContext, 'phase-vocoder-processor', { outputChannelCount: [2] })
    let pitchFactorParam = pitchShifterNode.parameters.get('pitchFactor')
    if (!pitchFactorParam) return
    pitchShifterNodePitchFactor = pitchFactorParam
    pitchShifterNodeLoadStatus = 'unconnect'
    connectPitchShifterNode()
    notifyFeatureState()
  }).catch(error => {
    if (token != pitchLoadGeneration) return
    pitchShifterNodeLoadStatus = 'none'
    effectLoadError = error instanceof Error ? error.message : String(error)
    notifyFeatureState()
    console.error('pitch shifter audio worklet failed', error)
  })
}

export const setPitchShifter = (val: number) => {
  // console.log('setPitchShifter', val)
  pitchShifterNodeTempValue = val
  if (!effectsActive()) return
  if (val == 1) {
    if (pitchShifterNodeLoadStatus == 'connected') disconnectPitchShifterNode()
    return
  }
  initEffectNodes()
  switch (pitchShifterNodeLoadStatus) {
    case 'loading':
      break
    case 'none':
      loadPitchShifterNode()
      break
    case 'connected':
      // a: 1 = 半音
      // value = 2 ** (a / 12)
      pitchShifterNodePitchFactor!.value = val
      break
    case 'unconnect':
      connectPitchShifterNode()
      break
  }
}

export const hasInitedAdvancedAudioFeatures = (): boolean => audioContext != null

export const createPlayerResourceController: CreatePlayerResourceController = deps => {
  let nextResourceGeneration = 0
  let resourceContext: PlayerResourceContext | null = null
  const handlers = {
    canplay: new Set<(event: ResourceMediaEvent) => void>(),
    error: new Set<(event: ResourceMediaEvent) => void>(),
    loadstart: new Set<(event: ResourceMediaEvent) => void>(),
    loadeddata: new Set<(event: ResourceMediaEvent) => void>(),
    waiting: new Set<(event: ResourceMediaEvent) => void>(),
  }
  const installed = new Map<keyof typeof handlers, EventListener>()
  let removePendingSeek: (() => void) | null = null
  let pendingOutput: Promise<void> | null = null
  let shouldPlay = false

  const clearAudio = () => {
    deps.cancelMix?.()
    removePendingSeek?.()
    removePendingSeek = null
    resourceContext = null
    deps.audio.pause()
    deps.transitions?.()?.stop()
    deps.audio.removeAttribute('src')
    deps.audio.load()
  }
  const installResourceListeners = (generation: number) => {
    for (const [name, oldListener] of installed) deps.audio.removeEventListener(name, oldListener)
    installed.clear()
    for (const name of Object.keys(handlers) as Array<keyof typeof handlers>) {
      const listener = () => {
        const current = resourceContext
        if (!current || current.resourceGeneration != generation) return
        const event = { resource: current, currentSrc: deps.audio.currentSrc || deps.audio.src }
        for (const handler of handlers[name]) handler(event)
      }
      installed.set(name, listener)
      deps.audio.addEventListener(name, listener)
    }
  }
  const isCurrentResourceEvent = (dispatched: PlayerResourceContext, currentSrc: string) => {
    const current = resourceContext
    return current != null &&
      current.resourceGeneration == dispatched.resourceGeneration &&
      current.songIdentity == dispatched.songIdentity &&
      deps.canonicalizeUrl(current.url) == deps.canonicalizeUrl(dispatched.url) &&
      deps.canonicalizeUrl(currentSrc) == deps.canonicalizeUrl(dispatched.url)
  }
  const subscribe = (name: keyof typeof handlers) => (
    handler: (event: ResourceMediaEvent) => void,
  ) => {
    handlers[name].add(handler)
    return () => { handlers[name].delete(handler) }
  }

  return {
    fadeOut() {
      deps.cancelMix?.()
      const fading = deps.transitions?.()?.fadeOut()
      if (!fading) return null
      // Ignore stale media callbacks immediately, while letting the old audio fade.
      resourceContext = null
      removePendingSeek?.()
      removePendingSeek = null
      return fading
    },
    setPlaybackIntent(play) {
      shouldPlay = play
      return pendingOutput != null
    },
    getPlaybackIntent: () => shouldPlay,
    setResource(url, options) {
      deps.cancelMix?.()
      removePendingSeek?.()
      removePendingSeek = null
      const buffered = options.preloadedAudio
      const adopting = buffered != null && !buffered.error &&
        deps.canonicalizeUrl(buffered.src) == deps.canonicalizeUrl(url)
      if (buffered && !adopting) {
        buffered.pause()
        buffered.removeAttribute('src')
        buffered.load()
      }
      const crossfadeMs = adopting && options.shouldPlay !== false && !options.startTime ? options.crossfadeMs ?? 0 : 0
      let adopted: Promise<void> | undefined
      if (adopting) {
        for (const [name, listener] of installed) deps.audio.removeEventListener(name, listener)
        installed.clear()
        adopted = deps.adoptAudio?.(buffered, crossfadeMs)
        pendingOutput = adopted ?? null
        deps.audio = buffered
      }
      const outputReady = pendingOutput
      const context = { ...options.resource, resourceGeneration: ++nextResourceGeneration }
      resourceContext = context
      installResourceListeners(context.resourceGeneration)
      shouldPlay = options.shouldPlay != false
      if (!crossfadeMs) deps.transitions?.()?.prepare(shouldPlay)
      deps.audio.autoplay = adopting || outputReady ? false : shouldPlay
      if (!shouldPlay) deps.audio.pause()
      if ((options.startTime ?? 0) > 0) {
        let active = true
        const seek = () => {
          if (!active) return
          active = false
          deps.audio.removeEventListener('loadedmetadata', seek)
          if (resourceContext?.resourceGeneration != context.resourceGeneration) return
          deps.audio.currentTime = options.startTime!
          removePendingSeek = null
        }
        deps.audio.addEventListener('loadedmetadata', seek)
        removePendingSeek = () => {
          if (!active) return
          active = false
          deps.audio.removeEventListener('loadedmetadata', seek)
        }
        if (adopting && deps.audio.readyState >= 1) seek()
      }
      if (!adopting) deps.audio.src = url
      const start = () => {
        if (resourceContext?.resourceGeneration != context.resourceGeneration) return
        if (adopting || outputReady) deps.audio.autoplay = shouldPlay
        if (adopting) {
          installed.get('loadeddata')?.(new Event('loadeddata'))
          if (deps.audio.readyState >= 3) installed.get('canplay')?.(new Event('canplay'))
        }
        if (resourceContext?.resourceGeneration != context.resourceGeneration) return
        if (!shouldPlay) {
          deps.audio.pause()
          return
        }
        void deps.audio.play().catch(() => {
          if (!crossfadeMs || !shouldPlay || resourceContext?.resourceGeneration != context.resourceGeneration) return
          deps.cancelMix?.()
          if (!deps.audio.error) installed.get('error')?.(new Event('error'))
        })
      }
      if (adopting || outputReady) {
        void Promise.resolve(outputReady).then(() => {
          if (pendingOutput == outputReady) pendingOutput = null
          start()
        }).catch(() => {
          if (pendingOutput == outputReady) pendingOutput = null
          if (resourceContext?.resourceGeneration == context.resourceGeneration) {
            installed.get('error')?.(new Event('error'))
          }
        })
      } else start()
      return context
    },
    setStop: clearAudio,
    getResourceContext: () => resourceContext,
    replaceResourceContext(expected, resource) {
      if (resourceContext?.resourceGeneration != expected.resourceGeneration) return false
      resourceContext = { ...resource, resourceGeneration: expected.resourceGeneration }
      return true
    },
    clearResourceIf(expected) {
      if (!resourceContext || resourceContext.kind != expected.kind ||
          resourceContext.songIdentity != expected.songIdentity || resourceContext.url != expected.url) return false
      if ('candidateId' in expected &&
          (resourceContext.kind != 'candidate' || resourceContext.candidateId != expected.candidateId)) return false
      clearAudio()
      return true
    },
    isCurrentResourceEvent,
    onCanplay: subscribe('canplay'),
    onError: subscribe('error'),
    onLoadstart: subscribe('loadstart'),
    onLoadeddata: subscribe('loadeddata'),
    onWaiting: subscribe('waiting'),
  }
}

let resourceControllerInstance: PlayerResourceController | null = null

const requireResourceController = (): PlayerResourceController => {
  if (!resourceControllerInstance) throw new Error('Player resource controller is not initialized')
  return resourceControllerInstance
}

export const playerResourceController: PlayerResourceController = {
  setResource: (...args) => requireResourceController().setResource(...args),
  fadeOut: () => requireResourceController().fadeOut(),
  setPlaybackIntent: play => requireResourceController().setPlaybackIntent(play),
  getPlaybackIntent: () => requireResourceController().getPlaybackIntent(),
  setStop: () => { requireResourceController().setStop() },
  getResourceContext: () => requireResourceController().getResourceContext(),
  replaceResourceContext: (...args) => requireResourceController().replaceResourceContext(...args),
  clearResourceIf: (...args) => requireResourceController().clearResourceIf(...args),
  isCurrentResourceEvent: (...args) => requireResourceController().isCurrentResourceEvent(...args),
  onCanplay: handler => requireResourceController().onCanplay(handler),
  onError: handler => requireResourceController().onError(handler),
  onLoadstart: handler => requireResourceController().onLoadstart(handler),
  onLoadeddata: handler => requireResourceController().onLoadeddata(handler),
  onWaiting: handler => requireResourceController().onWaiting(handler),
}

export const setResource: PlayerResourceController['setResource'] = (...args) => (
  playerResourceController.setResource(...args)
)
export const setStop = () => { playerResourceController.setStop() }
export const getResourceContext = () => playerResourceController.getResourceContext()
export const replaceResourceContext: PlayerResourceController['replaceResourceContext'] = (...args) => (
  playerResourceController.replaceResourceContext(...args)
)
export const clearResourceIf: PlayerResourceController['clearResourceIf'] = (...args) => (
  playerResourceController.clearResourceIf(...args)
)

export const setPlay = () => {
  if (resourceControllerInstance?.setPlaybackIntent(true)) return
  if (transitions) transitions.play()
  else void audio?.play()
}

export const setPause = () => {
  cancelCrossfade()
  resourceControllerInstance?.setPlaybackIntent(false)
  if (audio) audio.autoplay = false
  if (transitions) transitions.pause()
  else audio?.pause()
}

export const pausing = () => transitions?.pausing() ?? false
export const isEmpty = (): boolean => !audio?.src || !!transitions?.changing()
export const getPlaybackIntent = () => playerResourceController.getPlaybackIntent()

export const setLoopPlay = (isLoop: boolean) => {
  if (audio) audio.loop = isLoop
  transitions?.resetTail()
}

export const getPlaybackRate = (): number => {
  return audio?.defaultPlaybackRate ?? 1
}

export const setPlaybackRate = (rate: number) => {
  if (!audio) return
  if (mix) mix.outgoing.playbackRate = rate
  audio.defaultPlaybackRate = rate
  audio.playbackRate = rate
}

export const setPreservesPitch = (preservesPitch: boolean) => {
  if (!audio) return
  audio.preservesPitch = preservesPitch
}

export const getMute = (): boolean => {
  return audio?.muted ?? false
}

export const setMute = (isMute: boolean) => {
  if (mix) mix.outgoing.muted = isMute
  if (audio) audio.muted = isMute
  transitions?.releaseMeter()
}

export const getCurrentTime = () => {
  if (transitions) return transitions.position()
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  return audio?.currentTime || 0
}

export const setCurrentTime = (time: number, interactive = false) => {
  cancelCrossfade()
  if (transitions) transitions.seek(time, interactive)
  else if (audio) audio.currentTime = time
}

export const setMediaDeviceId = async(mediaDeviceId: string): Promise<void> => {
  cancelCrossfade()
  outputDeviceId = mediaDeviceId
  if (!audio) return
  transitions?.releaseMeter()
  // Keep the element's sink in step too: it is what plays until a context captures the element.
  const pending = [audio.setSinkId(mediaDeviceId)]
  if (audioContext) pending.push(applyContextSink(mediaDeviceId))
  await Promise.all(pending)
}

export const setVolume = (volume: number) => {
  if (transitions) transitions.volume(volume)
  else if (audio) audio.volume = volume
  mix?.volume(volume)
}

export const getDuration = () => {
  if (transitions?.changing()) return 0
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  return audio?.duration || 0
}

// export const getPlaybackRate = () => {
//   return audio?.playbackRate ?? 1
// }

type Noop = () => void

export const onPlaying = (callback: Noop) => {
  if (!audio) throw new Error('audio not defined')

  const playing = () => { if (!transitions?.changing()) callback() }
  addAudioListener('playing', playing)
  return () => {
    removeAudioListener('playing', playing)
  }
}

export const onPause = (callback: Noop) => {
  if (!audio) throw new Error('audio not defined')

  addAudioListener('pause', callback)
  return () => {
    removeAudioListener('pause', callback)
  }
}

export const onEnded = (callback: Noop) => {
  if (!audio) throw new Error('audio not defined')

  const ended = () => { if (!transitions?.suppressEnded()) callback() }
  silentEndListeners.add(callback)
  addAudioListener('ended', ended)
  return () => {
    silentEndListeners.delete(callback)
    removeAudioListener('ended', ended)
  }
}

export const onError: PlayerResourceController['onError'] = handler => (
  playerResourceController.onError(handler)
)

export const onLoadeddata: PlayerResourceController['onLoadeddata'] = handler => (
  playerResourceController.onLoadeddata(handler)
)

export const onLoadstart: PlayerResourceController['onLoadstart'] = handler => (
  playerResourceController.onLoadstart(handler)
)

export const onCanplay: PlayerResourceController['onCanplay'] = handler => (
  playerResourceController.onCanplay(handler)
)

export const onEmptied = (callback: Noop) => {
  if (!audio) throw new Error('audio not defined')

  addAudioListener('emptied', callback)
  return () => {
    removeAudioListener('emptied', callback)
  }
}

export const onTimeupdate = (callback: Noop) => {
  if (!audio) throw new Error('audio not defined')

  addAudioListener('timeupdate', callback)
  return () => {
    removeAudioListener('timeupdate', callback)
  }
}

// 缓冲中
export const onWaiting: PlayerResourceController['onWaiting'] = handler => (
  playerResourceController.onWaiting(handler)
)

export const onSeeking = (callback: Noop) => {
  if (!audio) throw new Error('audio not defined')

  addAudioListener('seeking', callback)
  return () => {
    removeAudioListener('seeking', callback)
  }
}

export const onSeeked = (callback: Noop) => {
  if (!audio) throw new Error('audio not defined')

  addAudioListener('seeked', callback)
  return () => {
    removeAudioListener('seeked', callback)
  }
}

export const onRatechange = (callback: Noop) => {
  if (!audio) throw new Error('audio not defined')

  addAudioListener('ratechange', callback)
  return () => {
    removeAudioListener('ratechange', callback)
  }
}

// 可见性改变
export const onVisibilityChange = (callback: Noop) => {
  document.addEventListener('visibilitychange', callback)
  return () => {
    document.removeEventListener('visibilitychange', callback)
  }
}


export const getErrorCode = () => {
  return audio?.error?.code
}
