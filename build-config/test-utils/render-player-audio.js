const fs = require('node:fs')
const path = require('node:path')
const { app, BrowserWindow } = require('electron')

const outputPath = process.argv[2]
app.setPath('userData', path.join(outputPath, 'profile'))
app.disableHardwareAcceleration()

const renderCases = async(pluginCode, eqMathCode, typesCode, hallImpulseBase64) => {
  const evaluate = (code, modules = {}) => {
    const exports = {}
    // eslint-disable-next-line no-new-func
    new Function('exports', 'require', code)(exports, name => modules[name])
    return exports
  }
  // Read the production limiter settings so effects-branch references cannot drift from them.
  const production = evaluate(pluginCode)
  const eqMath = evaluate(eqMathCode, { './types': evaluate(typesCode) })
  const legacyFreqs = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
  const legacyBands = gains => legacyFreqs.map((freq, i) => ({ type: 'peaking', freq, gain: gains[i], q: 1.4 }))
  // The old "pop" preset.
  const popGains = [6, 5, -3, -2, 5, 4, -4, -3, 6, 4]
  // Preamp the old setEqualizerGains applied to popGains, captured at b79d8d97 (old API, before the
  // parametric chain). With this preamp the old API rendered the legacy-curve reference graph below
  // with zero sample error. The reference itself uses autoPreamp: the output limiter turns even a
  // one-ulp preamp difference into ~4e-5 sample error at 0.9 amplitude, so the preamp is compared
  // separately (legacyPreampRatio) and the samples check the chain.
  const legacyPopPreamp = { 44100: 0.404185210994824, 48000: 0.40417876085930116 }
  const parametricBands = [
    { type: 'lowshelf', freq: 100, gain: 4, q: 0.7 },
    { type: 'peaking', freq: 1000, gain: -3, q: 2 },
    { type: 'highshelf', freq: 8000, gain: 2, q: 0.7 },
  ]
  // rebuild-live switches from the pop curve plus a long-ringing low band to the parametric bands.
  const ringingBands = [...legacyBands(popGains), { type: 'peaking', freq: 30, gain: 6, q: 5 }]
  // ...with this input in both channels: [amplitude, frequency] of each tone.
  const rebuildTones = [[0.25, 1000], [0.25, 30]]
  const connectBands = (context, from, bands) => bands.reduce((tail, band) => {
    const filter = context.createBiquadFilter()
    filter.type = band.type
    filter.frequency.value = band.freq
    filter.gain.value = band.gain
    filter.Q.value = band.q
    return tail.connect(filter)
  }, from)
  const render = async(scenario, sampleRate, amplitude, reference) => {
    const context = new window.OfflineAudioContext(2, sampleRate * 3, sampleRate)
    const input = context.createBuffer(2, sampleRate * 3, sampleRate)
    for (let channel = 0; channel < 2; channel++) {
      const samples = input.getChannelData(channel)
      const frequency = scenario == 'mode-live' ? (channel ? 70 : 100) : (channel ? 700 : 1000)
      for (let i = 0; i < samples.length; i++) {
        samples[i] = scenario == 'rebuild-live'
          ? rebuildTones.reduce((sum, [toneAmplitude, toneFrequency]) => sum + toneAmplitude * Math.sin(2 * Math.PI * toneFrequency * i / sampleRate), 0)
          : amplitude * Math.sin(2 * Math.PI * frequency * i / sampleRate)
      }
    }
    const source = context.createBufferSource()
    source.buffer = input
    const impulse = context.createBuffer(1, 256, sampleRate)
    impulse.getChannelData(0)[0] = 1
    const wet = scenario == 'enabled' || scenario == 'reenabled'
    const changesDuringPlayback = []

    if (reference) {
      let output = context.destination
      // Every effects-branch scenario ends in the production output limiter.
      if (['disabled', 'reset', 'during-playback', 'enabled', 'reenabled', 'eq', 'restore-effects',
        'boost', 'eq-reset', 'eq-live', 'visualization-off', 'legacy-curve', 'rebuild-live', 'advanced', 'advanced-off'].includes(scenario)) {
        output = context.createDynamicsCompressor()
        output.threshold.value = production.LIMITER_THRESHOLD_DB
        output.knee.value = production.LIMITER_KNEE
        output.ratio.value = production.LIMITER_RATIO
        output.attack.value = production.LIMITER_ATTACK
        output.release.value = production.LIMITER_RELEASE
        const makeup = context.createGain()
        makeup.gain.value = production.LIMITER_MAKEUP_GAIN
        output.connect(makeup).connect(context.destination)
      }
      if (wet) {
        // The gains reverbGains gives s2_r4_bd (saved 1.8 / 0.9) at mix 50: dry 1, wet 0.5.
        const dryGain = context.createGain()
        dryGain.gain.value = 1
        const wetGain = context.createGain()
        wetGain.gain.value = 0.5
        const convolver = context.createConvolver()
        convolver.buffer = impulse
        const panner = context.createPanner()
        source.connect(dryGain).connect(panner)
        source.connect(convolver).connect(wetGain).connect(panner)
        panner.connect(output)
      } else if (scenario == 'advanced') {
        const trim = context.createGain()
        trim.gain.value = 0.5
        source.connect(trim).connect(output)
      } else if (['eq', 'advanced-off', 'restore-effects', 'boost', 'eq-live', 'visualization-off'].includes(scenario)) {
        const filter = context.createBiquadFilter()
        filter.type = 'peaking'
        filter.frequency.value = 1000
        filter.Q.value = 1.4
        filter.gain.value = scenario == 'boost' || scenario == 'eq-live' ? 6 : -6
        const preamp = context.createGain()
        // +6 dB at the center needs -7 dB preamp, including the 1 dB margin.
        preamp.gain.value = filter.gain.value > 0 ? 10 ** (-7 / 20) : 1
        source.connect(preamp).connect(filter).connect(output)
      } else if (scenario == 'legacy-curve') {
        const preamp = context.createGain()
        preamp.gain.value = eqMath.autoPreamp(legacyBands(popGains), sampleRate)
        connectBands(context, source.connect(preamp), legacyBands(popGains)).connect(output)
      } else if (scenario == 'rebuild-live') {
        const preamp = context.createGain()
        preamp.gain.value = eqMath.autoPreamp(parametricBands, sampleRate)
        connectBands(context, source.connect(preamp), parametricBands).connect(output)
      } else source.connect(output)
    } else {
      // Substitute only the media input; the production graph and DSP nodes are real.
      window.AudioContext = function() { return context }
      context.createMediaElementSource = () => source
      window.app_event = { on() {}, off() {} }
      const player = {}
      // Execute the compiled production module inside the isolated test page.
      // eslint-disable-next-line no-new-func
      new Function('exports', pluginCode)(player)
      if (scenario == 'original') player.setSoundEffectMode('original')
      player.createAudio()
      player.getAnalyser()
      if (scenario.startsWith('limiter-')) {
        player.setAudioFeaturePolicy({ soundEffects: 'resident', audioVisualization: 'resident' })
        player.prepareAudioFeature('soundEffects')
      }
      // The old 10-band curves, as the settings layer now sends them.
      const setEqualizerGains = gains => {
        const bands = legacyBands(gains)
        player.setEqualizer({ bands, preamp: eqMath.autoPreamp(bands, sampleRate) })
      }
      const eq = gain => legacyFreqs.map(freq => freq == 1000 ? gain : 0)
      if (['eq', 'restore-effects', 'visualization-off'].includes(scenario)) setEqualizerGains(eq(-6))
      if (scenario == 'advanced' || scenario == 'advanced-off') {
        setEqualizerGains(eq(-6))
        await player.enableAdvancedEq(() => { throw new Error('Failed to process advanced EQ') }, () => ({
          banks: [{ channels: [[], []], gains: [0.5, 0.5] }], slot: 0, factor: 1, protect: 'off',
        }))
        if (scenario == 'advanced-off') player.disableAdvancedEq()
      }
      if (scenario == 'visualization-off') {
        player.setAudioFeaturePolicy({ soundEffects: 'onDemand', audioVisualization: 'off' })
      }
      if (scenario == 'policy-off' || scenario == 'effects-off-live') {
        setEqualizerGains(eq(6))
        player.setConvolver(impulse, 1, 0.5)
        const disableEffects = () => player.setAudioFeaturePolicy({ soundEffects: 'off', audioVisualization: 'off' })
        if (scenario == 'policy-off') disableEffects()
        else {
          changesDuringPlayback.push(context.suspend(1).then(() => {
            disableEffects()
            return context.resume()
          }))
        }
      }
      if (['boost', 'original', 'eq-reset'].includes(scenario)) setEqualizerGains(eq(6))
      if (scenario == 'overlap') setEqualizerGains(legacyFreqs.map(freq => [500, 1000, 2000].includes(freq) ? 12 : 0))
      if (scenario == 'eq-reset') setEqualizerGains(eq(0))
      if (scenario == 'legacy-curve') setEqualizerGains(popGains)
      if (scenario == 'rebuild-live') {
        player.setEqualizer({ bands: ringingBands, preamp: eqMath.autoPreamp(ringingBands, sampleRate) })
        // 11 bands -> 3 bands builds a new chain at 0.5 s.
        changesDuringPlayback.push(context.suspend(0.5).then(() => {
          player.setEqualizer({ bands: parametricBands, preamp: eqMath.autoPreamp(parametricBands, sampleRate) })
          return context.resume()
        }))
        // Offline rendering outruns the clock: hold at these points so the player's timers fire there
        // (mid-switch; after the crossfade; after the old chain's decay delay, when it is disconnected).
        for (const [time, wait] of [[0.52, 50], [0.6, 100], [0.9, 400]]) {
          changesDuringPlayback.push(context.suspend(time).then(async() => {
            await new Promise(resolve => setTimeout(resolve, wait))
            return context.resume()
          }))
        }
      }
      if (scenario == 'restore-effects') {
        player.setSoundEffectMode('original')
        player.setSoundEffectMode('effects')
      }
      if (scenario == 'mode-live') {
        for (const [time, mode] of [[1.013, 'original'], [1.023, 'effects'], [1.033, 'original']]) {
          changesDuringPlayback.push(context.suspend(time).then(() => {
            player.setSoundEffectMode(mode)
            return context.resume()
          }))
        }
      }
      if (scenario == 'eq-live') {
        for (const [time, band] of [[1.013, 1000], [1.023, 500], [1.033, 0], [1.043, 1000]]) {
          changesDuringPlayback.push(context.suspend(time).then(() => {
            setEqualizerGains(legacyFreqs.map(freq => freq == band ? 6 : 0))
            return context.resume()
          }))
        }
      }
      if (['disabled', 'reset', 'during-playback', 'enabled', 'reenabled', 'original', 'mode-live'].includes(scenario)) {
        player.setConvolver(impulse, 1, 0.5)
        if (scenario == 'during-playback') {
          changesDuringPlayback.push(context.suspend(1).then(() => {
            player.setConvolver(null, 0, 0)
            return context.resume()
          }))
        } else if (!wet && scenario != 'original' && scenario != 'mode-live') {
          player.setConvolver(null, 0, 0)
          if (scenario == 'reset') player.setConvolver(null, 0, 0)
        } else if (scenario == 'reenabled') {
          player.setConvolver(null, 0, 0)
          player.setConvolver(impulse, 0.5, 0.2)
          player.setConvolver(impulse, 1, 0.5)
        }
      }
    }

    source.start()
    const rendered = await context.startRendering()
    await Promise.all(changesDuringPlayback)
    return rendered
  }

  // Scene switches through the whole effects chain, as useSoundEffect drives it: EQ, reverb with the
  // real bright-hall impulse and 3D panning. pop and 8d have no reverb; concert has bright-hall at mix 60.
  const hallImpulse = Uint8Array.from(atob(hallImpulseBase64), char => char.charCodeAt(0)).buffer
  const switchScenes = {
    pop: { bands: legacyBands(popGains) },
    // reverbGains(bright-hall: mainGain 0.8, sendGain 2.4, mix 60)
    concert: { bands: [{ type: 'lowshelf', freq: 120, gain: 3, q: 1.4 }, { type: 'highshelf', freq: 8000, gain: 2.5, q: 1.4 }], dry: 0.8, wet: 2.88 },
    // radius 5 and speed 25 as the panner sees them
    '8d': { bands: legacyBands(popGains.map(() => 0)), panner: { radius: 0.5, period: 0.72 * 26 } },
  }
  const sceneSwitches = [[1, 'concert'], [2, 'pop'], [3, '8d'], [4, 'pop'], [5, 'concert'], [6, '8d'], [7, 'pop']]
  const renderSceneSwitches = async sampleRate => {
    const duration = 8
    const context = new window.OfflineAudioContext(2, sampleRate * duration, sampleRate)
    const impulse = await context.decodeAudioData(hallImpulse.slice(0))
    // A realtime context loads the HRTF database when it is created; an offline one stalls when the
    // first HRTF panner appears mid-render, so load it before rendering starts.
    context.createPanner().panningModel = 'HRTF'
    const input = context.createBuffer(2, sampleRate * duration, sampleRate)
    for (let channel = 0; channel < 2; channel++) {
      const samples = input.getChannelData(channel)
      for (let i = 0; i < samples.length; i++) samples[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / sampleRate)
    }
    const source = context.createBufferSource()
    source.buffer = input
    window.AudioContext = function() { return context }
    context.createMediaElementSource = () => source
    window.app_event = { on() {}, off() {} }
    const player = evaluate(pluginCode)
    player.createAudio()
    player.getAnalyser()
    const applyScene = name => {
      const scene = switchScenes[name]
      player.setEqualizer({ bands: scene.bands, preamp: eqMath.autoPreamp(scene.bands, sampleRate) })
      if (scene.wet) player.setConvolver(impulse, scene.dry, scene.wet)
      else player.setConvolver(null, 0, 0)
      if (scene.panner) {
        player.setPannerSoundR(scene.panner.radius)
        player.setPannerPeriod(scene.panner.period)
        player.startPanner()
      } else player.stopPanner()
    }
    applyScene('pop')
    const changes = []
    for (const [time, name] of sceneSwitches) {
      changes.push(context.suspend(time).then(() => {
        applyScene(name)
        return context.resume()
      }))
      // Hold the clock after each switch so the player's timers run where they would in real time.
      for (const delay of [0.06, 0.2, 0.5]) {
        changes.push(context.suspend(time + delay).then(async() => {
          await new Promise(resolve => setTimeout(resolve, 30))
          return context.resume()
        }))
      }
    }
    source.start()
    const rendered = await context.startRendering()
    await Promise.all(changes)
    const switches = sceneSwitches.map(([time, name]) => {
      let switchMaxStep = 0
      let steadyStep = 0
      let switchStepTime = 0
      let clickRatio = 0
      let clickTime = 0
      for (let channel = 0; channel < 2; channel++) {
        const output = rendered.getChannelData(channel)
        // Every stage passes the 440 Hz tone as a 440 Hz tone, so a smooth output never steps by more
        // than its own amplitude times 2π·440/rate: compare the two in 2.5 ms blocks.
        const block = Math.round(sampleRate * 0.0025)
        for (let start = Math.floor(sampleRate * (time - 0.005)); start < sampleRate * (time + 0.5); start += block) {
          let step = 0
          let amplitude = 0
          for (let i = start; i < start + block; i++) {
            step = Math.max(step, Math.abs(output[i] - output[i - 1]))
            amplitude = Math.max(amplitude, Math.abs(output[i]))
          }
          const ratio = step / (amplitude * 2 * Math.PI * 440 / sampleRate)
          if (ratio > clickRatio) { clickRatio = ratio; clickTime = start / sampleRate }
        }
        const maxStepIn = (from, to) => {
          let step = 0
          let at = 0
          for (let i = Math.floor(sampleRate * from); i < sampleRate * to; i++) {
            const value = Math.abs(output[i] - output[i - 1])
            if (value > step) { step = value; at = i / sampleRate }
          }
          return [step, at]
        }
        // The switch window covers the change and every fade it starts; the steady steps come from
        // the music just before it and once it has settled.
        const [step, at] = maxStepIn(time - 0.005, time + 0.5)
        if (step > switchMaxStep) { switchMaxStep = step; switchStepTime = at }
        steadyStep = Math.max(steadyStep, maxStepIn(time - 0.4, time - 0.01)[0], maxStepIn(time + 0.5, time + 0.9)[0])
      }
      return { time, name, switchMaxStep, steadyStep, stepRatio: switchMaxStep / steadyStep, switchStepTime, clickRatio, clickTime }
    })
    let peak = 0
    for (let channel = 0; channel < 2; channel++) {
      for (const value of rendered.getChannelData(channel)) peak = Math.max(peak, Math.abs(value))
    }
    return { scenario: 'scene-switch', sampleRate, switches, peak }
  }

  const results = []
  for (const sampleRate of [44100, 48000]) results.push(await renderSceneSwitches(sampleRate))
  // The production chain's own nodes, read back with getFrequencyResponse, against eqMath.
  for (const sampleRate of [44100, 48000]) {
    const context = new window.OfflineAudioContext(2, sampleRate, sampleRate)
    const filters = []
    const createBiquadFilter = context.createBiquadFilter.bind(context)
    context.createBiquadFilter = () => {
      const filter = createBiquadFilter()
      filters.push(filter)
      return filter
    }
    window.AudioContext = function() { return context }
    context.createMediaElementSource = () => context.createBufferSource()
    window.app_event = { on() {}, off() {} }
    const player = evaluate(pluginCode)
    player.createAudio()
    player.setEqualizer({ bands: parametricBands, preamp: eqMath.autoPreamp(parametricBands, sampleRate) })
    const frequencies = eqMath.logFrequencies(30)
    const magnitudes = new Float32Array(frequencies.length)
    const phases = new Float32Array(frequencies.length)
    const combined = new Float64Array(frequencies.length).fill(1)
    for (const filter of filters) {
      filter.getFrequencyResponse(new Float32Array(frequencies), magnitudes, phases)
      for (let i = 0; i < combined.length; i++) combined[i] *= magnitudes[i]
    }
    const expected = eqMath.combinedResponseDb(parametricBands, frequencies, sampleRate)
    const maxDbError = Math.max(...expected.map((db, i) => Math.abs(20 * Math.log10(combined[i]) - db)))
    results.push({ scenario: 'parametric-response', sampleRate, filters: filters.map(filter => filter.type), maxDbError })
  }
  for (const sampleRate of [44100, 48000]) {
    for (const amplitude of [0.01, 0.9]) {
      for (const scenario of ['flat', 'disabled', 'reset', 'during-playback', 'enabled', 'reenabled', 'eq',
        'original', 'restore-effects', 'boost', 'overlap', 'eq-reset', 'mode-live', 'eq-live',
        'policy-off', 'visualization-off', 'effects-off-live', 'limiter-unity', 'limiter-near-threshold', 'limiter-ceiling',
        'legacy-curve', 'rebuild-live', 'advanced', 'advanced-off']) {
        // 0.85 is about -1.4 dBFS: just under the -1 dB limiter threshold.
        const input = {
          'limiter-unity': 0.25, 'limiter-near-threshold': 0.85, 'limiter-ceiling': 2, 'rebuild-live': 0.5,
        }[scenario] ?? amplitude
        const actual = await render(scenario, sampleRate, input, false)
        const expected = await render(scenario, sampleRate, input, true)
        let maxError = 0
        let fullError = 0
        let switchMaxStep = 0
        let steadyStep = 0
        let level = Infinity
        let peak = 0
        let settledPeak = 0
        let switchStep = 0
        let switchTime = 0
        let switchSamples = []
        for (let channel = 0; channel < 2; channel++) {
          const output = actual.getChannelData(channel)
          const reference = expected.getChannelData(channel)
          // Measure after the compressor has settled, including after live disable.
          for (let i = sampleRate * 2; i < output.length; i++) {
            maxError = Math.max(maxError, Math.abs(output[i] - reference[i]))
          }
          for (let i = 0; i < output.length; i++) fullError = Math.max(fullError, Math.abs(output[i] - reference[i]))
          const maxStepIn = (from, to) => {
            let step = 0
            for (let i = Math.floor(sampleRate * from); i < sampleRate * to; i++) step = Math.max(step, Math.abs(output[i] - output[i - 1]))
            return step
          }
          // The switch window covers the change, the end of the crossfade and the old chain's disconnection;
          // steady steps come from just before and just after it.
          switchMaxStep = Math.max(switchMaxStep, maxStepIn(0.45, 0.95))
          steadyStep = Math.max(steadyStep, maxStepIn(0.3, 0.45), maxStepIn(1, 1.15))
          // Sine amplitude from the RMS over whole seconds (whole periods of the test tones), quietest channel.
          let sum = 0
          for (let i = sampleRate; i < sampleRate * 3; i++) sum += output[i] ** 2
          level = Math.min(level, Math.sqrt(2 * sum / (sampleRate * 2)))
          for (let i = 0; i < output.length; i++) peak = Math.max(peak, Math.abs(output[i]))
          // Skip the limiter's attack on the first loud samples.
          for (let i = sampleRate * 0.2; i < output.length; i++) settledPeak = Math.max(settledPeak, Math.abs(output[i]))
          for (let i = Math.floor(sampleRate * 0.99); i < sampleRate * 1.1; i++) {
            const step = Math.abs(output[i] - output[i - 1])
            if (step > switchStep) {
              switchStep = step
              switchTime = i / sampleRate
              switchSamples = [...output.slice(i - 2, i + 3)]
            }
          }
        }
        const result = { scenario, sampleRate, amplitude: input, maxError, peak, settledPeak, switchStep, switchTime, switchSamples }
        if (scenario == 'legacy-curve') {
          result.fullError = fullError
          result.legacyPreampRatio = eqMath.autoPreamp(legacyBands(popGains), sampleRate) / legacyPopPreamp[sampleRate]
        }
        if (scenario == 'rebuild-live') {
          Object.assign(result, { switchMaxStep, steadyStep, stepRatio: switchMaxStep / steadyStep, level })
          const preamp = eqMath.autoPreamp(parametricBands, sampleRate)
          // Two tones over whole periods: the RMS-derived amplitude is the root of the summed squares.
          result.expectedLevel = Math.hypot(...rebuildTones.map(([toneAmplitude, toneFrequency]) => {
            const [responseDb] = eqMath.combinedResponseDb(parametricBands, [toneFrequency], sampleRate)
            return toneAmplitude * 10 ** (responseDb / 20) * preamp
          }))
        }
        results.push(result)
      }
    }
  }
  return results
}

app.whenReady().then(async() => {
  const win = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, backgroundThrottling: false },
  })
  win.webContents.setAudioMuted(true)
  await win.loadFile(path.join(outputPath, 'index.html'))
  const [pluginCode, eqMathCode, typesCode] = ['player.js', 'eqMath.js', 'types.js']
    .map(name => JSON.stringify(fs.readFileSync(path.join(outputPath, name), 'utf8')))
  const hallImpulse = JSON.stringify(fs.readFileSync(path.join(__dirname, '../../src/renderer/assets/medias/filters/bright-hall.wav')).toString('base64'))
  const results = await win.webContents.executeJavaScript(`(${renderCases.toString()})(${pluginCode}, ${eqMathCode}, ${typesCode}, ${hallImpulse})`)
  fs.writeFileSync(path.join(outputPath, 'results.json'), JSON.stringify(results))
  app.exit(0)
}).catch(error => {
  console.error(error)
  app.exit(1)
})
