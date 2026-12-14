const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const dir = path.join(__dirname, '../../src/common/soundEffect')
const types = loadTsModule(path.join(dir, 'types.ts'))
const reverbs = loadTsModule(path.join(dir, 'reverbs.ts'))
const mix = loadTsModule(path.join(dir, 'mix.ts'), { './reverbs': reverbs })
const scenes = loadTsModule(path.join(dir, 'builtinScenes.ts'), { './types': types, './reverbs': reverbs })
const eqMath = loadTsModule(path.join(dir, 'eqMath.ts'), { './types': types })
const migration = loadTsModule(path.join(dir, 'legacyMigration.ts'), {
  './types': types, './builtinScenes': scenes, './reverbs': reverbs, './mix': mix,
})
const schema = loadTsModule(path.join(dir, 'stateSchema.ts'), { './types': types, './eqMath': eqMath, './reverbs': reverbs })

const FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
const setting = (gains, extra = {}) => {
  const s = {
    'player.soundEffect.convolution.fileName': '',
    'player.soundEffect.convolution.mainGain': 10,
    'player.soundEffect.convolution.sendGain': 0,
    'player.soundEffect.panner.enable': false,
    'player.soundEffect.panner.soundR': 5,
    'player.soundEffect.panner.speed': 25,
    ...extra,
  }
  FREQS.forEach((f, i) => { s[`player.soundEffect.biquadFilter.hz${f}`] = gains[i] })
  return s
}
const run = (s, eqPresets = [], convolutionPresets = []) =>
  migration.migrateLegacySoundEffects({ setting: s, eqPresets, convolutionPresets })

test('legacy 10-band curve and reverb migrate to an equivalent scene', () => {
  const state = run(setting([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], {
    'player.soundEffect.convolution.fileName': 'bright-hall.wav',
    'player.soundEffect.convolution.mainGain': 8,
    'player.soundEffect.convolution.sendGain': 24,
    'player.soundEffect.panner.enable': true,
    'player.soundEffect.panner.soundR': 7,
    'player.soundEffect.panner.speed': 30,
  }))
  assert.equal(state.schemaVersion, 1)
  assert.deepEqual(state.devices, {})
  assert.equal(state.lastUsed.sceneId, 'builtin:original')
  const edit = state.lastUsed.edits['builtin:original']
  assert.equal(edit.eq.length, 10)
  edit.eq.forEach((b, i) => {
    assert.equal(b.type, 'peaking')
    assert.equal(b.q, 1.4)
    assert.equal(b.freq, FREQS[i])
    assert.equal(b.gain, i + 1)
  })
  assert.deepEqual(edit.space, { reverb: 'bright-hall.wav', mix: 50, panner: { enable: true, speed: 30, radius: 7 } })
})

test('an unmodified builtin curve maps to that builtin', () => {
  const state = run(setting([6, 5, -3, -2, 5, 4, -4, -3, 6, 4]))
  assert.equal(state.lastUsed.sceneId, 'builtin:pop')
  assert.deepEqual(state.lastUsed.edits, {})
})

test('a builtin curve with 3D on is kept as an edit of original', () => {
  const state = run(setting([6, 5, -3, -2, 5, 4, -4, -3, 6, 4], { 'player.soundEffect.panner.enable': true }))
  assert.equal(state.lastUsed.sceneId, 'builtin:original')
  assert.ok(state.lastUsed.edits['builtin:original'])
})

test('old user presets become user scenes', () => {
  const state = run(
    setting([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    [{ id: 'e1', name: 'My EQ', hz31: 1, hz62: 2, hz125: 3, hz250: 4, hz500: 5, hz1000: 6, hz2000: 7, hz4000: 8, hz8000: 9, hz16000: 10 }],
    [{ id: 'c1', name: 'My Verb', source: 'bright-hall.wav', mainGain: 8, sendGain: 24 }],
  )
  assert.equal(state.scenes.length, 2)
  const [eq, rv] = state.scenes
  assert.equal(eq.id, 'user:eq:e1')
  assert.equal(eq.name, 'My EQ')
  assert.equal(eq.builtIn, false)
  assert.deepEqual(eq.eq.map(b => b.gain), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  assert.equal(eq.space.reverb, '')
  assert.equal(eq.space.panner.enable, false)
  assert.equal(rv.id, 'user:rv:c1')
  assert.equal(rv.name, 'My Verb')
  assert.deepEqual(rv.eq, scenes.flatTenBands())
  assert.equal(rv.space.reverb, 'bright-hall.wav')
  assert.equal(rv.space.mix, 50)
  assert.equal(rv.space.panner.enable, false)
})

test('a corrupt state falls back to migration', () => {
  assert.equal(schema.parseSoundEffectState({ schemaVersion: 9 }), null)
  assert.equal(schema.parseSoundEffectState('x'), null)
  assert.equal(schema.parseSoundEffectState(null), null)
  const state = run(setting([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))
  assert.deepEqual(schema.parseSoundEffectState(JSON.parse(JSON.stringify(state))), state)
  const loud = JSON.parse(JSON.stringify(state))
  loud.lastUsed.edits['builtin:original'] = {
    eq: [{ type: 'peaking', freq: 1000, gain: 99, q: 1 }],
    space: { reverb: '', mix: 500, panner: { enable: false, speed: 25, radius: 5 } },
  }
  const parsed = schema.parseSoundEffectState(loud)
  assert.equal(parsed.lastUsed.edits['builtin:original'].eq[0].gain, 15)
  assert.equal(parsed.lastUsed.edits['builtin:original'].space.mix, 100)
})

test('stored corrections keep the wider correction range while scene bands are clamped', () => {
  const wide = { type: 'peaking', freq: 37, gain: 20, q: 0.18 }
  const stored = run(setting([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))
  stored.corrections = [{ id: 'c', name: 'c', source: 'autoeq', bands: [wide, { ...wide, gain: -30, q: 0.01 }] }]
  stored.scenes = [{ id: 's', name: 's', builtIn: false, eq: [wide], space: { reverb: '', mix: 50, panner: { enable: false, speed: 25, radius: 5 } } }]
  const parsed = schema.parseSoundEffectState(JSON.parse(JSON.stringify(stored)))
  assert.deepEqual(parsed.corrections[0].bands, [wide, { ...wide, gain: -24, q: 0.1 }])
  assert.deepEqual(parsed.scenes[0].eq, [{ ...wide, gain: 15, q: 0.3 }])
})

const goodScene = (id, gain = 1) => ({
  id,
  name: id,
  builtIn: false,
  eq: [{ type: 'peaking', freq: 1000, gain, q: 1 }],
  space: { reverb: '', mix: 50, panner: { enable: false, speed: 25, radius: 5 } },
})
const baseState = () => run(setting([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))

// Mirrors the main-process get handler's store writes.
const fakeGet = (store, migrate = () => baseState()) => {
  const { state, backup, persist } = schema.resolveSoundEffectState(store.state, migrate)
  if (backup !== undefined) store.stateBackup = backup
  if (persist) store.state = state
  return state
}

test('partial damage keeps the good elements', () => {
  const stored = baseState()
  stored.scenes = [goodScene('a'), { id: 'bad' }, goodScene('b')]
  stored.scenes[2].eq.push({ type: 'notch', freq: 500, gain: 1, q: 1 })
  stored.corrections = [{ id: 'c', name: 'c', source: 'nope', bands: [] }]
  stored.devices = { d1: baseState().lastUsed, d2: 'junk' }
  stored.extra = 1
  const parsed = schema.parseSoundEffectState(stored)
  assert.deepEqual(parsed.scenes.map(s => s.id), ['a', 'b'])
  assert.equal(parsed.scenes[1].eq.length, 1)
  assert.deepEqual(parsed.corrections, [])
  assert.deepEqual(Object.keys(parsed.devices), ['d1'])
  assert.equal(schema.parseSoundEffectState({ schemaVersion: 1, scenes: 'x', corrections: [], devices: {} }), null)
})

test('a damaged stored state is backed up and not rewritten', () => {
  const stored = baseState()
  stored.scenes = [goodScene('a'), { id: 'bad' }]
  const store = { state: stored }
  const state = fakeGet(store)
  assert.deepEqual(state.scenes.map(s => s.id), ['a'])
  assert.equal(store.stateBackup, stored)
  assert.equal(store.state, stored)
})

test('schemaVersion 2 is backed up, not destroyed', () => {
  const v2 = { schemaVersion: 2, future: true }
  const store = { state: v2 }
  const state = fakeGet(store)
  assert.equal(state.schemaVersion, 1)
  assert.equal(store.stateBackup, v2)
  assert.equal(store.state, v2)
})

// Mirrors the main-process save handler.
const fakeSave = (store, params) => {
  const state = schema.resolveSoundEffectSave(store.state, params)
  if (state) store.state = state
}

test('a newer stored state is never overwritten by a save', () => {
  const v2 = { schemaVersion: 2, future: true }
  const store = { state: v2 }
  fakeSave(store, fakeGet(store))
  assert.equal(store.state, v2)
  const current = { state: baseState() }
  const edited = { ...baseState(), scenes: [goodScene('a')] }
  fakeSave(current, edited)
  assert.deepEqual(current.state.scenes.map(scene => scene.id), ['a'])
  fakeSave(current, 'garbage')
  assert.deepEqual(current.state.scenes.map(scene => scene.id), ['a'])
})

test('a newer stored state does not replace a different backup', () => {
  const older = { schemaVersion: 1, scenes: [{ id: 'bad' }] }
  const store = { state: { schemaVersion: 2, future: true }, stateBackup: older }
  const { backup } = schema.resolveSoundEffectState(store.state, () => baseState(), store.stateBackup)
  assert.equal(backup, undefined)
  // Without a backup yet, the newer state is backed up as before.
  assert.deepEqual(schema.resolveSoundEffectState(store.state, () => baseState(), undefined).backup, store.state)
})

test('an impulse file that is not built in is dropped from scenes and edits', () => {
  const stored = baseState()
  stored.scenes = [goodScene('a'), goodScene('b')]
  stored.scenes[0].space.reverb = 'removed-impulse.wav'
  stored.scenes[1].space.reverb = 'bright-hall.wav'
  stored.lastUsed.edits['builtin:pop'] = { eq: [], space: { reverb: '../evil.wav', mix: 30, panner: { enable: false, speed: 25, radius: 5 } } }
  const parsed = schema.parseSoundEffectState(stored)
  assert.equal(parsed.scenes[0].space.reverb, '')
  assert.equal(parsed.scenes[1].space.reverb, 'bright-hall.wav')
  assert.equal(parsed.lastUsed.edits['builtin:pop'].space.reverb, '')
  assert.equal(parsed.lastUsed.edits['builtin:pop'].space.mix, 30)
})

test('scene and correction ids are unique and user scenes cannot take built-in ids', () => {
  const stored = baseState()
  stored.scenes = [goodScene('a', 1), goodScene('a', 2), goodScene('builtin:pop'), goodScene('b')]
  const correction = (id, gain) => ({ id, name: id, source: 'import', bands: [{ type: 'peaking', freq: 1000, gain, q: 1 }] })
  stored.corrections = [correction('c', 1), correction('c', 2)]
  const parsed = schema.parseSoundEffectState(stored)
  assert.deepEqual(parsed.scenes.map(scene => [scene.id, scene.eq[0].gain]), [['a', 1], ['b', 1]])
  assert.deepEqual(parsed.corrections.map(item => [item.id, item.bands[0].gain]), [['c', 1]])
})

test('a __proto__ key in the devices or edits maps is dropped', () => {
  const stored = baseState()
  const device = { ...baseState().lastUsed, label: 'evil' }
  const edit = { eq: [], space: { reverb: '', mix: 50, panner: { enable: false, speed: 25, radius: 5 } } }
  const json = JSON.stringify({ ...stored, devices: { d1: device }, lastUsed: { ...stored.lastUsed, edits: { 'builtin:pop': edit } } })
    .replace('"d1":', '"__proto__":' + JSON.stringify(device) + ',"d1":')
    .replace('"builtin:pop":', '"__proto__":' + JSON.stringify(edit) + ',"builtin:pop":')
  const parsed = schema.parseSoundEffectState(JSON.parse(json))
  assert.deepEqual(Object.keys(parsed.devices), ['d1'])
  assert.equal(Object.getPrototypeOf(parsed.devices), Object.prototype)
  assert.equal(parsed.devices.label, undefined)
  assert.deepEqual(Object.keys(parsed.lastUsed.edits), ['builtin:pop'])
  assert.equal(Object.getPrototypeOf(parsed.lastUsed.edits), Object.prototype)
})

test('stored lists are capped: 200 scenes, 100 corrections, the 32 most recently used devices', () => {
  const stored = baseState()
  stored.scenes = Array.from({ length: 205 }, (_, i) => goodScene('s' + i))
  stored.corrections = Array.from({ length: 105 }, (_, i) => ({ id: 'c' + i, name: 'c', source: 'import', bands: [] }))
  stored.devices = {}
  for (let i = 0; i < 40; i++) stored.devices['d' + i] = { ...baseState().lastUsed, label: 'd' + i, lastSeen: (i * 7) % 40 }
  stored.devices.old = { ...baseState().lastUsed, label: 'old' }
  const parsed = schema.parseSoundEffectState(stored)
  assert.equal(parsed.scenes.length, 200)
  assert.equal(parsed.scenes.at(-1).id, 's199')
  assert.equal(parsed.corrections.length, 100)
  const kept = Object.values(parsed.devices).map(device => device.lastSeen).sort((a, b) => a - b)
  assert.equal(kept.length, 32)
  assert.deepEqual(kept, Array.from({ length: 32 }, (_, i) => i + 8))
  assert.equal('old' in parsed.devices, false)
})

test('a corrupt non-null state is backed up before being replaced', () => {
  const store = { state: 'garbage' }
  fakeGet(store)
  assert.equal(store.stateBackup, 'garbage')
  assert.equal(store.state.schemaVersion, 1)
})

test('a missing state is migrated and written without a backup', () => {
  const store = {}
  fakeGet(store)
  assert.equal(store.state.schemaVersion, 1)
  assert.ok(!('stateBackup' in store))
})

test('legacy preset lists that are not arrays migrate as empty', () => {
  for (const broken of [null, {}, 'x', 3]) {
    const state = migration.migrateLegacySoundEffects({ setting: setting([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), eqPresets: broken, convolutionPresets: broken })
    assert.deepEqual(state.scenes, [])
  }
})

test('a legacy preset with a missing hz key migrates to a valid state', () => {
  const state = run(
    setting([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    [{ id: 'e1', name: 'Broken', hz31: 3, hz62: NaN }],
    [{ id: 'c1', name: 'Bad', source: 'bright-hall.wav' }],
  )
  assert.equal(state.scenes[0].eq[0].gain, 3)
  assert.equal(state.scenes[0].eq[1].gain, 0)
  const roundTrip = schema.parseSoundEffectState(JSON.parse(JSON.stringify(state)))
  assert.deepEqual(roundTrip, state)
  const store = {}
  assert.equal(fakeGet(store, () => state).scenes.length, 2)
})
