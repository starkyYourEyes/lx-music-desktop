const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')

const loadMainUserApi = ({ initialApis, syncedApis, disposeError } = {}) => {
  const listChanges = []
  const configUpdates = []
  let state = {
    apiList: initialApis,
    scripts: new Map(initialApis.map(api => [api.id, `script:${api.id}`])),
  }
  const previousLx = global.lx
  global.lx = {
    appSetting: { 'common.apiSource': 'user_api_old', 'common.apiFallbackSources': [] },
    event_app: { update_config: update => { configUpdates.push(update) }, user_api_changed() {} },
  }
  const runtime = loadTsModule(path.join(__dirname, '../../src/main/modules/userApi/index.ts'), {
    './main': {},
    './queue': { runUserApiTask: async task => task() },
    './utils': {
      getUserApis: () => state.apiList,
      getUserApiState: () => state,
      commitUserApiState: next => {
        state = next
        return state.apiList
      },
      notifyUserApiChanged() {},
      prepareUserApisFromSync: async() => ({
        apiList: syncedApis,
        scripts: new Map(syncedApis.map(api => [api.id, `script:${api.id}`])),
      }),
      async importApi() {},
      setAllowShowUpdateAlert() {},
      async prepareApisFromGitHub() {},
      async getUserApiSyncData() {},
    },
    './rendererEvent/rendererEvent': { init() {}, setAllowShowUpdateAlert() {} },
    './runtimePool': {
      getUserApiRuntimePool: () => ({
        async invalidate() {},
        async dispose() { if (disposeError) throw disposeError },
      }),
      initializeUserApiRuntimePool() {},
    },
    '@main/modules/winMain': { sendUserApiListChange: list => { listChanges.push(list) } },
    '@common/utils': { log: { error() {} } },
  })
  return {
    runtime,
    listChanges,
    configUpdates,
    restore() { global.lx = previousLx },
  }
}

test('a sync overwrite tells the window about the new source list', async() => {
  const main = loadMainUserApi({
    initialApis: [{ id: 'user_api_old' }, { id: 'user_api_kept' }],
    syncedApis: [{ id: 'user_api_kept' }, { id: 'user_api_new' }],
  })
  try {
    await main.runtime.overwriteUserApisFromSync({ apis: [] })
    assert.deepEqual(main.listChanges.map(list => list.map(api => api.id)), [['user_api_kept', 'user_api_new']])
  } finally {
    main.restore()
  }
})

test('a sync overwrite that is rolled back leaves the window list alone', async() => {
  const main = loadMainUserApi({
    initialApis: [{ id: 'user_api_old' }],
    syncedApis: [],
    disposeError: new Error('runtime could not be disposed'),
  })
  try {
    await assert.rejects(() => main.runtime.overwriteUserApisFromSync({ apis: [] }), /could not be disposed/)
    assert.deepEqual(main.listChanges, [])
  } finally {
    main.restore()
  }
})

const loadRendererUserApi = ({ primary, builtins = [{ id: 'kw' }] }) => {
  const appSetting = {
    'common.apiSource': primary,
    'common.apiFallbackMode': 'serial',
    'common.apiFallbackSources': [],
    'common.apiSourceByPlatform': {},
  }
  const userApi = { status: true, message: '', apis: {}, list: [], listLoaded: true, runtimeStates: {}, capabilities: {} }
  const primaryChanges = []
  let listListener
  const previousWindow = global.window
  global.window = { lx: { apiInitPromise: [null, true, () => {}] }, setTimeout }
  const module = loadTsModule(path.join(__dirname, '../../src/renderer/core/useApp/useInitUserApi.ts'), {
    '@renderer/core/music/playback/knownCapabilities': { forgetSourceCapabilities() {}, rememberSourceCapabilities() {} },
    '@common/utils/vueTools': { onBeforeUnmount() {}, watch: () => () => {} },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/utils/ipc': {
      onUserApiStatus: () => () => {},
      onShowUserApiUpdateAlert: () => () => {},
      onUserApiListChange: listener => { listListener = listener; return () => {} },
      getUserApiList: async() => [],
    },
    '@common/utils/electron': { openUrl() {} },
    '@renderer/store': { qualityList: { value: {} }, userApi },
    '@renderer/store/setting': {
      appSetting,
      updateSetting() {},
      setApiSource: id => {
        primaryChanges.push(id)
        appSetting['common.apiSource'] = id
      },
    },
    '@renderer/plugins/Dialog': { dialog: async() => false },
    '@renderer/core/apiSource': { setUserApi: async() => {} },
    '@renderer/utils/musicSdk/api-source-info': builtins,
    '@common/utils/playbackSourceSetting': { reconcilePlaybackSourceRegistry: setting => setting },
    '@renderer/core/music/primarySource': {
      primarySourceCapabilityController: { invalidate() {} },
      requestPrimarySourceAction: async() => null,
    },
    '@renderer/core/music/playback/sourceSelectors': { deriveQualityListFromCapabilities: () => ({}) },
  })
  module.default()
  return {
    userApi,
    primaryChanges,
    emitList: list => listListener({ params: list }),
    restore() { global.window = previousWindow },
  }
}

test('the window replaces its source list when the main process reports a change', () => {
  const renderer = loadRendererUserApi({ primary: 'kw' })
  try {
    renderer.emitList([{ id: 'user_api_new', name: 'New' }])
    assert.deepEqual(renderer.userApi.list, [{ id: 'user_api_new', name: 'New' }])
    assert.deepEqual(renderer.primaryChanges, [])
  } finally {
    renderer.restore()
  }
})

test('a primary source removed by sync falls back like a manual removal does', () => {
  const renderer = loadRendererUserApi({ primary: 'user_api_old', builtins: [{ id: 'off', disabled: true }, { id: 'kw' }] })
  try {
    renderer.emitList([{ id: 'user_api_kept' }])
    assert.deepEqual(renderer.primaryChanges, ['kw'])
  } finally {
    renderer.restore()
  }
})

test('without a built-in source the first remaining custom source becomes primary', () => {
  const renderer = loadRendererUserApi({ primary: 'user_api_old', builtins: [] })
  try {
    renderer.emitList([{ id: 'user_api_kept' }])
    assert.deepEqual(renderer.primaryChanges, ['user_api_kept'])
  } finally {
    renderer.restore()
  }
})

test('a primary source that survives the sync is kept', () => {
  const renderer = loadRendererUserApi({ primary: 'user_api_kept', builtins: [] })
  try {
    renderer.emitList([{ id: 'user_api_kept' }])
    assert.deepEqual(renderer.primaryChanges, [])
  } finally {
    renderer.restore()
  }
})
