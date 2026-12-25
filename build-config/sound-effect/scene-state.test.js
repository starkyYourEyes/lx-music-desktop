const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const dir = path.join(__dirname, '../../src/common/soundEffect')
const types = loadTsModule(path.join(dir, 'types.ts'))
const scenes = loadTsModule(path.join(dir, 'builtinScenes.ts'), { './types': types })
const eqMath = loadTsModule(path.join(dir, 'eqMath.ts'), { './types': types })
const reverbs = loadTsModule(path.join(dir, 'reverbs.ts'))
const schema = loadTsModule(path.join(dir, 'stateSchema.ts'), { './types': types, './eqMath': eqMath, './reverbs': reverbs })

const emptyDevice = () => ({ label: '', sceneId: 'builtin:original', edits: {}, correctionId: null, correctionEnabled: false })
const baseState = (over = {}) => ({
  schemaVersion: 1, scenes: [], corrections: [], devices: {}, lastUsed: emptyDevice(), ...over,
})

// Fresh module instance per test: the state is module-level
const setup = async(stored = baseState()) => {
  const saves = []
  const mod = loadTsModule(path.join(__dirname, '../../src/renderer/core/soundEffect/state.ts'), {
    '@common/utils/vueTools': vue,
    '@common/soundEffect/builtinScenes': scenes,
    '@common/soundEffect/stateSchema': schema,
    '@common/soundEffect/types': types,
    '@renderer/utils/ipc': {
      getSoundEffectState: async() => JSON.parse(JSON.stringify(stored)),
      saveSoundEffectState: state => { saves.push(JSON.parse(JSON.stringify(state))) },
    },
  })
  await mod.initSoundEffectState()
  return { mod, s: mod.soundEffectState, saves }
}

const gain = (params, i) => params.eq[i].gain
const correction = id => ({ id, name: id, source: 'import', bands: [{ type: 'peaking', freq: 1000, gain: -3, q: 1 }] })

test('edits are kept per scene', async() => {
  const { mod, s } = await setup()
  mod.selectScene('builtin:pop')
  const original = gain(s.params, 0)
  mod.editParams(p => { p.eq[0].gain = original - 2 })
  assert.equal(s.isModified, true)
  mod.selectScene('builtin:rock')
  assert.equal(s.isModified, false)
  mod.selectScene('builtin:pop')
  assert.equal(gain(s.params, 0), original - 2)
  assert.equal(s.isModified, true)
  mod.resetScene()
  assert.equal(s.isModified, false)
  assert.equal(gain(s.params, 0), original)
  assert.deepEqual(s.params.eq, scenes.BUILTIN_SCENES.find(x => x.id == 'builtin:pop').eq)
})

test('editing never mutates the built-in scenes', async() => {
  const { mod } = await setup()
  mod.selectScene('builtin:pop')
  const before = JSON.stringify(scenes.BUILTIN_SCENES)
  mod.editParams(p => { p.eq[0].gain = -9; p.space.mix = 1 })
  assert.equal(JSON.stringify(scenes.BUILTIN_SCENES), before)
})

test('devices remember scene and correction', async() => {
  const { mod, s } = await setup()
  mod.setActiveDevice('A', 'Device A')
  mod.selectScene('builtin:rock')
  mod.editParams(p => { p.eq[1].gain = 1 })
  mod.setCorrection(correction('X'))
  mod.setActiveDevice('B', 'Device B')
  assert.equal(s.activeSceneId, 'builtin:rock')
  assert.equal(gain(s.params, 1), 1)
  assert.equal(s.correction, null)
  assert.equal(s.correctionEnabled, false)
  assert.equal(s.deviceLabel, 'Device B')
  mod.setActiveDevice('A', 'Device A')
  assert.equal(s.activeSceneId, 'builtin:rock')
  assert.equal(s.correction.id, 'X')
  assert.equal(s.correctionEnabled, true)
})

test('edit persistence is debounced and commit flushes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { mod, saves } = await setup()
  mod.selectScene('builtin:pop')
  const base = saves.length
  mod.editParams(p => { p.eq[0].gain = 1 })
  mod.editParams(p => { p.eq[0].gain = 2 })
  mod.editParams(p => { p.eq[0].gain = 3 })
  t.mock.timers.tick(499)
  assert.equal(saves.length, base)
  t.mock.timers.tick(1)
  assert.equal(saves.length, base + 1)
  assert.equal(saves.at(-1).lastUsed.edits['builtin:pop'].eq[0].gain, 3)
  mod.editParams(p => { p.eq[0].gain = 4 })
  mod.commitParams()
  assert.equal(saves.length, base + 2)
  t.mock.timers.tick(1000)
  assert.equal(saves.length, base + 2)
})

test('persisted edits only hold scenes that differ from their saved params', async() => {
  const { mod, saves } = await setup()
  mod.setActiveDevice('A', 'A')
  mod.selectScene('builtin:pop')
  mod.editParams(p => { p.eq[0].gain += 1 })
  mod.selectScene('builtin:rock')
  mod.editParams(p => { p.eq[0].gain += 1 })
  mod.editParams(p => { p.eq[0].gain -= 1 })
  mod.commitParams()
  assert.deepEqual(Object.keys(saves.at(-1).devices.A.edits), ['builtin:pop'])
})

test('export then import round-trips', async() => {
  const { mod, s } = await setup()
  mod.selectScene('builtin:pop')
  mod.editParams(p => { p.eq[2].gain = 4; p.space.mix = 20 })
  const json = mod.exportScene('builtin:pop', 'Pop')
  const imported = mod.importScene(json)
  assert.notEqual(imported.id, 'builtin:pop')
  assert.equal(imported.builtIn, false)
  assert.equal(imported.name, 'Pop')
  assert.deepEqual(imported.eq, s.params.eq)
  assert.deepEqual(imported.space, s.params.space)
  const count = s.scenes.length
  assert.throws(() => mod.importScene('{"format":"x"}'), /player__sound_effect_scene_import_invalid/)
  assert.throws(() => mod.importScene('not json'), /player__sound_effect_scene_import_invalid/)
  assert.equal(s.scenes.length, count)
})

test('import clamps out-of-range values', async() => {
  const { mod } = await setup()
  const scene = mod.importScene(JSON.stringify({
    format: 'lx-sound-scene',
    version: 1,
    name: 'Loud',
    eq: [{ type: 'peaking', freq: 5, gain: 99, q: 100 }],
    space: { reverb: '', mix: 500, panner: { enable: false, speed: 25, radius: 5 } },
  }))
  assert.deepEqual(scene.eq, [{ type: 'peaking', freq: 20, gain: 15, q: 10 }])
  assert.equal(scene.space.mix, 100)
})

test('deleting the active scene falls back to original and clears edits', async() => {
  const { mod, s, saves } = await setup()
  mod.setActiveDevice('A', 'A')
  mod.selectScene('builtin:pop')
  const custom = mod.saveSceneAs('Mine')
  assert.equal(s.activeSceneId, custom.id)
  mod.editParams(p => { p.eq[0].gain = 2 })
  mod.setActiveDevice('B', 'B')
  mod.deleteScene(custom.id)
  assert.equal(s.activeSceneId, 'builtin:original')
  assert.equal(s.scenes.some(x => x.id == custom.id), false)
  mod.commitParams()
  const saved = saves.at(-1)
  assert.equal(saved.scenes.length, 0)
  assert.equal(saved.devices.A.sceneId, 'builtin:original')
  assert.equal(custom.id in saved.devices.A.edits, false)
  assert.equal(custom.id in saved.lastUsed.edits, false)
})

test('a missing scene reference falls back to original', async() => {
  const { mod, s } = await setup(baseState({
    devices: { A: { ...emptyDevice(), label: 'A', sceneId: 'custom:gone' } },
    lastUsed: { ...emptyDevice(), sceneId: 'custom:gone' },
  }))
  assert.equal(s.activeSceneId, 'builtin:original')
  mod.setActiveDevice('A', 'A')
  assert.equal(s.activeSceneId, 'builtin:original')
  assert.equal(s.isModified, false)
})

test('saveSceneAs, overwriteScene and renameScene', async() => {
  const { mod, s } = await setup()
  mod.selectScene('builtin:pop')
  mod.editParams(p => { p.eq[0].gain = -1 })
  const custom = mod.saveSceneAs('  Mine  ')
  assert.equal(custom.name, 'Mine')
  assert.equal(s.isModified, false)
  mod.selectScene('builtin:pop')
  assert.equal(s.isModified, false)
  mod.selectScene(custom.id)
  mod.editParams(p => { p.eq[0].gain = 5 })
  mod.overwriteScene(custom.id)
  assert.equal(s.isModified, false)
  assert.equal(s.scenes.find(x => x.id == custom.id).eq[0].gain, 5)
  mod.renameScene(custom.id, 'Renamed')
  assert.equal(s.scenes.find(x => x.id == custom.id).name, 'Renamed')
  mod.renameScene('builtin:pop', 'Nope')
  assert.notEqual(s.scenes.find(x => x.id == 'builtin:pop').name, 'Nope')
})

test('new devices copy lastUsed and the first device before load is applied after init', async() => {
  const { mod, s } = await setup(baseState({
    lastUsed: { ...emptyDevice(), sceneId: 'builtin:rock', correctionId: 'X', correctionEnabled: true },
    corrections: [correction('X')],
  }))
  assert.equal(s.activeSceneId, 'builtin:rock')
  assert.equal(s.correctionEnabled, true)
  mod.setActiveDevice('new', 'New')
  assert.equal(s.activeSceneId, 'builtin:rock')
  assert.equal(s.correction, null)
})

// Device ids are different ones in every installation, so after restoring backups a device can have
// entries under several old ids. Fails when an older one is used, or when devices without a name are mixed up.
test('a device with a new id gets the state last used under its name', async() => {
  const device = (label, sceneId, lastSeen) => ({ ...emptyDevice(), label, sceneId, lastSeen })
  const { mod, s } = await setup(baseState({
    devices: { old: device('HD 600', 'builtin:pop', 1), recent: device('HD 600', 'builtin:rock', 2), unnamed: device('', 'builtin:soft', 3) },
  }))
  mod.setActiveDevice('new', 'HD 600')
  assert.equal(s.activeSceneId, 'builtin:rock')
  mod.selectScene('builtin:slow')
  mod.setActiveDevice('other', '')
  assert.equal(s.activeSceneId, 'builtin:slow')
})

test('removing a correction detaches it from devices', async() => {
  const { mod, s, saves } = await setup()
  mod.setActiveDevice('A', 'A')
  mod.setCorrection(correction('X'))
  mod.setCorrectionEnabled(false)
  assert.equal(s.correctionEnabled, false)
  mod.setCorrectionEnabled(true)
  mod.removeCorrection('X')
  assert.equal(s.correction, null)
  assert.equal(saves.at(-1).corrections.length, 0)
  assert.equal(saves.at(-1).devices.A.correctionId, null)
})

test('the saved corrections are listed in the state', async() => {
  const { mod, s } = await setup(baseState({ corrections: [correction('X')] }))
  assert.deepEqual(s.corrections.map(c => c.id), ['X'])
  mod.setCorrection(correction('Y'))
  assert.deepEqual(s.corrections.map(c => c.id), ['X', 'Y'])
  s.corrections[0].name = 'mutated'
  mod.setCorrection(null)
  assert.equal(s.corrections[0].name, 'X', 'the list is a copy of the stored corrections')
  mod.removeCorrection('X')
  assert.deepEqual(s.corrections.map(c => c.id), ['Y'])
})

test('switching devices records when each was used and forgets the least recently used beyond 32', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const { mod, saves } = await setup()
  for (let i = 0; i < 34; i++) {
    t.mock.timers.tick(10)
    mod.setActiveDevice('d' + i, 'Device ' + i)
  }
  const saved = saves.at(-1)
  assert.equal(Object.keys(saved.devices).length, 32)
  assert.equal('d0' in saved.devices, false)
  assert.equal('d1' in saved.devices, false)
  assert.ok('d33' in saved.devices)
  // Both the device switched to and the one switched away from were in use at that moment.
  assert.equal(saved.devices.d33.lastSeen, 1340)
  assert.equal(saved.devices.d32.lastSeen, 1340)
  assert.equal(saved.devices.d31.lastSeen, 1330)
})

test('a device switch refreshes when the device was last used', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 5000 })
  const { mod, saves } = await setup(baseState({ devices: { A: { ...emptyDevice(), label: 'A', lastSeen: 1 } } }))
  mod.setActiveDevice('B', 'B')
  t.mock.timers.tick(100)
  mod.setActiveDevice('A', 'A')
  assert.equal(saves.at(-1).devices.A.lastSeen, 5100)
  assert.equal(saves.at(-1).devices.B.lastSeen, 5100)
  t.mock.timers.tick(100)
  mod.setActiveDevice('C', 'C')
  assert.equal(saves.at(-1).devices.B.lastSeen, 5100)
  assert.equal(saves.at(-1).devices.A.lastSeen, 5200)
})

test('saving and importing scenes stop at 200 user scenes', async() => {
  const stored = baseState({
    scenes: Array.from({ length: 200 }, (_, i) => ({ id: 'custom:' + i, name: 'S' + i, builtIn: false, eq: [], space: { reverb: '', mix: 50, panner: { enable: false, speed: 25, radius: 5 } } })),
  })
  const { mod, s, saves } = await setup(stored)
  const count = s.scenes.length
  const before = saves.length
  assert.throws(() => mod.saveSceneAs('More'), /player__sound_effect_scene_limit/)
  assert.throws(() => mod.importScene(mod.exportScene('builtin:pop', 'Pop')), /player__sound_effect_scene_limit/)
  assert.equal(s.scenes.length, count)
  assert.equal(saves.length, before)
})

test('new corrections stop at 100 saved corrections; existing ones can still be used', async() => {
  const { mod, s } = await setup(baseState({ corrections: Array.from({ length: 100 }, (_, i) => correction('c' + i)) }))
  assert.throws(() => mod.setCorrection(correction('new')), /player__sound_effect_correction_limit/)
  assert.equal(s.corrections.length, 100)
  assert.equal(s.correction, null)
  mod.setCorrection(correction('c5'))
  assert.equal(s.correction.id, 'c5')
})

test('saving a scene without a name does nothing', async() => {
  const { mod, s, saves } = await setup()
  const count = s.scenes.length
  const before = saves.length
  assert.equal(mod.saveSceneAs('   '), null)
  assert.equal(s.scenes.length, count)
  assert.equal(saves.length, before)
})

test('exporting an unknown scene fails with the export error', async() => {
  const { mod } = await setup()
  assert.throws(() => mod.exportScene('custom:gone'), /player__sound_effect_scene_export_failed/)
})

test('a drag step keeps the scene list and the correction as they are', async() => {
  const { mod, s } = await setup(baseState({ corrections: [correction('X')] }))
  mod.setCorrection(correction('X'))
  mod.selectScene('builtin:pop')
  const scenesBefore = s.scenes
  const correctionBefore = s.correction
  mod.editParams(p => { p.eq[0].gain = 3 })
  assert.equal(s.scenes, scenesBefore)
  assert.equal(s.correction, correctionBefore)
  assert.equal(s.isModified, true)
})

test('a device reported before the state loads becomes the active device once it loads', async() => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const saves = []
  const mod = loadTsModule(path.join(__dirname, '../../src/renderer/core/soundEffect/state.ts'), {
    '@common/utils/vueTools': vue,
    '@common/soundEffect/builtinScenes': scenes,
    '@common/soundEffect/stateSchema': schema,
    '@common/soundEffect/types': types,
    '@renderer/utils/ipc': {
      getSoundEffectState: async() => {
        await gate
        return baseState({ devices: { A: { ...emptyDevice(), label: 'A', sceneId: 'builtin:rock' } } })
      },
      saveSoundEffectState: state => { saves.push(JSON.parse(JSON.stringify(state))) },
    },
  })
  const loading = mod.initSoundEffectState()
  mod.setActiveDevice('B', 'stale')
  mod.setActiveDevice('A', 'Device A')
  assert.equal(saves.length, 0)
  release()
  await loading
  assert.equal(mod.soundEffectState.deviceKey, 'A')
  assert.equal(mod.soundEffectState.deviceLabel, 'Device A')
  assert.equal(mod.soundEffectState.activeSceneId, 'builtin:rock')
  assert.equal('B' in saves.at(-1).devices, false)
})

test('an edit followed by a device switch within the save delay is saved once with both devices', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { mod, saves } = await setup()
  mod.setActiveDevice('A', 'A')
  mod.selectScene('builtin:pop')
  const before = saves.length
  mod.editParams(p => { p.eq[0].gain = 2 })
  t.mock.timers.tick(200)
  mod.setActiveDevice('B', 'B')
  assert.equal(saves.length, before + 1)
  const saved = saves.at(-1)
  assert.equal(saved.devices.A.edits['builtin:pop'].eq[0].gain, 2)
  assert.ok(saved.devices.B)
  t.mock.timers.tick(1000)
  assert.equal(saves.length, before + 1)
})

const loadStateModule = getSoundEffectState => loadTsModule(path.join(__dirname, '../../src/renderer/core/soundEffect/state.ts'), {
  '@common/utils/vueTools': vue,
  '@common/soundEffect/builtinScenes': scenes,
  '@common/soundEffect/stateSchema': schema,
  '@common/soundEffect/types': types,
  '@renderer/utils/ipc': { getSoundEffectState, saveSoundEffectState() {} },
})

test('concurrent loads share one read of the stored state', async() => {
  let reads = 0
  let release
  const gate = new Promise(resolve => { release = resolve })
  const mod = loadStateModule(async() => {
    reads++
    await gate
    return baseState({ lastUsed: { ...emptyDevice(), sceneId: 'builtin:pop' } })
  })
  const first = mod.initSoundEffectState()
  const second = mod.initSoundEffectState()
  release()
  await Promise.all([first, second])
  assert.equal(reads, 1)
  assert.equal(mod.soundEffectState.activeSceneId, 'builtin:pop')
  await mod.initSoundEffectState()
  assert.equal(reads, 1)
})

test('a failed load can be retried', async() => {
  let reads = 0
  const mod = loadStateModule(async() => {
    if (++reads == 1) throw new Error('ipc down')
    return baseState()
  })
  await assert.rejects(mod.initSoundEffectState(), /ipc down/)
  await mod.initSoundEffectState()
  assert.equal(reads, 2)
  assert.equal(mod.soundEffectState.loaded, true)
})
