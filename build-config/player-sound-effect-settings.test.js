const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const freqs = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

const policy = loadTsModule(path.join(__dirname, '../src/common/performance/featurePolicy.ts'))
const soundEffectDir = path.join(__dirname, '../src/common/soundEffect')
const soundEffectTypes = loadTsModule(path.join(soundEffectDir, 'types.ts'))
const eqMath = loadTsModule(path.join(soundEffectDir, 'eqMath.ts'), { './types': soundEffectTypes })
const reverbs = loadTsModule(path.join(soundEffectDir, 'reverbs.ts'))
const mix = loadTsModule(path.join(soundEffectDir, 'mix.ts'))

const tenBands = gains => freqs.map((freq, i) => ({ type: 'peaking', freq, gain: gains[i], q: 1.4 }))
const sceneParams = ({ eq = tenBands(freqs.map(() => 0)), space = {} } = {}) => ({
  eq,
  space: {
    reverb: '',
    mix: 50,
    ...space,
    panner: { enable: false, speed: 25, radius: 5, ...space.panner },
  },
})
const clone = value => JSON.parse(JSON.stringify(value))
const flush = () => new Promise(resolve => setImmediate(resolve))
const of = (calls, kind) => calls.filter(call => kind in call)

const createSettingsHarness = (t, {
  setting = {}, params = sceneParams(), correction = null, correctionEnabled = false, sampleRate = null, loadBuffer,
} = {}) => {
  const appSetting = vue.reactive({
    'player.soundEffect.mode': 'original',
    'player.soundEffect.pitchShifter.playbackRate': 1,
    ...setting,
  })
  const state = vue.reactive({ loaded: true, scenes: [], params, correction, correctionEnabled, preamp: 1 })
  const counters = { inits: 0, commits: 0, loads: 0 }
  const settingUpdates = []
  const calls = []
  const featureListeners = new Set()
  const player = { sampleRate }
  const windowListeners = new Map()
  const previousWindow = globalThis.window
  globalThis.window = {
    addEventListener(type, listener) { windowListeners.set(type, listener) },
    removeEventListener(type, listener) { if (windowListeners.get(type) == listener) windowListeners.delete(type) },
  }
  const load = loadBuffer ?? (async name => ({ name }))
  // The real draft store, so pitch drafts reach the player the way they do in the app
  const draft = loadTsModule(path.join(__dirname, '../src/renderer/store/soundEffectDraft.ts'), {
    '@common/utils/vueTools': vue,
    '@renderer/store/setting': { appSetting, updateSetting: patch => { settingUpdates.push(patch) } },
  })
  const useSoundEffect = loadTsModule(path.join(__dirname, '../src/renderer/core/useApp/usePlayer/useSoundEffect.ts'), {
    '@common/utils/vueTools': vue,
    '@renderer/store/setting': { appSetting },
    '@renderer/store/soundEffectDraft': draft,
    '@renderer/core/soundEffect/state': {
      soundEffectState: state,
      initSoundEffectState: async() => { counters.inits++ },
      commitParams: () => { counters.commits++ },
      setAppliedPreamp: preamp => { state.preamp = preamp },
    },
    '@renderer/utils/soundEffect': loadTsModule(path.join(__dirname, '../src/renderer/utils/soundEffect.ts')),
    '@common/performance/featurePolicy': policy,
    '@common/soundEffect/eqMath': eqMath,
    '@common/soundEffect/reverbs': reverbs,
    '@common/soundEffect/mix': mix,
    '@common/soundEffect/types': soundEffectTypes,
    '@renderer/core/features/runtime': { reportFeatureState() {}, registerFeaturePreparation: () => () => {} },
    './convolutionBufferCache': {
      createConvolutionBufferCache: () => ({ clear() {}, get(name) { counters.loads++; return load(name) } }),
    },
    '@renderer/plugins/player': {
      setAudioFeaturePolicy() {},
      prepareAudioFeature() {},
      subscribeAudioFeatureState: listener => {
        featureListeners.add(listener)
        return () => featureListeners.delete(listener)
      },
      getAudioFeatureState: () => ({}),
      getEffectsSampleRate: () => player.sampleRate,
      setSoundEffectMode: mode => calls.push({ mode }),
      setEqualizer: ({ bands, preamp }) => calls.push({ eq: { bands: clone(bands), preamp } }),
      setConvolver: (buffer, dry, wet) => calls.push({ convolver: { buffer, dry, wet } }),
      setConvolverMainGain: dry => calls.push({ dry }),
      setConvolverSendGain: wet => calls.push({ wet }),
      startPanner: () => calls.push({ panner: true }),
      stopPanner: () => calls.push({ panner: false }),
      setPannerPeriod: seconds => calls.push({ period: seconds }),
      setPannerSoundR: radius => calls.push({ radius }),
      setPitchShifter: rate => calls.push({ pitch: rate }),
    },
  }).default
  const scope = vue.effectScope()
  t.after(() => {
    scope.stop()
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  })
  scope.run(useSoundEffect)
  const notifyFeatureState = () => { for (const listener of [...featureListeners]) listener() }
  return { appSetting, state, calls, counters, player, notifyFeatureState, windowListeners, scope, draft, settingUpdates }
}

const effects = { 'performance.features.soundEffects': 'onDemand', 'player.soundEffect.mode': 'effects' }

test('restored original mode reaches the player before the saved EQ is applied', t => {
  const gains = [0, 0, 0, 0, 0, 6, 0, 0, 0, 0]
  const { calls } = createSettingsHarness(t, { params: sceneParams({ eq: tenBands(gains) }) })
  const order = calls.filter(call => 'mode' in call || 'eq' in call)
    .map(call => call.mode ?? call.eq.bands.map(band => band.gain))
  assert.deepEqual(order, ['original', gains])
})

test('migrated state reaches the player as the same 10 bands and gains', t => {
  const bands = tenBands([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  const { calls } = createSettingsHarness(t, { params: sceneParams({ eq: clone(bands) }) })
  const [{ eq }] = of(calls, 'eq')
  assert.deepEqual(eq.bands, bands)
  assert.equal(eq.preamp, eqMath.autoPreamp(bands, 48000))
})

test('correction bands come first and only when enabled', async t => {
  const correctionBands = [
    { type: 'lowshelf', freq: 105, gain: 30, q: 0.7 },
    { type: 'peaking', freq: 3000, gain: -4, q: 2 },
  ]
  const sceneBand = { type: 'peaking', freq: 1000, gain: 3, q: 1.4 }
  const { state, calls } = createSettingsHarness(t, {
    params: sceneParams({ eq: [sceneBand] }),
    correction: { id: 'c', name: 'c', source: 'import', bands: correctionBands },
    correctionEnabled: true,
  })
  assert.deepEqual(of(calls, 'eq').at(-1).eq.bands, [
    { ...correctionBands[0], gain: 24 },
    correctionBands[1],
    sceneBand,
  ])
  state.correctionEnabled = false
  await vue.nextTick()
  assert.deepEqual(of(calls, 'eq').at(-1).eq.bands, [sceneBand])
  assert.equal(of(calls, 'eq').length, 2)
})

test('a full correction and a full scene reach the player intact and in order', t => {
  const correctionBands = Array.from({ length: 16 }, (_, i) => ({ type: 'peaking', freq: 25 + 50 * i, gain: -2, q: 2 }))
  const sceneBands = Array.from({ length: 16 }, (_, i) => ({ type: 'peaking', freq: 1000 + 1000 * i, gain: 3, q: 1.4 }))
  const { calls } = createSettingsHarness(t, {
    params: sceneParams({ eq: clone(sceneBands) }),
    correction: { id: 'c', name: 'c', source: 'autoeq', bands: clone(correctionBands) },
    correctionEnabled: true,
  })
  const { eq } = of(calls, 'eq').at(-1)
  const expected = [...correctionBands, ...sceneBands]
  assert.deepEqual(eq.bands, expected)
  assert.equal(eq.preamp, eqMath.autoPreamp(expected, 48000))
})

test('database corrections reach the player as measured', async t => {
  const typeNames = ['peaking', 'lowshelf', 'highshelf']
  const { entries } = require('../src/renderer/assets/autoeq/headphones.json')
  const db = loadTsModule(path.join(__dirname, '../src/renderer/core/soundEffect/autoEqDatabase.ts'), {
    '@common/soundEffect/eqMath': eqMath,
  })
  await db.loadAutoEqDatabase(async() => ({ default: { commit: 'test', entries } }))
  const schema = loadTsModule(path.join(soundEffectDir, 'stateSchema.ts'), {
    './types': soundEffectTypes, './eqMath': eqMath, './reverbs': reverbs,
  })
  const picks = [
    entries.find(entry => entry[0] == 'Sennheiser HD 650'),
    entries.find(entry => entry[2].some(band => band[0] == 0 && band[3] < 0.3)),
    entries.find(entry => entry[2].some(band => Math.abs(band[2]) > 15)),
  ]
  for (const entry of picks) {
    await t.test(entry[0], st => {
      // Picked from the database, saved, and read back as the stored state.
      const picked = db.getHeadphoneCorrection('autoeq:' + entry[0])
      const stored = schema.parseSoundEffectState(clone({
        schemaVersion: 1,
        scenes: [],
        corrections: [picked],
        devices: {},
        lastUsed: { label: '', sceneId: 'builtin:original', edits: {}, correctionId: picked.id, correctionEnabled: true },
      }))
      const { calls } = createSettingsHarness(st, { params: sceneParams({ eq: [] }), correction: stored.corrections[0], correctionEnabled: true })
      const expected = entry[2].map(([type, freq, gain, q]) => ({ type: typeNames[type], freq, gain, q }))
      assert.deepEqual(of(calls, 'eq').at(-1).eq.bands, expected)
    })
  }
})

test('reverb mix maps to dry and wet', async t => {
  const { state, calls, counters } = createSettingsHarness(t, {
    setting: effects,
    params: sceneParams({ space: { reverb: 'bright-hall.wav', mix: 50 } }),
  })
  await flush()
  assert.deepEqual(of(calls, 'convolver').at(-1).convolver, { buffer: { name: 'bright-hall.wav' }, dry: 0.8, wet: 2.4 })
  state.params.space.mix = 100
  await vue.nextTick()
  assert.deepEqual(calls.slice(-2), [{ dry: 0.8 }, { wet: 4.8 }])
  assert.equal(counters.loads, 1)
  state.params.space.reverb = ''
  await flush()
  assert.deepEqual(of(calls, 'convolver').at(-1).convolver, { buffer: null, dry: 0, wet: 0 })
})

test('a scene with another impulse gets its gains with the new impulse, not on the old one', async t => {
  const { state, calls } = createSettingsHarness(t, {
    setting: effects,
    params: sceneParams({ space: { reverb: 'bright-hall.wav', mix: 50 } }),
  })
  await flush()
  const before = calls.length
  state.params = sceneParams({ space: { reverb: 's2_r4_bd.wav', mix: 100 } })
  await flush()
  assert.deepEqual(calls.slice(before).filter(call => 'dry' in call || 'wet' in call || 'convolver' in call), [
    { convolver: { buffer: { name: 's2_r4_bd.wav' }, dry: 1, wet: 1 } },
  ])
})

test('panner follows the scene space', async t => {
  const { appSetting, state, calls } = createSettingsHarness(t, {
    setting: effects,
    params: sceneParams({ space: { panner: { enable: true, speed: 10, radius: 20 } } }),
  })
  assert.deepEqual(of(calls, 'panner'), [{ panner: true }])
  assert.deepEqual(of(calls, 'period'), [{ period: 0.72 * 41 }])
  assert.deepEqual(of(calls, 'radius'), [{ radius: 2 }])
  state.params.space.panner.speed = 50
  state.params.space.panner.radius = 30
  await vue.nextTick()
  assert.deepEqual(of(calls, 'period').at(-1), { period: 0.72 })
  assert.deepEqual(of(calls, 'radius').at(-1), { radius: 3 })
  state.params.space.panner.enable = false
  await vue.nextTick()
  assert.deepEqual(of(calls, 'panner').at(-1), { panner: false })
  state.params.space.panner.enable = true
  await vue.nextTick()
  assert.deepEqual(of(calls, 'panner').at(-1), { panner: true })
  appSetting['player.soundEffect.mode'] = 'original'
  await vue.nextTick()
  assert.deepEqual(of(calls, 'panner').at(-1), { panner: false })
})

test('legacy effect settings no longer drive the player', async t => {
  const { calls } = createSettingsHarness(t, {
    setting: {
      ...effects,
      'player.soundEffect.biquadFilter.hz1000': 6,
      'player.soundEffect.convolution.fileName': 'bright-hall.wav',
      'player.soundEffect.panner.enable': true,
    },
  })
  await flush()
  assert.ok(of(calls, 'eq').every(({ eq }) => eq.bands.every(band => band.gain == 0)))
  assert.ok(of(calls, 'convolver').every(({ convolver }) => convolver.buffer == null))
  assert.deepEqual(of(calls, 'panner'), [{ panner: false }])
})

test('turning the feature off preserves the scene and applies original output', async t => {
  const { appSetting, state, calls } = createSettingsHarness(t, {
    setting: effects,
    params: sceneParams({ eq: tenBands([0, 0, 0, 0, 0, 6, 0, 0, 0, 0]) }),
  })
  appSetting['performance.features.soundEffects'] = 'off'
  await vue.nextTick()
  assert.equal(appSetting['player.soundEffect.mode'], 'effects')
  assert.equal(state.params.eq[5].gain, 6)
  assert.equal(of(calls, 'mode').at(-1).mode, 'original')
  appSetting['performance.features.soundEffects'] = 'onDemand'
  await vue.nextTick()
  assert.equal(of(calls, 'mode').at(-1).mode, 'effects')
})

test('switching to another scene applies its curve once', async t => {
  const { state, calls } = createSettingsHarness(t)
  state.params = sceneParams({ eq: tenBands([0, 0, 0, 0, 12, 12, 12, 0, 0, 0]) })
  await vue.nextTick()
  assert.deepEqual(of(calls, 'eq').slice(1).map(({ eq }) => eq.bands.map(band => band.gain)), [
    [0, 0, 0, 0, 12, 12, 12, 0, 0, 0],
  ])
})

test('mode changes do not reapply the EQ curve', async t => {
  const { appSetting, calls } = createSettingsHarness(t)
  const before = of(calls, 'eq').length
  appSetting['player.soundEffect.mode'] = 'effects'
  await vue.nextTick()
  appSetting['player.soundEffect.mode'] = 'original'
  await vue.nextTick()
  assert.equal(of(calls, 'eq').length, before)
  assert.deepEqual(of(calls, 'mode').slice(-2), [{ mode: 'effects' }, { mode: 'original' }])
})

test('a drag re-applies only what changed', async t => {
  const correction = { id: 'c', name: 'c', source: 'import', bands: [{ type: 'peaking', freq: 3000, gain: -4, q: 2 }] }
  const { state, calls } = createSettingsHarness(t, {
    setting: effects,
    params: sceneParams({ space: { reverb: 'bright-hall.wav', panner: { enable: true } } }),
    correction: clone(correction),
    correctionEnabled: true,
  })
  await flush()
  const before = calls.length
  // state.ts re-clones the scene list and the correction on every edit
  state.scenes = [{ id: 'x' }]
  state.correction = clone(correction)
  await flush()
  assert.equal(calls.length, before)
  state.params.eq[5].gain = 9
  state.scenes = [{ id: 'y' }]
  state.correction = clone(correction)
  await flush()
  assert.deepEqual(calls.slice(before).map(call => Object.keys(call)[0]), ['eq'])
  assert.equal(of(calls, 'eq').at(-1).eq.bands[1 + 5].gain, 9)
})

test('the preamp is recomputed once the audio context reports its sample rate', async t => {
  const bands = [{ type: 'highshelf', freq: 16000, gain: 12, q: 1 }]
  assert.notEqual(eqMath.autoPreamp(bands, 44100), eqMath.autoPreamp(bands, 48000))
  const { calls, player, notifyFeatureState } = createSettingsHarness(t, { params: sceneParams({ eq: bands }) })
  assert.equal(of(calls, 'eq').at(-1).eq.preamp, eqMath.autoPreamp(bands, 48000))
  notifyFeatureState()
  await flush()
  assert.equal(of(calls, 'eq').length, 1)
  player.sampleRate = 44100
  notifyFeatureState()
  await flush()
  assert.deepEqual(of(calls, 'eq').at(-1).eq, { bands, preamp: eqMath.autoPreamp(bands, 44100) })
  notifyFeatureState()
  await flush()
  assert.equal(of(calls, 'eq').length, 2)
})

test('the scene state is loaded on start and a pending edit is saved before the window unloads', t => {
  const { counters, windowListeners, scope } = createSettingsHarness(t)
  assert.equal(counters.inits, 1)
  windowListeners.get('beforeunload')()
  assert.equal(counters.commits, 1)
  scope.stop()
  assert.equal(windowListeners.has('beforeunload'), false)
})

test('an impulse arriving after disable cannot restore convolution and enabling reloads the scene impulse', async t => {
  const pending = []
  const { appSetting, state, calls } = createSettingsHarness(t, {
    setting: effects,
    params: sceneParams({ space: { reverb: 'bright-hall.wav' } }),
    loadBuffer: name => new Promise(resolve => pending.push({ name, resolve })),
  })
  appSetting['performance.features.soundEffects'] = 'off'
  await vue.nextTick()
  pending[0].resolve({ old: true })
  await flush()
  assert.equal(calls.some(call => call.convolver?.buffer), false)
  assert.equal(state.params.space.reverb, 'bright-hall.wav')
  appSetting['performance.features.soundEffects'] = 'onDemand'
  await vue.nextTick()
  assert.equal(pending.length, 2)
  const buffer = { current: true }
  pending[1].resolve(buffer)
  await flush()
  assert.equal(of(calls, 'convolver').at(-1).convolver.buffer, buffer)
})

const loadMigrateSetting = () => loadTsModule(path.join(__dirname, '../src/common/utils/migrateSetting.ts'), {
  './index': { compareVer: (a, b) => a.localeCompare(b, undefined, { numeric: true }) },
}).default
const loadDefaultSetting = () => loadTsModule(path.join(__dirname, '../src/common/defaultSetting.ts'), {
  './performance/featurePolicy': policy,
  'node:path': require('node:path'),
  'node:os': require('node:os'),
  './constants': { RECOMMEND_HOME_SECTION_IDS: [] },
  './projectIdentity': { PROJECT_IDENTITY: {} },
  './utils/playBarLayout': { PLAY_BAR_HEIGHT_DEFAULT: 74 },
  './utils/backgroundTransparency': { BACKGROUND_TRANSPARENCY_DEFAULT: 40 },
}).default

test('saved panning speed from before the reversed scale is mirrored once', () => {
  const migrate = loadMigrateSetting()
  const migrated = migrate({ version: '2.2.0', 'player.soundEffect.panner.speed': 10 })
  assert.equal(migrated['player.soundEffect.panner.speed'], 41)
  assert.equal(migrated.version, '2.3.0')
  // Running the migration again on its own result leaves it alone.
  assert.equal(migrate(migrated)['player.soundEffect.panner.speed'], 41)
})

test('current settings and settings without a saved panning speed are not migrated', () => {
  const migrate = loadMigrateSetting()
  const defaults = loadDefaultSetting()
  assert.equal(defaults.version, '2.3.0')
  const current = migrate({ version: defaults.version, 'player.soundEffect.panner.speed': 10 })
  assert.equal(current['player.soundEffect.panner.speed'], 10)
  assert.equal('player.soundEffect.panner.speed' in migrate({ version: '2.2.0' }), false)
})

test('the panel readout gets the same preamp the player applies', async t => {
  const params = sceneParams()
  params.eq = [{ type: 'peaking', freq: 1000, gain: 6, q: 1.4 }]
  const { state, calls } = createSettingsHarness(t, { setting: { 'player.soundEffect.mode': 'effects' }, params })
  await flush()
  const applied = calls.filter(call => call.eq).at(-1).eq.preamp
  assert.ok(applied < 1)
  assert.equal(state.preamp, applied)
  state.params.eq[0].gain = 3
  await flush()
  assert.equal(state.preamp, calls.filter(call => call.eq).at(-1).eq.preamp)
})

test('a pitch drag draft reaches the player without saving', async t => {
  const { calls, draft, settingUpdates } = createSettingsHarness(t, { setting: { 'player.soundEffect.mode': 'effects' } })
  await flush()
  draft.setEffectDraft({ 'player.soundEffect.pitchShifter.playbackRate': 2 ** (3 / 12) })
  await flush()
  assert.equal(calls.filter(call => 'pitch' in call).at(-1).pitch, 2 ** (3 / 12))
  assert.deepEqual(settingUpdates, [])
})
