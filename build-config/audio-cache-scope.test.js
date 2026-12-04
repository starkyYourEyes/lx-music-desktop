const assert = require('node:assert/strict')
const path = require('node:path')
const { describe, it } = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '..')
const scopePath = path.join(root, 'src/renderer/core/music/playback/audioCacheScope.ts')

const onlineSong = { id: 'wy_1001', source: 'wy', name: 'Song', singer: 'Singer', interval: '03:00', meta: {} }

const constants = loadTsModule(path.join(root, 'src/common/constants.ts'))
const loadScope = () => loadTsModule(scopePath, { '@common/constants': constants })

describe('audio cache write scope (only my lists)', () => {
  it('treats only lists other than default, temp, download, and webdav as my lists', () => {
    const { isInMyLists } = loadScope()
    assert.equal(isInMyLists([]), false)
    assert.equal(isInMyLists(['default']), false)
    assert.equal(isInMyLists(['default', 'temp']), false)
    assert.equal(isInMyLists(['download', 'webdav']), false)
    assert.equal(isInMyLists(['love']), true)
    assert.equal(isInMyLists(['default', 'userlist_1']), true)
    assert.equal(isInMyLists(['platform:netease:created:1']), true)
  })

  it('allows caching without a membership query when the option is off', async() => {
    const { createAudioCacheWritePolicy } = loadScope()
    const queries = []
    const shouldCache = createAudioCacheWritePolicy({
      isOnlyMyListsEnabled: () => false,
      getMusicExistListIds: async id => { queries.push(id); return [] },
    })
    assert.equal(await shouldCache(onlineSong), true)
    assert.deepEqual(queries, [])
  })

  it('skips caching a song that is only in the default listening list', async() => {
    const { createAudioCacheWritePolicy } = loadScope()
    const shouldCache = createAudioCacheWritePolicy({
      isOnlyMyListsEnabled: () => true,
      getMusicExistListIds: async() => ['default'],
    })
    assert.equal(await shouldCache(onlineSong), false)
  })

  it('caches a song saved in my lists, queried by its music info id', async() => {
    const { createAudioCacheWritePolicy } = loadScope()
    const queries = []
    const shouldCache = createAudioCacheWritePolicy({
      isOnlyMyListsEnabled: () => true,
      getMusicExistListIds: async id => { queries.push(id); return ['love'] },
    })
    assert.equal(await shouldCache(onlineSong), true)
    assert.deepEqual(queries, ['wy_1001'])
  })

  it('does not cache when the membership query fails', async() => {
    const { createAudioCacheWritePolicy } = loadScope()
    const shouldCache = createAudioCacheWritePolicy({
      isOnlyMyListsEnabled: () => true,
      getMusicExistListIds: async() => { throw new Error('ipc closed') },
    })
    assert.equal(await shouldCache(onlineSong), false)
  })
})

const indexPath = path.join(root, 'src/renderer/core/music/playback/index.ts')

const loadPlaybackIndex = ({ appSetting = {}, getMusicExistListIds = async() => [], ipc = {} } = {}) => {
  const resolveInputs = []
  const originalWindow = global.window
  global.window = { ...(originalWindow ?? {}), setTimeout, clearTimeout }
  try {
    const playbackModule = loadTsModule(indexPath, {
      '@common/utils': { encodePath: value => value, log: { debug() {}, error() {} } },
      '@renderer/store/setting': {
        appSetting: {
          'common.apiFallbackSources': [],
          'player.playQuality': '320k',
          'player.audioCache.enable': true,
          'player.audioCache.onlyMyLists': false,
          ...appSetting,
        },
      },
      '@renderer/store/download/state': { downloadList: [] },
      '@renderer/store/download/utils': { buildSavePath: () => '' },
      '@renderer/utils/music': { getDownloadFilePath: async() => null, getLocalFilePath: async() => null },
      '@renderer/utils/ipc': {
        lookupAudioCacheComplete: async() => null,
        findBestAudioCacheComplete: async() => null,
        registerAudioCacheStream: async() => null,
        confirmAudioCacheStream: async() => {},
        abortAudioCacheStream: async() => {},
        deleteAudioCacheEntry: async() => {},
        ...ipc,
      },
      '@renderer/plugins/player': { clearResourceIf() {} },
      '@renderer/store/list/listManage/rendererListManage': { getMusicExistListIds },
      '../webdav': { getMusicUrl: async() => '' },
      './cache': { playbackUrlCache: {}, observePlaybackCachePersistence: async() => {} },
      './candidates': {
        createOnlineCandidateProvider: () => ({}),
        createLocalCandidateProvider: () => ({}),
        findPlaybackCandidates: async() => [],
      },
      './coordinator': { createPlaybackResolutionCoordinator: () => ({}), getPlaybackSongIdentity: () => 'song' },
      './session': { createPlaybackResolveSession: input => { resolveInputs.push(input); return {} } },
      './sourceAdapter': { playbackSourceAdapter: {} },
      './audioCacheScope': loadScope(),
    })
    return { playbackModule, resolveInputs }
  } finally {
    global.window = originalWindow
  }
}

const streamBridge = { registerStream: async() => null, confirmStream: async() => {}, abortStream: async() => {} }

const createFactories = (playbackModule, extra) => {
  const inputs = []
  const factories = playbackModule.createPlaybackSessionFactories({
    readSettings: () => ({ primaryId: 'kw', fallbackIds: [], requestedQuality: '320k' }),
    cache: {},
    adapter: {},
    clock: {},
    createId: () => 'session',
    diagnostics: { record() {} },
    reportPersistenceFailure() {},
    createResolveSession: input => { inputs.push(input); return {} },
    createOnlineCandidateProvider: () => ({}),
    createLocalCandidateProvider: () => ({}),
    audioStreamCache: streamBridge,
    ...extra,
  })
  return { factories, inputs }
}

describe('playback session audio cache scope', () => {
  it('omits the audio stream cache when the write policy declines the song', async() => {
    const { playbackModule } = loadPlaybackIndex()
    const { factories, inputs } = createFactories(playbackModule, { shouldCacheAudio: async() => false })
    await factories.createOnlinePlaybackSession({ musicInfo: onlineSong, policy: 'fallback', cacheMode: 'lookup' })
    assert.equal('audioStreamCache' in inputs[0], false)
  })

  it('keeps the audio stream cache when the write policy accepts the song', async() => {
    const { playbackModule } = loadPlaybackIndex()
    const { factories, inputs } = createFactories(playbackModule, { shouldCacheAudio: async() => true })
    await factories.createOnlinePlaybackSession({ musicInfo: onlineSong, policy: 'fallback', cacheMode: 'lookup' })
    assert.equal(inputs[0].audioStreamCache, streamBridge)
  })

  it('never re-enables caching when the audio cache itself is disabled', async() => {
    const { playbackModule } = loadPlaybackIndex()
    const calls = []
    const { factories, inputs } = createFactories(playbackModule, {
      isAudioCacheEnabled: () => false,
      shouldCacheAudio: async musicInfo => { calls.push(musicInfo.id); return true },
    })
    await factories.createOnlinePlaybackSession({ musicInfo: onlineSong, policy: 'fallback', cacheMode: 'lookup' })
    assert.equal('audioStreamCache' in inputs[0], false)
    assert.deepEqual(calls, [])
  })

  it('does not consult the write policy for local songs', async() => {
    const { playbackModule } = loadPlaybackIndex()
    const calls = []
    const { factories, inputs } = createFactories(playbackModule, {
      shouldCacheAudio: async musicInfo => { calls.push(musicInfo.id); return true },
    })
    const localSong = { ...onlineSong, id: 'local_1', source: 'local', meta: { filePath: '/music/a.mp3' } }
    await factories.createLocalPlaybackSession({ musicInfo: localSong, policy: 'fallback', cacheMode: 'lookup' })
    assert.equal('audioStreamCache' in inputs[0], false)
    assert.deepEqual(calls, [])
  })

  it('wires the only-my-lists setting into production playback requests', async() => {
    const queries = []
    const off = loadPlaybackIndex({
      appSetting: { 'player.audioCache.onlyMyLists': false },
      getMusicExistListIds: async id => { queries.push(id); return ['default'] },
    })
    await off.playbackModule.createPlaybackRequest({ musicInfo: onlineSong, reason: 'initial' })
    assert.equal(off.resolveInputs.length, 1)
    assert.notEqual(off.resolveInputs[0].audioStreamCache, undefined)
    assert.deepEqual(queries, [])

    const registered = []
    const onNotSaved = loadPlaybackIndex({
      appSetting: { 'player.audioCache.onlyMyLists': true },
      getMusicExistListIds: async() => ['default', 'temp'],
      ipc: { registerAudioCacheStream: async input => { registered.push(input); return { token: 't', proxyUrl: 'p' } } },
    })
    await onNotSaved.playbackModule.createPlaybackRequest({ musicInfo: onlineSong, reason: 'initial' })
    const readOnly = onNotSaved.resolveInputs[0].audioStreamCache
    assert.equal(await readOnly.registerStream({
      provider: 'wy', sourceTrackId: 'wy_1001', quality: '128k', upstreamUrl: 'https://u', musicInfo: onlineSong,
    }), null)
    assert.deepEqual(registered, [])

    const onSaved = loadPlaybackIndex({
      appSetting: { 'player.audioCache.onlyMyLists': true },
      getMusicExistListIds: async() => ['default', 'platform:qq_music:collected:9'],
    })
    await onSaved.playbackModule.createPlaybackRequest({ musicInfo: onlineSong, reason: 'preload' })
    assert.notEqual(onSaved.resolveInputs[0].audioStreamCache, undefined)
  })
  it('still serves an already complete cache through the stream proxy when the policy declines writing', async() => {
    const { playbackModule } = loadPlaybackIndex()
    const registered = []
    const lookups = []
    const bridge = {
      ...streamBridge,
      registerStream: async input => { registered.push(input); return { token: 'tok', proxyUrl: 'http://127.0.0.1/p' } },
    }
    const { factories, inputs } = createFactories(playbackModule, {
      audioStreamCache: bridge,
      shouldCacheAudio: async() => false,
      lookupAudioCacheComplete: async key => { lookups.push(key); return { filePath: '/cache/a.mp3', quality: key.quality } },
      findOfflineFallback: async() => null,
    })
    await factories.createOnlinePlaybackSession({ musicInfo: onlineSong, policy: 'fallback', cacheMode: 'lookup' })
    const readOnly = inputs[0].audioStreamCache
    const input = { provider: 'wy', sourceTrackId: 'wy_1001', quality: '320k', upstreamUrl: 'https://u', musicInfo: onlineSong }
    assert.deepEqual(await readOnly.registerStream(input), { token: 'tok', proxyUrl: 'http://127.0.0.1/p' })
    assert.deepEqual(lookups, [{ provider: 'wy', sourceTrackId: 'wy_1001', quality: '320k' }])
    assert.deepEqual(registered, [input])
    assert.equal(typeof inputs[0].findOfflineFallback, 'function')
  })

  it('streams directly without registering when the policy declines writing and nothing is cached', async() => {
    const { playbackModule } = loadPlaybackIndex()
    const registered = []
    const { factories, inputs } = createFactories(playbackModule, {
      audioStreamCache: { ...streamBridge, registerStream: async input => { registered.push(input); return { token: 't', proxyUrl: 'p' } } },
      shouldCacheAudio: async() => false,
      lookupAudioCacheComplete: async() => null,
    })
    await factories.createOnlinePlaybackSession({ musicInfo: onlineSong, policy: 'fallback', cacheMode: 'lookup' })
    assert.equal(await inputs[0].audioStreamCache.registerStream({
      provider: 'wy', sourceTrackId: 'wy_1001', quality: '320k', upstreamUrl: 'https://u', musicInfo: onlineSong,
    }), null)
    assert.deepEqual(registered, [])
  })
})
