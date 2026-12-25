const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')

const src = path.join(__dirname, '../src')
const sound = (name, mocks) => loadTsModule(path.join(src, 'common/soundEffect', name), mocks)
const types = sound('types.ts')
const reverbs = sound('reverbs.ts')
const mix = sound('mix.ts', { './reverbs': reverbs })
const scenes = sound('builtinScenes.ts', { './types': types, './reverbs': reverbs })
const eqMath = sound('eqMath.ts', { './types': types })
const schema = sound('stateSchema.ts', { './types': types, './eqMath': eqMath, './reverbs': reverbs })
const legacyMigration = sound('legacyMigration.ts', { './types': types, './builtinScenes': scenes, './reverbs': reverbs, './mix': mix })
const policy = loadTsModule(path.join(src, 'common/performance/featurePolicy.ts'))
const migrateSetting = loadTsModule(path.join(src, 'common/utils/migrateSetting.ts'), {
  './index': { compareVer: (a, b) => a.localeCompare(b, undefined, { numeric: true }) },
})
const defaults = loadTsModule(path.join(src, 'common/defaultSetting.ts'), {
  './performance/featurePolicy': policy,
  'node:path': path,
  'node:os': require('node:os'),
  './constants': { RECOMMEND_HOME_SECTION_IDS: [] },
  './projectIdentity': { PROJECT_IDENTITY: {} },
  './utils/playBarLayout': { PLAY_BAR_HEIGHT_DEFAULT: 74 },
  './utils/backgroundTransparency': { BACKGROUND_TRANSPARENCY_DEFAULT: 40 },
}).default

const clone = value => JSON.parse(JSON.stringify(value))
const flush = async() => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)) }

let openedFile
globalThis.window = { lx: { worker: { main: { readLxConfigFile: async() => clone(openedFile) } } } }

/** One installation: its settings, the real sound effect state with the store behind it, and the real backup page. */
const install = async({ settings = {}, device } = {}) => {
  const appSetting = vue.reactive({ ...clone(defaults), ...settings })
  let stored = {
    schemaVersion: 1,
    scenes: [],
    corrections: [],
    devices: {},
    lastUsed: { label: '', sceneId: 'builtin:original', edits: {}, correctionId: null, correctionEnabled: false },
  }
  const start = async() => {
    const state = loadTsModule(path.join(src, 'renderer/core/soundEffect/state.ts'), {
      '@common/utils/vueTools': vue,
      '@common/soundEffect/builtinScenes': scenes,
      '@common/soundEffect/stateSchema': schema,
      '@common/soundEffect/types': types,
      '@renderer/utils/ipc': {
        getSoundEffectState: async() => structuredClone(stored),
        saveSoundEffectState: state => { stored = structuredClone(state) },
      },
    })
    await state.initSoundEffectState()
    return state
  }
  const state = await start()
  if (device) state.setActiveDevice(...device)

  let exported
  const page = loadVueSfc(path.join(src, 'renderer/views/Setting/components/SettingBackup.vue'), {
    './common/SettingGroup.vue': { __esModule: true, default: {} },
    './common/SettingRow.vue': { __esModule: true, default: {} },
    '@common/utils/vueTools': vue,
    '@common/utils/migrateSetting': migrateSetting,
    '@common/utils/listProfile': require('../src/common/utils/listProfile'),
    '@common/constants': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love' } },
    '@common/listGroup': {},
    '@common/backupFormats': { BACKUP_IMPORT_EXTENSIONS: ['slxmc'], BACKUP_NAMES: {} },
    '@common/performance/featurePolicy': policy,
    '@renderer/core/soundEffect/backup': loadTsModule(path.join(src, 'renderer/core/soundEffect/backup.ts'), {
      '@common/soundEffect/stateSchema': schema,
      '@common/soundEffect/legacyMigration': legacyMigration,
      '@common/utils/migrateSetting': migrateSetting,
      './state': state,
    }),
    '@renderer/utils': { filterMusicList: list => list, fixNewMusicInfoQuality: info => info, toNewMusicInfo: info => info },
    '@renderer/utils/data': { getListUpdateInfo: async() => ({}), setUserListProfile: async() => {} },
    '@renderer/utils/ipc': { showSelectDialog: async() => ({ canceled: false, filePaths: ['backup.slxmc'] }) },
    '@renderer/utils/compositions/useImportTip': () => type => assert.fail(`unexpected file type: ${type}`),
    // The worker that writes the file gets a structured copy, which fails for reactive objects.
    '@renderer/utils/compositions/useBackupExport': () => async(options, createData) => { exported = clone(structuredClone(await createData())) },
    '@renderer/plugins/Dialog': { dialog: { confirm: async() => true } },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/store/list/action': { getListMusics: async() => [], overwriteListFull: async() => {}, overwriteListMusics: async() => {} },
    '@renderer/store/list/group': {},
    '@renderer/store/list/state': { defaultList: { id: 'default' }, loveList: { id: 'love' }, userLists: [] },
    '@renderer/store/setting': {
      appSetting,
      // The main process runs every update through the same normalization before saving it.
      updateSetting: patch => { Object.assign(appSetting, policy.normalizePerformancePatch(appSetting, structuredClone(patch))) },
    },
  }).default.setup()

  return {
    appSetting,
    state,
    start,
    async exportFile(type) {
      if (type == 'allData_v2') await page.handleExportAllData()
      else await page.handleExportSetting()
      assert.equal(exported.type, type)
      return exported
    },
    async importFile(file) {
      openedFile = file
      if (file.type.startsWith('allData')) await page.handleImportAllData()
      else page.handleImportSetting()
      await flush()
    },
  }
}

const correction = (id, gain = -3) => ({ id, name: id, source: 'import', bands: [{ type: 'peaking', freq: 1000, gain, q: 1 }] })
const customScenes = state => state.soundEffectState.scenes.filter(scene => !scene.builtIn)
const heard = state => {
  const { activeSceneId, params, correction, correctionEnabled } = state.soundEffectState
  return clone({ activeSceneId, params, correction, correctionEnabled })
}

// Fails when a backup is written without the sound effects, when an import ignores them, or when a
// device is only recognized by its id, which is a different one in every installation.
for (const type of ['setting_v2', 'allData_v2']) {
  test(`${type} brings the scenes and each device's sound to a new installation`, async() => {
    const old = await install({ device: ['old-headphones', 'HD 600'] })
    old.state.setCorrection(correction('HD 600 flat'))
    old.state.selectScene('builtin:rock')
    old.state.editParams(params => { params.space = { ...params.space, reverb: 'bright-hall.wav', mix: 30 } })
    const evening = old.state.saveSceneAs('Evening')
    const headphones = heard(old.state)
    old.state.setActiveDevice('old-speakers', 'Speakers')
    old.state.selectScene('builtin:pop')
    old.state.editParams(params => { params.eq[0].gain = -9 })
    const speakers = heard(old.state)
    const file = await old.exportFile(type)

    const fresh = await install({ device: ['new-speakers', 'Speakers'] })
    await fresh.importFile(file)
    for (const state of [fresh.state, await fresh.start()]) {
      state.setActiveDevice('new-speakers', 'Speakers')
      assert.deepEqual(heard(state), speakers)
      state.setActiveDevice('new-headphones', 'HD 600')
      assert.deepEqual(heard(state), headphones)
      assert.equal(headphones.activeSceneId, evening.id)
      assert.deepEqual(customScenes(state).map(scene => [scene.name, scene.space.reverb, scene.space.mix]), [['Evening', 'bright-hall.wav', 30]])
    }
  })
}

// Fails when an import replaces the stored state instead of adding to it.
test('importing a backup from elsewhere keeps the scenes, corrections and devices it does not know', async() => {
  const other = await install({ device: ['x', 'Other device'] })
  other.state.selectScene('builtin:rock')
  const added = other.state.saveSceneAs('Added')

  const app = await install({ device: ['a', 'Speakers'] })
  app.state.selectScene('builtin:pop')
  app.state.saveSceneAs('Kept')
  const speakers = heard(app.state)
  app.state.setActiveDevice('b', 'Headphones')
  app.state.setCorrection(correction('Headphones flat'))
  await app.importFile(await other.exportFile('setting_v2'))

  assert.deepEqual(customScenes(app.state).map(scene => scene.name), ['Kept', 'Added'])
  // The device in use gets the sound of the backup, but a correction belongs to the headphones.
  assert.equal(heard(app.state).activeSceneId, added.id)
  assert.equal(heard(app.state).correction.id, 'Headphones flat')
  assert.equal(heard(app.state).correctionEnabled, true)
  app.state.setActiveDevice('a', 'Speakers')
  assert.deepEqual(heard(app.state), speakers)
})

// Fails when what is already there wins over the backup.
test('importing a backup brings changed scenes and corrections back', async() => {
  const app = await install({ device: ['a', 'Headphones'] })
  app.state.setCorrection(correction('flat', -3))
  app.state.selectScene('builtin:pop')
  const scene = app.state.saveSceneAs('Mine')
  const saved = heard(app.state)
  const file = await app.exportFile('setting_v2')

  app.state.setCorrection(correction('flat', 5))
  app.state.editParams(params => { params.eq[0].gain = -9 })
  app.state.overwriteScene(scene.id)
  app.state.renameScene(scene.id, 'Changed')
  app.state.selectScene('builtin:rock')
  await app.importFile(file)

  assert.deepEqual(heard(app.state), saved)
  assert.deepEqual(customScenes(app.state).map(({ name, eq }) => [name, eq[0].gain]), [['Mine', 6]])
})

const oldEffects = {
  version: '2.2.0',
  'player.soundEffect.biquadFilter.hz31': 6,
  'player.soundEffect.convolution.fileName': 'bright-hall.wav',
  'player.soundEffect.convolution.mainGain': 8,
  'player.soundEffect.convolution.sendGain': 24,
  'player.soundEffect.panner.enable': true,
  'player.soundEffect.panner.soundR': 7,
  'player.soundEffect.panner.speed': 10,
}

// Fails when backups from before the scenes are not converted, or converted without turning the
// surround speed around, which counted the other way until 2.3.0.
test('a backup from before the scenes restores its equalizer, reverb and surround', async() => {
  const app = await install({ device: ['a', 'Speakers'] })
  await app.importFile({ type: 'setting_v2', data: oldEffects })
  for (const state of [app.state, await app.start()]) {
    state.setActiveDevice('a', 'Speakers')
    const { params } = state.soundEffectState
    assert.deepEqual(params.eq.map(band => band.gain), [6, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    assert.deepEqual(clone(params.space), { reverb: 'bright-hall.wav', mix: 50, panner: { enable: true, speed: 41, radius: 7 } })
  }
})

// Fails when an import resets the sound although the file does not say what it was.
for (const [name, file] of [
  ['made by a build that had scenes but left them out', { data: { ...defaults, ...oldEffects, version: '2.3.0', 'player.volume': 0.25 } }],
  ['older than the sound effects', { data: { version: '2.0.0', 'player.volume': 0.25 } }],
  ['with scenes of a newer build', { data: { ...defaults, 'player.volume': 0.25 }, soundEffects: { schemaVersion: 2 } }],
]) {
  test(`a backup ${name} leaves the sound alone`, async() => {
    const app = await install({ device: ['a', 'Speakers'] })
    app.state.selectScene('builtin:rock')
    app.state.editParams(params => { params.eq[0].gain = -9 })
    const before = heard(app.state)
    await app.importFile({ type: 'setting_v2', ...file })
    assert.deepEqual(heard(app.state), before)
    assert.equal(app.appSetting['player.volume'], 0.25)
  })
}

const modes = ({ appSetting }) => ['desktopLyric', 'audioVisualization', 'customTrayMenu', 'download']
  .map(feature => policy.getFeatureMode(appSetting, feature))

// Fails when an old backup restores a switch whose feature stays off, so that it does nothing.
for (const [version, file] of [
  ['2.2.0', { type: 'setting_v2', data: { version: '2.2.0', 'desktopLyric.enable': true, 'desktopLyric.audioVisualization': true, 'tray.enable': true, 'download.enable': true } }],
  ['1.22.3', { type: 'setting', data: { version: '1.22.3', desktopLyric: { enable: true }, player: { audioVisualization: true }, tray: { enable: true }, download: { enable: true } } }],
]) {
  test(`a ${version} backup turns on the features its switches need`, async() => {
    const fresh = await install()
    assert.deepEqual(modes(fresh), ['off', 'off', 'off', 'off'])
    await fresh.importFile(file)
    assert.equal(fresh.appSetting['desktopLyric.enable'], true)
    assert.deepEqual(modes(fresh), ['onDemand', 'onDemand', 'onDemand', 'onDemand'])
  })
}

// Fails when an old backup turns features off, turns on one it did not use, or forgets that one was resident.
test('an old backup only changes features that are off and that it used', async() => {
  const app = await install({ settings: { 'performance.features.desktopLyric': 'resident', 'performance.features.audioVisualization': 'onDemand' } })
  await app.importFile({
    type: 'setting_v2',
    data: { version: '2.2.0', 'desktopLyric.enable': true, 'player.audioVisualization': false, 'tray.enable': false },
  })
  assert.deepEqual(modes(app), ['resident', 'onDemand', 'off', 'off'])
})

// Fails when the old switches overrule the modes in a newer backup.
test('a backup with feature modes restores them as they are', async() => {
  const fresh = await install()
  await fresh.importFile({
    type: 'setting_v2',
    data: { ...defaults, 'desktopLyric.enable': true, 'performance.features.desktopLyric': 'off', 'performance.features.audioVisualization': 'resident' },
  })
  assert.deepEqual(modes(fresh), ['off', 'resident', 'off', 'off'])
})
