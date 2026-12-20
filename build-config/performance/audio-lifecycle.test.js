const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

const source = fs.readFileSync(path.join(__dirname, '../../src/renderer/plugins/player/index.ts'), 'utf8')
const { outputText } = ts.transpileModule(source.replaceAll('import.meta.url', "'file:///unused-worklet.js'"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
})

const createPlayer = ({ contextSinkError = null, constructorSinkError = null, manualTimeouts = false } = {}) => {
  const nodes = []
  const timeouts = new Map()
  let nextTimeout = 1
  const warnings = []
  const contexts = []
  const timers = new Set()
  const sinkChanges = []
  const contextSinks = []
  let resolveWorklet
  let workletLoads = 0
  const workletReady = new Promise(resolve => { resolveWorklet = resolve })
  // Records automation; values land on their targets at once.
  const param = (value = 0) => ({
    value,
    events: [],
    cancelAndHoldAtTime(time) { this.events.push(['hold', undefined, time]) },
    setValueAtTime(value, time) { this.events.push(['set', value, time]); this.value = value },
    linearRampToValueAtTime(value, time) { this.events.push(['ramp', value, time]); this.value = value },
    setTargetAtTime(value, time) { this.events.push(['target', value, time]); this.target = value },
  })
  const node = type => {
    const result = {
      // `type` is reassigned by the player for filters; `kind` keeps the factory that made the node.
      kind: type,
      type,
      outputs: new Set(),
      gain: param(1),
      frequency: param(),
      Q: param(),
      positionX: param(),
      positionY: param(),
      positionZ: param(),
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
      offset: param(),
      buffer: null,
      started: false,
      stopped: false,
      start() { this.started = true },
      stop() { this.stopped = true },
      setPeriodicWave() {},
      frequencyBinCount: 128,
      connect(target) { this.outputs.add(target); return target },
      disconnect(target) { if (target) this.outputs.delete(target); else this.outputs.clear() },
      getFrequencyResponse(frequencies, magnitudes) { magnitudes.fill(1) },
    }
    nodes.push(result)
    return result
  }
  class AudioContext {
    constructor(options = {}) {
      if (constructorSinkError && 'sinkId' in options) throw constructorSinkError
      this.options = options
      contexts.push(this)
      this.listeners = new Map()
      this.state = 'running'
      this.resumes = 0
      this.currentTime = 0
      this.sampleRate = 48000
      this.destination = { channelCount: 2, channelCountMode: 'explicit', maxChannelCount: 8 }
      this.closed = false
      this.audioWorklet = { addModule() { workletLoads++; return workletReady } }
    }

    createMediaElementSource() { return node('source') }
    createAnalyser() { return node('analyser') }
    createBiquadFilter() { return node('filter') }
    createGain() { return node('gain') }
    createConvolver() { return node('convolver') }
    createDynamicsCompressor() { return node('compressor') }
    createPanner() { return node('panner') }
    createOscillator() { return node('oscillator') }
    createConstantSource() { return node('constant') }
    createPeriodicWave() { return {} }
    async setSinkId(id) {
      contextSinks.push(id)
      if (contextSinkError) throw contextSinkError
    }

    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set())
      this.listeners.get(type).add(listener)
    }

    removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener) }
    emit(type) { for (const listener of [...this.listeners.get(type) ?? []]) listener() }
    async resume() { this.resumes++; this.state = 'running' }
    close() { this.closed = true }
  }
  class Audio {
    constructor() { this.paused = false }
    addEventListener() {}
    removeEventListener() {}
    async setSinkId(id) { sinkChanges.push(id) }
  }
  const exports = {}
  vm.runInNewContext(outputText, {
    exports,
    window: { Audio, AudioContext, app_event: { on() {}, off() {} }, location: { href: 'http://localhost/' } },
    URL,
    // The pitch shifter logs its wiring changes; keep the test output clean.
    console: { ...console, log() {}, warn(...args) { warnings.push(args) } },
    AudioWorkletNode: function() {
      const worklet = node('worklet')
      worklet.parameters = new Map([['pitchFactor', param(1)]])
      worklet.messages = []
      worklet.port = { postMessage(data) { worklet.messages.push(data) }, close() { worklet.closed = true } }
      return worklet
    },
    setTimeout(callback) {
      if (!manualTimeouts) { callback(); return 0 }
      timeouts.set(nextTimeout, callback)
      return nextTimeout++
    },
    clearTimeout(id) { timeouts.delete(id) },
    setInterval(callback) { timers.add(callback); return callback },
    clearInterval(callback) { timers.delete(callback) },
  })
  exports.createAudio()
  const runTimeouts = () => {
    const pending = [...timeouts.values()]
    timeouts.clear()
    for (const callback of pending) callback()
  }
  const pendingTimeouts = () => timeouts.size
  return { player: exports, nodes, contexts, timers, sinkChanges, contextSinks, warnings, resolveWorklet, workletLoads: () => workletLoads, runTimeouts, pendingTimeouts }
}

const tenBands = gains => [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
  .map((freq, i) => ({ type: 'peaking', freq, gain: gains[i], q: 1.4 }))
const threeBands = [
  { type: 'lowshelf', freq: 100, gain: 4, q: 0.7 },
  { type: 'peaking', freq: 1000, gain: -3, q: 2 },
  { type: 'highshelf', freq: 8000, gain: 2, q: 0.7 },
]
const fiveBands = [
  { type: 'peaking', freq: 60, gain: 3, q: 1 },
  { type: 'peaking', freq: 250, gain: -2, q: 1.4 },
  { type: 'peaking', freq: 1000, gain: 1, q: 1.4 },
  { type: 'peaking', freq: 4000, gain: -1, q: 3 },
  { type: 'highshelf', freq: 10000, gain: 2, q: 0.7 },
]
const twoBands = [
  { type: 'lowshelf', freq: 80, gain: -4, q: 0.7 },
  { type: 'peaking', freq: 3000, gain: 5, q: 0.9 },
]
const bandsOf = filters => filters.map(filter => ({
  type: filter.type, freq: filter.frequency.value, gain: filter.gain.value, q: filter.Q.value,
}))

const preampOf = ({ nodes, contexts }) => {
  const source = nodes.find(node => node.kind == 'source')
  return [...source.outputs].find(node => node.kind == 'gain' && !node.outputs.has(contexts[0].destination))
}
// Every connected chain: preamp → filters → the chain's output gain.
const equalizerChains = harness => [...preampOf(harness).outputs].map(first => {
  const filters = []
  let node = first
  while (node.kind == 'filter') {
    filters.push(node)
    node = [...node.outputs][0]
  }
  return { filters, output: node }
})
// The audible chain (output gain 1; the fake ramps land on their targets) and the EQ output it feeds.
const equalizerChain = harness => {
  const chains = equalizerChains(harness)
  const audible = chains.filter(chain => chain.output.gain.value == 1)
  assert.equal(audible.length, 1)
  const [chain] = audible
  return { ...chain, chains, preamp: preampOf(harness), eqOutput: [...chain.output.outputs][0] }
}
// The reverb section: dry gain and impulse slots (send → input → convolver → wet) → space mix → panner / bypass.
const spaceOf = nodes => {
  const panner = nodes.find(node => node.kind == 'panner')
  const spaceMix = nodes.find(node => node.kind == 'gain' && node.outputs.has(panner))
  const wets = new Set(nodes.filter(node => node.kind == 'convolver').flatMap(convolver => [...convolver.outputs]))
  const dry = nodes.find(node => node.kind == 'gain' && node.outputs.has(spaceMix) && !wets.has(node))
  // The player creates the send right after the dry gain.
  const send = nodes[nodes.indexOf(dry) + 1]
  const pannerOutput = [...panner.outputs][0]
  const bypass = [...spaceMix.outputs].find(node => node != panner)
  // Impulse slots, oldest first, read from the send.
  const slots = [...send.outputs].map(input => {
    const convolver = [...input.outputs][0]
    return { input, convolver, wet: [...convolver.outputs][0] }
  })
  return { panner, spaceMix, dry, send, pannerOutput, bypass, slots }
}
// The reverb inputs: the dry gain and the send to the impulses.
const reverbInputs = nodes => {
  const { dry, send } = spaceOf(nodes)
  return new Set([dry, send])
}
const isDisconnected = chain => [...chain.filters, chain.output].every(node => node.outputs.size == 0)
// Automation events after the last hold, with times rounded to whole microseconds.
const eventsAfterHold = param => param.events.slice(param.events.findLastIndex(event => event[0] == 'hold') + 1)
  .map(([kind, value, time]) => [kind, value, Math.round(time * 1e6) / 1e6])

test('setEqualizer builds one filter per band in order', () => {
  const harness = createPlayer()
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.5 })
  const { preamp, filters, eqOutput, chains } = equalizerChain(harness)
  assert.equal(chains.length, 1)
  assert.equal(preamp.gain.value, 0.5)
  assert.equal(harness.nodes.filter(node => node.kind == 'filter').length, 3)
  assert.deepEqual(bandsOf(filters), threeBands)
  assert.deepEqual(eqOutput.outputs, reverbInputs(harness.nodes))
})

test('same shape updates params without rebuilding', () => {
  const harness = createPlayer()
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.5 })
  const before = equalizerChain(harness).filters
  const retuned = threeBands.map(band => ({ ...band, freq: band.freq * 2, gain: -band.gain, q: band.q + 1 }))
  harness.player.setEqualizer({ bands: retuned, preamp: 0.8 })
  const after = equalizerChain(harness)
  assert.equal(after.filters.length, 3)
  after.filters.forEach((filter, i) => assert.equal(filter, before[i]))
  assert.deepEqual(bandsOf(after.filters), retuned)
  assert.equal(after.preamp.gain.value, 0.8)
  // The live envelope keeps the same nodes too.
  harness.contexts[0].currentTime = 1
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.6 })
  const live = equalizerChain(harness)
  live.filters.forEach((filter, i) => assert.equal(filter, before[i]))
  assert.deepEqual(bandsOf(live.filters), threeBands)
  assert.equal(live.preamp.gain.value, 0.6)
  assert.equal(harness.nodes.filter(node => node.kind == 'filter').length, 3)
  assert.equal(live.chains.length, 1)
})

test('shape change crossfades to a new chain and retires the old one after it decays', () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.5 })
  const context = harness.contexts[0]
  const old = equalizerChain(harness)
  context.currentTime = 1
  harness.player.setEqualizer({ bands: fiveBands, preamp: 0.8 })
  const next = equalizerChain(harness)
  assert.equal(next.chains.length, 2)
  assert.deepEqual(bandsOf(next.filters), fiveBands)
  assert.ok(next.filters.every(filter => !old.filters.includes(filter)))
  assert.equal(next.eqOutput, old.eqOutput)
  // Linear crossfade over 10–40 ms; the preamp stays at the lower preamp until it ends, then rises.
  assert.deepEqual(eventsAfterHold(old.output.gain), [['set', 1, 1.01], ['ramp', 0, 1.04]])
  assert.deepEqual(next.output.gain.events.map(([kind, value, time]) => [kind, value, Math.round(time * 1e6) / 1e6]),
    [['set', 0, 1.01], ['ramp', 1, 1.04]])
  assert.deepEqual(eventsAfterHold(next.preamp.gain), [['set', 0.5, 1], ['ramp', 0.5, 1.01], ['set', 0.5, 1.04], ['ramp', 0.8, 1.05]])
  // After the crossfade the old chain stays connected, silent, while its tail decays.
  context.currentTime = 1.05
  harness.runTimeouts()
  assert.equal(equalizerChains(harness).length, 2)
  assert.equal(harness.pendingTimeouts(), 1)
  context.currentTime = 1.2
  harness.runTimeouts()
  assert.equal(equalizerChains(harness).length, 2)
  context.currentTime = 1.4
  harness.runTimeouts()
  assert.equal(equalizerChains(harness).length, 1)
  assert.ok(isDisconnected(old))
  assert.deepEqual(next.eqOutput.outputs, reverbInputs(harness.nodes))
  assert.equal(harness.pendingTimeouts(), 0)
})

test('a second rebuild during the crossfade settles on the latest bands at full preamp', () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.5 })
  const context = harness.contexts[0]
  const first = equalizerChain(harness)
  context.currentTime = 1
  harness.player.setEqualizer({ bands: fiveBands, preamp: 0.4 })
  const second = equalizerChain(harness)
  harness.player.setEqualizer({ bands: twoBands, preamp: 0.7 })
  // Waits for the running crossfade: no third chain yet.
  assert.equal(equalizerChains(harness).length, 2)
  context.currentTime = 1.05
  harness.runTimeouts()
  // The silent first chain is dropped; the second fades out as the latest fades in.
  const third = equalizerChain(harness)
  assert.deepEqual(bandsOf(third.filters), twoBands)
  assert.ok(isDisconnected(first))
  assert.deepEqual(equalizerChains(harness).map(chain => chain.output), [second.output, third.output])
  context.currentTime = 1.1
  harness.runTimeouts()
  context.currentTime = 1.5
  harness.runTimeouts()
  const settled = equalizerChain(harness)
  assert.equal(settled.chains.length, 1)
  assert.ok(isDisconnected(second))
  assert.deepEqual(bandsOf(settled.filters), twoBands)
  assert.equal(settled.preamp.gain.value, 0.7)
  assert.equal(harness.pendingTimeouts(), 0)
})

test('returning to the old shape during the crossfade still restores the preamp', () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.5 })
  const context = harness.contexts[0]
  context.currentTime = 1
  harness.player.setEqualizer({ bands: fiveBands, preamp: 0.4 })
  const retuned = threeBands.map(band => ({ ...band, gain: band.gain / 2 }))
  harness.player.setEqualizer({ bands: retuned, preamp: 0.9 })
  for (const time of [1.05, 1.1, 1.5]) {
    context.currentTime = time
    harness.runTimeouts()
  }
  const settled = equalizerChain(harness)
  assert.equal(settled.chains.length, 1)
  assert.deepEqual(bandsOf(settled.filters), retuned)
  assert.equal(settled.preamp.gain.value, 0.9)
})

test('the crossfade end waits until the audio clock has rendered it', () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.5 })
  const context = harness.contexts[0]
  context.currentTime = 1
  harness.player.setEqualizer({ bands: twoBands, preamp: 0.7 })
  harness.player.setEqualizer({ bands: fiveBands, preamp: 0.4 })
  // The timer fired but the output has not rendered past the crossfade yet.
  context.currentTime = 1.02
  harness.runTimeouts()
  assert.deepEqual(bandsOf(equalizerChain(harness).filters), twoBands)
  assert.equal(harness.pendingTimeouts(), 1)
  context.currentTime = 1.05
  harness.runTimeouts()
  assert.deepEqual(bandsOf(equalizerChain(harness).filters), fiveBands)
})

test('a suspended context keeps the fading chain until its clock passes the crossfade', () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.5 })
  const context = harness.contexts[0]
  const old = equalizerChain(harness)
  context.currentTime = 1
  harness.player.setEqualizer({ bands: twoBands, preamp: 0.7 })
  context.state = 'suspended'
  for (let i = 0; i < 3; i++) harness.runTimeouts()
  assert.equal(equalizerChains(harness).length, 2)
  assert.equal(harness.pendingTimeouts(), 1)
  context.state = 'running'
  for (const time of [1.05, 1.4]) {
    context.currentTime = time
    harness.runTimeouts()
  }
  assert.equal(equalizerChains(harness).length, 1)
  assert.ok(isDisconnected(old))
})

test('releasing the effects during the decay disconnects every chain', () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.5 })
  const context = harness.contexts[0]
  context.currentTime = 1
  harness.player.setEqualizer({ bands: twoBands, preamp: 0.7 })
  context.currentTime = 1.05
  harness.runTimeouts()
  const chains = equalizerChains(harness)
  assert.equal(chains.length, 2)
  harness.player.setAudioFeaturePolicy({ soundEffects: 'off', audioVisualization: 'off' })
  // The decay timer re-arms against the clock; the disposal timer then clears it.
  context.currentTime = 1.1
  harness.runTimeouts()
  assert.equal(harness.player.getAudioFeatureState().effectsLoaded, false)
  assert.equal(harness.pendingTimeouts(), 0)
  for (const chain of chains) assert.ok(isDisconnected(chain))
  assert.ok(harness.nodes.filter(node => node.kind == 'filter').every(node => node.outputs.size == 0))
})

test('empty bands bypass the filter chain', () => {
  const harness = createPlayer()
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.5 })
  const old = equalizerChain(harness)
  harness.player.setEqualizer({ bands: [], preamp: 1 })
  const { preamp, filters, output, eqOutput, chains } = equalizerChain(harness)
  assert.equal(chains.length, 1)
  assert.equal(filters.length, 0)
  assert.equal(preamp.gain.value, 1)
  assert.deepEqual(preamp.outputs, new Set([output]))
  assert.deepEqual(eqOutput.outputs, reverbInputs(harness.nodes))
  assert.ok(isDisconnected(old))
})

test('the pitch shifter follows the EQ output and stays put across rebuilds', async() => {
  const harness = createPlayer()
  harness.player.setEqualizer({ bands: twoBands, preamp: 0.7 })
  harness.player.setPitchShifter(1.2)
  harness.resolveWorklet()
  await new Promise(resolve => setImmediate(resolve))
  const worklet = harness.nodes.find(node => node.kind == 'worklet')
  const { eqOutput } = equalizerChain(harness)
  assert.deepEqual(eqOutput.outputs, new Set([worklet]))
  assert.deepEqual(worklet.outputs, reverbInputs(harness.nodes))
  for (const bands of [[], threeBands]) {
    harness.player.setEqualizer({ bands, preamp: 0.5 })
    assert.equal(equalizerChain(harness).eqOutput, eqOutput)
    assert.deepEqual(eqOutput.outputs, new Set([worklet]))
  }
  harness.player.setPitchShifter(1)
  assert.deepEqual(eqOutput.outputs, reverbInputs(harness.nodes))
  assert.equal(worklet.outputs.size, 0)
})

test('the pitch shifter stays on the EQ output through a crossfaded rebuild during playback', async() => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setEqualizer({ bands: twoBands, preamp: 0.7 })
  harness.player.setPitchShifter(1.2)
  harness.resolveWorklet()
  await new Promise(resolve => setImmediate(resolve))
  const worklet = harness.nodes.find(node => node.kind == 'worklet')
  const { eqOutput } = equalizerChain(harness)
  const context = harness.contexts[0]
  context.currentTime = 1
  harness.player.setEqualizer({ bands: fiveBands, preamp: 0.5 })
  const crossfading = equalizerChain(harness)
  assert.equal(crossfading.chains.length, 2)
  for (const chain of crossfading.chains) assert.deepEqual(chain.output.outputs, new Set([eqOutput]))
  assert.deepEqual(eqOutput.outputs, new Set([worklet]))
  for (const time of [1.05, 1.4]) {
    context.currentTime = time
    harness.runTimeouts()
  }
  const settled = equalizerChain(harness)
  assert.equal(settled.chains.length, 1)
  assert.equal(settled.eqOutput, eqOutput)
  assert.deepEqual(eqOutput.outputs, new Set([worklet]))
  assert.deepEqual(worklet.outputs, reverbInputs(harness.nodes))
})

test('an input applied directly after a crossfade is not applied again when a later crossfade ends', () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.5 })
  const context = harness.contexts[0]
  context.currentTime = 1
  harness.player.setEqualizer({ bands: fiveBands, preamp: 0.4 })
  // Waits for the running crossfade.
  harness.player.setEqualizer({ bands: twoBands, preamp: 0.7 })
  // The crossfade has been rendered but its timer has not run yet: the newest input crossfades at once.
  context.currentTime = 1.05
  harness.player.setEqualizer({ bands: threeBands, preamp: 0.6 })
  const { preamp } = equalizerChain(harness)
  context.currentTime = 1.1
  harness.runTimeouts()
  // No second envelope at 1.1: the last hold is the one the crossfade started with.
  const holds = preamp.gain.events.filter(event => event[0] == 'hold')
  assert.equal(Math.round(holds.at(-1)[2] * 1e6) / 1e6, 1.05)
  assert.deepEqual(bandsOf(equalizerChain(harness).filters), threeBands)
})

test('a full correction plus a full scene (32 bands) builds 32 filters in order', () => {
  const harness = createPlayer()
  const bands = Array.from({ length: 32 }, (_, i) => ({ type: 'peaking', freq: 100 * (i + 1), gain: 1, q: 1 }))
  harness.player.setEqualizer({ bands, preamp: 0.5 })
  const { filters } = equalizerChain(harness)
  assert.equal(filters.length, 32)
  assert.deepEqual(bandsOf(filters), bands)
})

test('out-of-range bands are clamped and capped at 32', () => {
  const harness = createPlayer()
  const bands = Array.from({ length: 33 }, (_, i) => ({ type: 'peaking', freq: 100 * (i + 1), gain: 1, q: 1 }))
  bands[0] = { type: 'peaking', freq: 5, gain: 40, q: 50 }
  bands[1] = { type: 'lowshelf', freq: 90000, gain: -40, q: 0.01 }
  bands[2] = { type: 'peaking', freq: Number.NaN, gain: Number.NaN, q: Number.NaN }
  harness.player.setEqualizer({ bands, preamp: 2 })
  const { preamp, filters } = equalizerChain(harness)
  assert.equal(filters.length, 32)
  assert.equal(filters[31].frequency.value, 3200)
  // The headphone-correction range covers every band: gain ±24 dB, Q 0.1–10.
  assert.deepEqual(bandsOf(filters.slice(0, 2)), [
    { type: 'peaking', freq: 20, gain: 24, q: 10 },
    { type: 'lowshelf', freq: 20000, gain: -24, q: 0.1 },
  ])
  assert.equal(filters[2].gain.value, 0)
  assert.ok(Number.isFinite(filters[2].frequency.value) && Number.isFinite(filters[2].Q.value))
  assert.equal(preamp.gain.value, 1)
})

test('measured correction bands reach the filters unchanged', () => {
  const harness = createPlayer()
  const bands = [
    { type: 'peaking', freq: 37, gain: 20, q: 0.18 },
    { type: 'lowshelf', freq: 105, gain: -18.5, q: 0.7 },
    { type: 'peaking', freq: 1000, gain: 3, q: 1.4 },
  ]
  harness.player.setEqualizer({ bands, preamp: 0.1 })
  assert.deepEqual(bandsOf(equalizerChain(harness).filters), bands)
})

test('the effects sample rate is known once the context exists', () => {
  const { player } = createPlayer()
  assert.equal(player.getEffectsSampleRate(), null)
  player.getAnalyser()
  assert.equal(player.getEffectsSampleRate(), 48000)
})

test('original mode with saved EQ does not allocate optional audio resources', () => {
  const { player, contexts } = createPlayer()
  player.setSoundEffectMode('original')
  player.setEqualizer({ bands: [{ type: 'peaking', freq: 1000, gain: 6, q: 1.4 }], preamp: 0.45 })
  assert.equal(contexts.length, 0)
})

test('disabled policies block actual analyser and effect initialization', () => {
  const { player, contexts } = createPlayer()
  player.setAudioFeaturePolicy({ soundEffects: 'off', audioVisualization: 'off' })
  player.setSoundEffectMode('effects')
  player.setEqualizer({ bands: [{ type: 'peaking', freq: 31, gain: 6, q: 1.4 }], preamp: 0.45 })
  player.setConvolver({}, 1.8, 0.9)
  player.startPanner()
  assert.equal(player.getAnalyser(), null)
  assert.equal(contexts.length, 0)
})

test('maximum output channels initialize only shared output and prevent pointless restart requests', () => {
  const { player, nodes, contexts } = createPlayer()
  player.setAudioFeaturePolicy({ soundEffects: 'off', audioVisualization: 'off' })
  player.setMaxOutputChannelCount(true)
  assert.equal(contexts.length, 1)
  assert.equal(contexts[0].destination.channelCount, 8)
  assert.equal(nodes.some(node => ['filter', 'analyser', 'convolver', 'panner'].includes(node.type)), false)
  assert.equal(player.getAudioFeatureState().restartRequired, false)
})

test('analyser release keeps shared original output alive and marks removable residue', () => {
  const { player, nodes, contexts } = createPlayer()
  player.setAudioFeaturePolicy({ soundEffects: 'off', audioVisualization: 'onDemand' })
  const first = player.acquireAnalyser()
  const second = player.acquireAnalyser()
  assert.equal(first.analyser, second.analyser)
  first.release()
  assert.equal(player.getAudioFeatureState().analyserLoaded, true)
  second.release()
  assert.equal(player.getAudioFeatureState().analyserLoaded, false)
  assert.equal(contexts[0].closed, false)
  const output = nodes.find(node => node.type == 'source')
  assert.equal(output.outputs.size, 1)
  player.setAudioFeaturePolicy({ soundEffects: 'off', audioVisualization: 'off' })
  assert.equal(player.getAudioFeatureState().restartRequired, true)
})

test('turning effects off stops panning and releases the convolution buffer without closing output', () => {
  const { player, nodes, contexts, timers } = createPlayer()
  player.setAudioFeaturePolicy({ soundEffects: 'onDemand', audioVisualization: 'off' })
  player.setConvolver({}, 1.8, 0.9)
  player.startPanner()
  assert.equal(nodes.filter(node => node.type == 'oscillator' && !node.stopped).length, 2)
  player.setAudioFeaturePolicy({ soundEffects: 'off', audioVisualization: 'off' })
  assert.equal(nodes.filter(node => node.type == 'oscillator' && !node.stopped).length, 0)
  assert.equal(nodes.find(node => node.type == 'convolver').buffer, null)
  assert.equal(contexts[0].closed, false)
  assert.equal(player.getAudioFeatureState().effectsActive, false)
})

test('resident prewarm works with a non-default output device', async() => {
  const { player, contexts, contextSinks } = createPlayer()
  player.setAudioFeaturePolicy({ soundEffects: 'resident', audioVisualization: 'resident' })
  await player.setMediaDeviceId('speakers')
  player.prepareAudioFeature('soundEffects')
  player.prepareAudioFeature('audioVisualization')
  assert.equal(contexts.length, 1)
  assert.equal(contexts[0].options.sinkId, 'speakers')
  assert.deepEqual(contextSinks, [])
  assert.equal('deviceBlocked' in player.getAudioFeatureState(), false)
  assert.equal(player.getAudioFeatureState().effectsLoaded, true)
  assert.equal(player.getAudioFeatureState().analyserLoaded, true)
})

test('a context created after a device was chosen opens on it', async() => {
  const { player, contexts, contextSinks } = createPlayer()
  await player.setMediaDeviceId('speakers')
  assert.equal(contexts.length, 0)
  player.getAnalyser()
  assert.equal(contexts.length, 1)
  // Chosen at construction, so the captured element never plays on the default output.
  assert.equal(contexts[0].options.sinkId, 'speakers')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(contextSinks, [])
})

test('a context created on the default device passes no sink option', async() => {
  const { player, contexts, contextSinks } = createPlayer()
  await player.setMediaDeviceId('default')
  player.getAnalyser()
  assert.equal(contexts.length, 1)
  assert.equal('sinkId' in contexts[0].options, false)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(contextSinks, [])
})

test('a context that cannot open on the chosen device falls back to the default and retries the sink', async() => {
  const { player, contexts, contextSinks } = createPlayer({ constructorSinkError: new Error('sinkId unsupported') })
  await player.setMediaDeviceId('speakers')
  assert.ok(player.getAnalyser())
  assert.equal(contexts.length, 1)
  assert.equal('sinkId' in contexts[0].options, false)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(contextSinks, ['speakers'])
})

test('an unavailable device at context creation warns and keeps playing on the default output', async() => {
  const { player, contexts, warnings } = createPlayer({
    constructorSinkError: new Error('Requested device not found'),
    contextSinkError: new Error('Requested device not found'),
  })
  await player.setMediaDeviceId('gone')
  assert.ok(player.getAnalyser())
  assert.equal(contexts.length, 1)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(warnings.length, 1)
  assert.match(String(warnings[0][0]), /output device unavailable/)
})

test('a context opened on a device that vanished resumes on the default output', async() => {
  const { player, contexts, warnings } = createPlayer()
  await player.setMediaDeviceId('gone')
  player.getAnalyser()
  const [context] = contexts
  assert.equal(context.options.sinkId, 'gone')
  // Chromium reports the missing device with error events, then suspends on the default output.
  context.emit('error')
  context.emit('error')
  assert.equal(context.resumes, 0)
  context.state = 'suspended'
  context.emit('statechange')
  assert.equal(context.resumes, 1)
  assert.equal(warnings.length, 1)
  assert.match(String(warnings[0][0]), /output device unavailable/)
  // Recovery is one-shot: later state changes are left alone.
  context.state = 'suspended'
  context.emit('error')
  context.emit('statechange')
  assert.equal(context.resumes, 1)
})

test('a context opened on an available device is never resumed by the recovery', async() => {
  const { player, contexts, warnings } = createPlayer()
  await player.setMediaDeviceId('speakers')
  player.getAnalyser()
  const [context] = contexts
  context.state = 'suspended'
  context.emit('statechange')
  assert.equal(context.resumes, 0)
  assert.equal(warnings.length, 0)
})

test('default device id maps to the empty context sink', async() => {
  const { player, contextSinks, sinkChanges } = createPlayer()
  player.getAnalyser()
  await player.setMediaDeviceId('speakers')
  await player.setMediaDeviceId('default')
  assert.equal(contextSinks.at(-1), '')
  assert.equal(sinkChanges.at(-1), 'default')
})

test('a rejected context sink rejects setMediaDeviceId', async() => {
  const { player } = createPlayer({ contextSinkError: new Error('Requested device not found') })
  player.getAnalyser()
  await assert.rejects(player.setMediaDeviceId('gone'))
})

test('maximum output channels follow the context to its new device', async() => {
  const { player, contexts } = createPlayer()
  player.setMaxOutputChannelCount(true)
  const destination = contexts[0].destination
  assert.equal(destination.channelCount, 8)
  const setSinkId = contexts[0].setSinkId
  contexts[0].setSinkId = async id => {
    await setSinkId.call(contexts[0], id)
    destination.maxChannelCount = 6
    destination.channelCount = 2
  }
  await player.setMediaDeviceId('surround')
  assert.equal(destination.channelCount, 6)
})

test('resident effect prewarm preserves original output and analyser independence', () => {
  const { player, nodes } = createPlayer()
  player.setSoundEffectMode('original')
  player.setAudioFeaturePolicy({ soundEffects: 'resident', audioVisualization: 'off' })
  player.prepareAudioFeature('soundEffects')
  assert.equal(player.getAudioFeatureState().effectsLoaded, true)
  assert.equal(player.getAudioFeatureState().effectsActive, false)
  assert.equal(nodes.some(node => node.type == 'analyser'), false)
  const source = nodes.find(node => node.type == 'source')
  assert.ok([...source.outputs].some(output => output.gain?.value == 1))
})

test('a pending pitch worklet load cannot create an effect node after the feature is switched off', async() => {
  const { player, nodes, resolveWorklet } = createPlayer()
  player.setPitchShifter(1.2)
  player.setAudioFeaturePolicy({ soundEffects: 'off', audioVisualization: 'resident' })
  resolveWorklet()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(nodes.filter(node => node.type == 'worklet').length, 0)
  assert.equal(player.getAudioFeatureState().effectsRestartRequired, true)
})

test('resident original mode retains prepared effects without a panning timer or processing input', () => {
  const { player, nodes, timers } = createPlayer()
  player.setAudioFeaturePolicy({ soundEffects: 'resident', audioVisualization: 'off' })
  player.startPanner()
  player.setSoundEffectMode('original')
  assert.equal(timers.size, 0)
  assert.equal(player.getAudioFeatureState().effectsLoaded, true)
  assert.equal(nodes.find(node => node.type == 'source').outputs.size, 1)
})

test('switching a prepared resident graph to effects restores the saved EQ curve', () => {
  const { player, nodes } = createPlayer()
  player.setSoundEffectMode('original')
  player.setAudioFeaturePolicy({ soundEffects: 'resident', audioVisualization: 'off' })
  player.prepareAudioFeature('soundEffects')
  player.setEqualizer({ bands: tenBands([0, 0, 0, 0, 0, -6, 0, 0, 0, 0]), preamp: 1 })
  player.setSoundEffectMode('effects')
  assert.equal(nodes.find(node => node.type == 'peaking' && node.frequency.value == 1000).gain.value, -6)
})

const pathsFrom = (start, isEnd) => {
  const paths = []
  const walk = (node, trail) => {
    if (isEnd(node)) return paths.push(trail)
    for (const next of node.outputs ?? []) walk(next, [...trail, next])
  }
  walk(start, [start])
  return paths
}

test('convolution does not route through a compressor', () => {
  const { player, nodes, contexts } = createPlayer()
  player.setConvolver({}, 1.8, 0.9)
  const source = nodes.find(node => node.type == 'source')
  const panner = nodes.find(node => node.type == 'panner')
  const toPanner = pathsFrom(source, node => node == panner)
  assert.ok(toPanner.length > 0)
  for (const trail of toPanner) assert.equal(trail.some(node => node.type == 'compressor'), false)
  const pannerOutput = [...panner.outputs][0]
  const toDestination = pathsFrom(pannerOutput, node => node == contexts[0].destination)
  assert.equal(toDestination.length, 1)
  assert.equal(toDestination[0].filter(node => node.type == 'compressor').length, 1)
})

test('later gain edits set the dry and wet gains as given', () => {
  const { player, nodes } = createPlayer()
  player.setConvolver({}, 1, 1)
  player.setConvolverMainGain(0.6)
  player.setConvolverSendGain(2.3)
  const { dry, slots } = spaceOf(nodes)
  assert.equal(dry.gain.value, 0.6)
  assert.equal(slots[0].wet.gain.value, 2.3)
})

const playingReverb = () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setAudioFeaturePolicy({ soundEffects: 'onDemand', audioVisualization: 'off' })
  const first = { duration: 0.5 }
  harness.player.setConvolver(first, 0.8, 2)
  harness.contexts[0].currentTime = 1
  return { ...harness, first, context: harness.contexts[0] }
}
const rounded = param => param.events.map(([kind, value, time]) => [kind, value, Math.round(time * 1e6) / 1e6])

test('reverb gain edits during playback glide instead of stepping', () => {
  const { player, nodes } = playingReverb()
  const { dry, slots: [slot] } = spaceOf(nodes)
  player.setConvolverMainGain(0.5)
  player.setConvolverSendGain(1.2)
  assert.deepEqual(eventsAfterHold(dry.gain), [['target', 0.5, 1]])
  assert.deepEqual(eventsAfterHold(slot.wet.gain), [['target', 1.2, 1]])
})

test('a new impulse during playback fades in while the old one rings out until its tail ends', () => {
  const { player, nodes, first, context, runTimeouts, pendingTimeouts } = playingReverb()
  const old = spaceOf(nodes).slots[0]
  const next = { duration: 1 }
  player.setConvolver(next, 1, 1.5)
  const { dry, slots } = spaceOf(nodes)
  assert.equal(slots.length, 2)
  assert.equal(slots[0].convolver, old.convolver)
  assert.equal(old.convolver.buffer, first)
  // The old impulse is no longer fed; its tail keeps its level.
  assert.deepEqual(eventsAfterHold(old.input.gain), [['set', 1, 1], ['ramp', 0, 1.02]])
  assert.equal(old.wet.gain.value, 2)
  // The new one is fed gradually, at its own wet gain.
  assert.equal(slots[1].convolver.buffer, next)
  assert.deepEqual(rounded(slots[1].input.gain), [['set', 0, 1], ['ramp', 1, 1.02]])
  assert.equal(slots[1].wet.gain.value, 1.5)
  assert.deepEqual(eventsAfterHold(dry.gain), [['target', 1, 1]])
  // Disconnected once its input has been silent for the impulse's length.
  context.currentTime = 1.5
  runTimeouts()
  assert.equal(spaceOf(nodes).slots.length, 2)
  context.currentTime = 1.6
  runTimeouts()
  assert.equal(spaceOf(nodes).slots.length, 1)
  assert.equal(old.convolver.buffer, null)
  assert.equal(old.wet.outputs.size, 0)
  assert.equal(pendingTimeouts(), 0)
})

test('turning the reverb off during playback lets the tail ring out and brings the dry gain to unity', () => {
  const { player, nodes, context, runTimeouts } = playingReverb()
  const old = spaceOf(nodes).slots[0]
  player.setConvolver(null, 0, 0)
  const { dry, slots } = spaceOf(nodes)
  assert.equal(slots.length, 1)
  assert.equal(slots[0].convolver.buffer.duration, 0.5)
  assert.deepEqual(eventsAfterHold(old.input.gain), [['set', 1, 1], ['ramp', 0, 1.02]])
  assert.deepEqual(eventsAfterHold(dry.gain), [['target', 1, 1]])
  context.currentTime = 1.6
  runTimeouts()
  assert.equal(spaceOf(nodes).slots.length, 0)
  assert.equal(old.convolver.buffer, null)
})

test('rapid impulse changes keep at most two tails and fade the oldest out', () => {
  const { player, nodes, context, runTimeouts } = playingReverb()
  const oldest = spaceOf(nodes).slots[0]
  player.setConvolver({ duration: 2 }, 1, 1)
  player.setConvolver({ duration: 2 }, 1, 1)
  assert.equal(spaceOf(nodes).slots.length, 3)
  player.setConvolver({ duration: 2 }, 1, 1)
  assert.deepEqual(eventsAfterHold(oldest.wet.gain), [['set', 2, 1], ['ramp', 0, 1.02]])
  context.currentTime = 1.1
  runTimeouts()
  assert.equal(spaceOf(nodes).slots.length, 3)
  assert.equal(oldest.convolver.buffer, null)
})

const startedPanning = () => {
  const harness = createPlayer()
  harness.player.setAudioFeaturePolicy({ soundEffects: 'onDemand', audioVisualization: 'off' })
  harness.player.setSoundEffectMode('effects')
  harness.player.startPanner()
  const panner = harness.nodes.find(node => node.type == 'panner')
  const oscillators = harness.nodes.filter(node => node.type == 'oscillator')
  const constant = harness.nodes.find(node => node.type == 'constant')
  return { ...harness, panner, oscillators, constant }
}

test('panning uses HRTF and no main-thread timer', () => {
  const { panner, oscillators, constant, timers, nodes } = startedPanning()
  assert.equal(panner.panningModel, 'HRTF')
  assert.equal(timers.size, 0)
  assert.equal(oscillators.length, 2)
  assert.ok(oscillators.every(osc => osc.started))
  assert.ok(constant.started)
  const targets = [panner.positionX, panner.positionZ]
  for (const [index, osc] of oscillators.entries()) {
    const radius = [...osc.outputs][0]
    assert.equal(radius.type, 'gain')
    assert.ok(radius.outputs.has(targets[index]))
    assert.ok(constant.outputs.has(osc.frequency))
  }
  assert.equal(nodes.filter(node => node.type == 'constant').length, 1)
})

test('starting panning twice keeps the existing drivers', () => {
  const { player, nodes } = startedPanning()
  player.startPanner()
  assert.equal(nodes.filter(node => node.type == 'oscillator').length, 2)
})

test('period and radius changes update the shared drivers', () => {
  const { player, oscillators, constant } = startedPanning()
  player.setPannerPeriod(18)
  assert.equal(constant.offset.target, 1 / 18)
  player.setPannerSoundR(0.5)
  for (const osc of oscillators) assert.equal([...osc.outputs][0].gain.target, 0.5)
})

test('stopping panning during playback recentres first and changes the model only once bypassed', () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setAudioFeaturePolicy({ soundEffects: 'onDemand', audioVisualization: 'off' })
  harness.player.startPanner()
  const { panner, pannerOutput, bypass } = spaceOf(harness.nodes)
  const oscillators = harness.nodes.filter(node => node.type == 'oscillator')
  const radii = oscillators.map(osc => [...osc.outputs][0])
  assert.equal(pannerOutput.gain.value, 1)
  assert.equal(bypass.gain.value, 0)
  const context = harness.contexts[0]
  context.currentTime = 1
  harness.player.stopPanner()
  for (const radius of radii) assert.deepEqual(eventsAfterHold(radius.gain), [['set', 0.5, 1], ['ramp', 0, 1.1]])
  assert.deepEqual(eventsAfterHold(pannerOutput.gain), [['set', 1, 1], ['ramp', 0, 1.12]])
  assert.deepEqual(eventsAfterHold(bypass.gain), [['set', 0, 1], ['ramp', 1, 1.12]])
  assert.equal(panner.panningModel, 'HRTF')
  assert.ok(oscillators.every(osc => !osc.stopped))
  // A second stop while stopping changes nothing.
  harness.player.stopPanner()
  context.currentTime = 1.05
  harness.runTimeouts()
  assert.equal(panner.panningModel, 'HRTF')
  context.currentTime = 1.12
  harness.runTimeouts()
  assert.equal(panner.panningModel, 'equalpower')
  assert.ok(oscillators.every(osc => osc.stopped && osc.outputs.size == 0))
  assert.equal(harness.pendingTimeouts(), 0)
})

test('starting panning during playback crossfades from the bypass once HRTF output has started', () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setAudioFeaturePolicy({ soundEffects: 'onDemand', audioVisualization: 'off' })
  harness.player.setConvolver({ duration: 0.5 }, 1, 0.5)
  const context = harness.contexts[0]
  context.currentTime = 1
  harness.player.setPannerSoundR(0.5)
  harness.player.startPanner()
  const { panner, pannerOutput, bypass } = spaceOf(harness.nodes)
  assert.equal(panner.panningModel, 'HRTF')
  assert.deepEqual(eventsAfterHold(pannerOutput.gain), [['set', 0, 1], ['set', 0, 1.05], ['ramp', 1, 1.07]])
  assert.deepEqual(eventsAfterHold(bypass.gain), [['set', 1, 1], ['set', 1, 1.05], ['ramp', 0, 1.07]])
  // The source starts at the centre and moves out after the crossfade.
  for (const osc of harness.nodes.filter(node => node.type == 'oscillator')) {
    const radius = [...osc.outputs][0]
    assert.equal(radius.gain.value, 0)
    assert.deepEqual(rounded(radius.gain), [['target', 0.5, 1.07]])
  }
})

test('turning panning back on while it stops glides back out without new drivers', () => {
  const harness = createPlayer({ manualTimeouts: true })
  harness.player.setAudioFeaturePolicy({ soundEffects: 'onDemand', audioVisualization: 'off' })
  harness.player.startPanner()
  const context = harness.contexts[0]
  context.currentTime = 1
  harness.player.stopPanner()
  context.currentTime = 1.05
  harness.player.startPanner()
  const { panner, pannerOutput, bypass } = spaceOf(harness.nodes)
  assert.equal(harness.nodes.filter(node => node.type == 'oscillator').length, 2)
  assert.equal(harness.pendingTimeouts(), 0)
  assert.equal(panner.panningModel, 'HRTF')
  assert.deepEqual(eventsAfterHold(pannerOutput.gain).at(-1), ['ramp', 1, 1.07])
  assert.deepEqual(eventsAfterHold(bypass.gain).at(-1), ['ramp', 0, 1.07])
  for (const osc of harness.nodes.filter(node => node.type == 'oscillator')) {
    assert.deepEqual(eventsAfterHold([...osc.outputs][0].gain), [['target', 0.5, 1.05]])
  }
})

test('stopping panning stops the drivers and recenters', () => {
  const { player, panner, oscillators, constant } = startedPanning()
  player.stopPanner()
  for (const node of [...oscillators, constant]) {
    assert.equal(node.stopped, true)
    assert.equal(node.outputs.size, 0)
  }
  for (const axis of ['positionX', 'positionY', 'positionZ']) assert.equal(panner[axis].value, 0)
  assert.equal(panner.panningModel, 'equalpower')
})

test('panning can restart after stopping with fresh drivers', () => {
  const { player, nodes } = startedPanning()
  player.stopPanner()
  player.startPanner()
  assert.equal(nodes.filter(node => node.type == 'oscillator' && !node.stopped).length, 2)
})

test('the output limiter uses the fixed ceiling settings', () => {
  const { player, nodes } = createPlayer()
  player.setAudioFeaturePolicy({ soundEffects: 'onDemand', audioVisualization: 'off' })
  player.setSoundEffectMode('effects')
  player.setAudioFeaturePolicy({ soundEffects: 'resident', audioVisualization: 'off' })
  player.prepareAudioFeature('soundEffects')
  const limiters = nodes.filter(node => node.type == 'compressor')
  assert.equal(limiters.length, 1)
  const [limiter] = limiters
  // Literal values: a weakened production constant must fail here.
  assert.equal(limiter.threshold.value, -1)
  assert.equal(limiter.knee.value, 0)
  assert.equal(limiter.ratio.value, 20)
  assert.equal(limiter.attack.value, 0.003)
  assert.equal(limiter.release.value, 0.1)
})

test('advanced EQ replaces the ordinary EQ input, shares one context and releases the processor', async() => {
  const { player, nodes, contexts, resolveWorklet, workletLoads } = createPlayer()
  player.setSoundEffectMode('effects')
  assert.equal(workletLoads(), 0)
  const loading = player.enableAdvancedEq(() => {})
  const source = nodes.find(node => node.kind == 'source')
  const original = [...source.outputs]
  resolveWorklet()
  const node = await loading
  assert.equal(node.kind, 'worklet')
  assert.equal(contexts.length, 1)
  assert.ok(source.outputs.has(node))
  assert.equal(source.outputs.size, original.length)
  player.disableAdvancedEq()
  assert.deepEqual([...source.outputs], original)
  assert.equal(node.outputs.size, 0)
  assert.equal(node.messages.at(-1), null)
  assert.equal(node.closed, true)
  const next = await player.enableAdvancedEq(() => {})
  assert.equal(workletLoads(), 1)
  player.setSoundEffectMode('original')
  assert.equal(next.closed, true)
  assert.ok(!source.outputs.has(next))
})

test('disabling effects while the advanced processor loads leaves no orphaned worklet', async() => {
  const { player, nodes, resolveWorklet } = createPlayer()
  player.setSoundEffectMode('effects')
  const pending = player.enableAdvancedEq(() => {})
  player.disableAdvancedEq()
  resolveWorklet()
  assert.equal(await pending, null)
  assert.ok(!nodes.some(node => node.kind == 'worklet'))
})
