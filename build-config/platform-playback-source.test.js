const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { createPrimaryCapabilityHarness, onlineMusic } = require('./test-utils/playback-fallback-harness')

const load = (file, mocks) => loadTsModule(path.join(__dirname, '..', file), mocks)
const settings = load('src/common/utils/playbackSourceSetting.ts')
const selectors = load('src/renderer/core/music/playback/sourceSelectors.ts')

const createSetting = () => ({
  'common.apiSource': 'user_api_default',
  'common.apiSourceByPlatform': { wy: 'user_api_netease', tx: 'user_api_qq' },
  'common.apiFallbackSources': ['user_api_backup', 'user_api_netease'],
  'common.apiFallbackMode': 'serial',
  'player.playQuality': '320k',
})

test('platform choices are independent and unassigned/local platforms follow the global source', () => {
  const setting = createSetting()
  assert.equal(settings.getPlaybackPrimarySource(setting, 'wy'), 'user_api_netease')
  assert.equal(settings.getPlaybackPrimarySource(setting, 'tx'), 'user_api_qq')
  for (const source of ['kw', 'kg', 'mg', 'local', 'webdav']) {
    assert.equal(settings.getPlaybackPrimarySource(setting, source), 'user_api_default')
  }
  Object.assign(setting, settings.changePrimaryPlaybackSource(setting, 'user_api_other'))
  assert.equal(settings.getPlaybackPrimarySource(setting, 'wy'), 'user_api_netease')
  assert.equal(settings.getPlaybackPrimarySource(setting, 'kg'), 'user_api_other')
  delete setting['common.apiSourceByPlatform'].wy
  assert.equal(settings.getPlaybackPrimarySource(setting, 'wy'), 'user_api_other')
})

test('normalization sanitizes imported platform mappings without dropping valid assignments', () => {
  const setting = createSetting()
  setting['common.apiSourceByPlatform'] = { wy: 'user_api_netease', tx: '', kw: 42, local: 'bad', unknown: 'bad' }
  assert.deepEqual(settings.normalizePlaybackSourceSetting(setting)['common.apiSourceByPlatform'], { wy: 'user_api_netease' })
  for (const value of [null, [], 'invalid']) {
    setting['common.apiSourceByPlatform'] = value
    assert.deepEqual(settings.normalizePlaybackSourceSetting(setting)['common.apiSourceByPlatform'], {})
  }
})

test('registry startup preserves choices and authoritative deletion restores the global source', () => {
  const setting = createSetting()
  assert.deepEqual(settings.reconcilePlaybackSourceRegistry(setting, [], [], false)['common.apiSourceByPlatform'],
    setting['common.apiSourceByPlatform'])
  Object.assign(setting, settings.reconcilePlaybackSourceRegistry(setting, [], ['user_api_default', 'user_api_qq'], true))
  assert.deepEqual(setting['common.apiSourceByPlatform'], { tx: 'user_api_qq' })
  assert.equal(settings.getPlaybackPrimarySource(setting, 'wy'), 'user_api_default')
})

test('a platform source enables playback even when the global source is unavailable', () => {
  const setting = createSetting()
  setting['common.apiFallbackSources'] = []
  const installed = new Set(['user_api_netease'])
  assert.equal(selectors.canStartPlaybackWithRegistry('wy', setting, installed), true)
  assert.equal(selectors.canStartPlaybackWithRegistry('tx', setting, installed), false)
  assert.equal(selectors.canStartPlaybackWithRegistry('kg', setting, installed), false)
  assert.equal(selectors.canStartPlaybackWithRegistry('local', setting, installed), true)
})

test('production playback routing snapshots platform sources for playback, preloading and retries', async() => {
  const appSetting = createSetting()
  const sessions = []
  const previousWindow = global.window
  global.window = { setTimeout, clearTimeout }
  let playback
  try {
    playback = load('src/renderer/core/music/playback/index.ts', {
      '@common/utils': { encodePath: value => value, log: { debug() {}, error() {} } },
      '@renderer/store/setting': { appSetting },
      '@renderer/store/download/state': { downloadList: [] },
      '@renderer/store/download/utils': { buildSavePath() {} },
      '@renderer/utils/ipc': {
        lookupAudioCacheComplete: async() => null,
        findBestAudioCacheComplete: async() => null,
        registerAudioCacheStream: async() => null,
        confirmAudioCacheStream: async() => {},
        abortAudioCacheStream: async() => {},
        deleteAudioCacheEntry: async() => {},
      },
      '@renderer/utils/music': { getDownloadFilePath: async() => null, getLocalFilePath: async() => null },
      '../webdav': { getMusicUrl: async() => 'https://webdav.test/music.mp3' },
      '@renderer/plugins/player': { clearResourceIf() {} },
      './cache': { playbackUrlCache: {}, observePlaybackCachePersistence: async promise => promise },
      './candidates': { createOnlineCandidateProvider: () => ({}), createLocalCandidateProvider: () => ({}) },
      './coordinator': { createPlaybackResolutionCoordinator: () => ({}), getPlaybackSongIdentity: info => info.id },
      './sourceAdapter': { playbackSourceAdapter: { authorizeMusicUrl: async() => null } },
      './audioCacheScope': { createAudioCacheWritePolicy: () => async() => true },
      '@renderer/store/list/listManage/rendererListManage': { getMusicExistListIds: async() => [] },
      './session': {
        createPlaybackResolveSession: options => {
          sessions.push(options)
          return { sourceIds: options.sourceIds }
        },
      },
    })
  } finally {
    global.window = previousWindow
  }
  const request = (source, reason = 'initial') => playback.createPlaybackRequest({
    musicInfo: { ...onlineMusic, source }, reason,
  })
  const initial = await request('wy')
  assert.deepEqual(initial.session.sourceIds, ['user_api_netease', 'user_api_backup'])
  assert.deepEqual((await request('tx', 'preload')).session.sourceIds,
    ['user_api_qq', 'user_api_backup', 'user_api_netease'])
  assert.deepEqual((await request('kg')).session.sourceIds,
    ['user_api_default', 'user_api_backup', 'user_api_netease'])
  assert.deepEqual((await request('wy', 'postCommitError')).session.sourceIds,
    ['user_api_netease', 'user_api_backup'])
  appSetting['common.apiSourceByPlatform'].wy = 'user_api_new'
  assert.deepEqual((await request('wy', 'forceRefresh')).session.sourceIds,
    ['user_api_new', 'user_api_backup', 'user_api_netease'])
  assert.deepEqual(initial.session.sourceIds, ['user_api_netease', 'user_api_backup'])
  assert.equal(sessions.at(-1).cacheMode, 'bypass')
})

test('custom download capabilities and requests use each platform assignment without changing the global source', async() => {
  const capabilities = source => ({ sources: { [source]: { actions: ['musicUrl'], qualitys: ['320k'] } } })
  const harness = createPrimaryCapabilityHarness({
    primary: 'user_api_default',
    platformSources: { wy: 'user_api_netease', tx: 'user_api_qq' },
    customApis: [{ id: 'user_api_default' }, { id: 'user_api_netease' }, { id: 'user_api_qq' }],
    ensure: async apiId => ({
      ok: true,
      value: { apiId, status: true, apiInfo: { id: apiId, ...capabilities(apiId == 'user_api_netease' ? 'wy' : 'tx') } },
    }),
  })
  assert.deepEqual(await harness.controller.ensurePrimaryCapabilities('wy'), capabilities('wy'))
  await harness.controller.requestPrimaryAction({ source: 'wy', action: 'musicUrl', info: onlineMusic, quality: '320k' }).promise
  await harness.controller.requestPrimaryAction({ source: 'tx', action: 'musicUrl', info: onlineMusic, quality: '320k' }).promise
  assert.deepEqual(harness.requestActions, ['user_api_netease:wy:musicUrl', 'user_api_qq:tx:musicUrl'])
  assert.equal(harness.ensureCalls.includes('user_api_default'), false)
})
