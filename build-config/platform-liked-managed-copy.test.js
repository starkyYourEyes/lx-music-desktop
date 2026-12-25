/* eslint-disable n/no-deprecated-api */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const likedModules = require('../scripts/test-utils/platform-liked')
const createPartyStore = require('./test-utils/party-store')

const root = path.resolve(__dirname, '..')
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8')

// ---------- renderer: src/renderer/store/platformPlaylists ----------

const vue = {
  reactive: value => value,
  shallowReactive: value => value,
  ref: value => ({ value }),
  computed: get => ({ get value() { return get() } }),
  nextTick: callback => callback(),
}

const summary = (provider, kind, sourceListId, accountKey, extra = {}) => ({
  provider, kind, id: sourceListId, sourceListId, accountKey, name: `${provider} ${sourceListId}`, coverUrl: '', ...extra,
})
const copyId = (provider, accountKey, kind, sourceListId) => `platform:${provider}:${accountKey}:${kind}:${sourceListId}`

const createRenderer = () => {
  const userLists = []
  const metadata = {}
  const imports = []
  const removeRequests = []
  const copyRemovals = []
  const platform = { result: request => ({ done: request.songs, skipped: [], failed: [] }) }
  const accounts = {
    netease: { value: { isLoggedIn: true, profile: { userId: 42 } } },
    qq_music: { value: { isLoggedIn: true, profile: { uin: '10001' } } },
    kugou: { value: { isLoggedIn: true, profile: { userId: '7' } } },
  }
  const data = {
    getListUpdateInfo: async() => structuredClone(metadata),
    setUserListProfile: async(id, profile) => {
      const current = metadata[id] ?? { updateTime: 0, isAutoUpdate: false }
      metadata[id] = { ...current, profile: { ...current.profile, ...profile } }
    },
  }
  const listManage = {
    createUserList: async({ listInfos }) => { userLists.push(...listInfos.map(info => ({ ...info }))) },
    getUserLists: async() => {},
    removeUserList: async ids => {
      for (const id of ids) userLists.splice(userLists.findIndex(list => list.id == id), 1)
    },
    updateUserList: async() => {},
    removeListMusics: async data => { copyRemovals.push(data) },
  }
  const mocks = {
    '@common/utils/vueTools': vue,
    '@renderer/utils/data': data,
    '@renderer/store/list/listManage/rendererListManage': listManage,
    '@renderer/store/list/state': { userLists },
    '@renderer/store/list/importSourceList': {
      importSourceList: async({ id }) => {
        imports.push(id)
        return id
      },
    },
    '@renderer/store/setting': { appSetting: {} },
    '@renderer/utils/ipc': {
      getNeteaseUserPlaylists: async() => [],
      getQQMusicUserPlaylists: async() => [],
      getKugouUserPlaylists: async() => [],
      removePlatformLikedSongs: async request => {
        removeRequests.push(request)
        return platform.result(request)
      },
    },
    '@renderer/store/netease': { accountStatus: accounts.netease },
    '@renderer/store/qqMusic': { accountStatus: accounts.qq_music },
    '@renderer/store/kugouMusic': { accountStatus: accounts.kugou },
  }
  const dir = path.join(root, 'src/renderer/store/platformPlaylists')
  mocks['./types'] = loadTsModule(path.join(dir, 'types.ts'))
  mocks['./state'] = loadTsModule(path.join(dir, 'state.ts'), mocks)
  const reconcile = loadTsModule(path.join(dir, 'reconcile.ts'), mocks)
  mocks['./reconcile'] = reconcile
  const action = loadTsModule(path.join(dir, 'action.ts'), mocks)
  // 已经复制好的列表：写进列表和元数据，不经过 reconcile
  const seed = (item, profile = {}) => {
    const id = copyId(item.provider, item.accountKey, item.kind, item.sourceListId)
    userLists.push({ id, name: item.name, source: item.provider == 'netease' ? 'wy' : item.provider == 'qq_music' ? 'tx' : 'kg', sourceListId: item.sourceListId, locationUpdateTime: null })
    metadata[id] = { updateTime: 1, isAutoUpdate: false, profile: { managed: true, provider: item.provider, kind: item.kind, accountKey: item.accountKey, lastSyncAt: 1, ...profile } }
    return id
  }
  return { action, reconcile, accounts, userLists, metadata, imports, seed, removeRequests, copyRemovals, platform }
}

test('reconcile marks only the copy of the platform liked playlist as liked', async() => {
  const r = createRenderer()
  await r.reconcile.reconcilePlatformPlaylistSummaries([
    summary('netease', 'created', '1', '42', { liked: true }),
    summary('netease', 'created', '2', '42'),
  ], 'netease', '42')
  assert.equal(r.metadata[copyId('netease', '42', 'created', '1')].profile.liked, true)
  assert.equal(Object.hasOwn(r.metadata[copyId('netease', '42', 'created', '2')].profile, 'liked'), false)
  assert.deepEqual(r.imports, [copyId('netease', '42', 'created', '1'), copyId('netease', '42', 'created', '2')])
})

test('reconcile clears the liked mark when the platform no longer reports the playlist as liked', async() => {
  const r = createRenderer()
  const id = r.seed(summary('netease', 'created', '1', '42'), { liked: true })
  await r.reconcile.reconcilePlatformPlaylistSummaries([summary('netease', 'created', '1', '42')], 'netease', '42')
  assert.equal(r.metadata[id].profile.liked, false)
})

test('the liked mark passes the playlist metadata validator', () => {
  // stateValidation 依赖同目录的 .ts 模块，临时让 require 能编译 .ts
  const typescript = require('typescript')
  const previousLoader = require.extensions['.ts']
  require.extensions['.ts'] = (mod, filename) => {
    mod._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 },
      fileName: filename,
    }).outputText, filename)
  }
  let parsePlaylistMetadataCommand
  try {
    ({ parsePlaylistMetadataCommand } = require('../src/common/storage/stateValidation.ts'))
  } finally {
    require.extensions['.ts'] = previousLoader
  }
  const command = value => ({ version: 1, action: 'upsert', playlistId: 'platform:netease:42:created:1', value, updatedAtMs: 100 })
  const profile = { managed: true, provider: 'netease', kind: 'created', accountKey: '42', lastSyncAt: 0 }
  assert.equal(parsePlaylistMetadataCommand(command({ updateTime: 0, isAutoUpdate: false, profile: { ...profile, liked: true } })).value.profile.liked, true)
  assert.throws(() => parsePlaylistMetadataCommand(command({ updateTime: 0, isAutoUpdate: false, profile: { ...profile, liked: 'yes' } })))
})

test('platform_liked_changed for NetEase re-imports only the liked copy of the current NetEase account', async() => {
  const r = createRenderer()
  const liked = r.seed(summary('netease', 'created', '1', '42'), { liked: true })
  r.seed(summary('netease', 'created', '2', '42'))
  r.seed(summary('netease', 'collected', '3', '42'))
  r.seed(summary('netease', 'created', '9', '99'), { liked: true })
  r.seed(summary('qq_music', 'created', '5', '10001'), { liked: true })
  await r.action.refreshPlatformLikedCopy('netease')
  assert.deepEqual(r.imports, [liked])
  assert.ok(r.metadata[liked].profile.lastSyncAt > 1)
})

test('platform_liked_changed does nothing while that platform is logged out, and never refreshes KuGou copies', async() => {
  const r = createRenderer()
  r.seed(summary('netease', 'created', '1', '42'), { liked: true })
  r.seed(summary('kugou', 'created', '4', '7'), { liked: true })
  r.accounts.netease.value = { isLoggedIn: false, profile: null }
  await r.action.refreshPlatformLikedCopy('netease')
  await r.action.refreshPlatformLikedCopy('kugou')
  assert.deepEqual(r.imports, [])
})

test('the main window listens for platform_liked_changed and refreshes the liked copy', () => {
  const listener = read('src/renderer/core/useApp/useEventListener.ts')
  assert.match(listener, /onPlatformLikedChanged\(\(\{ params: provider \}\) => \{\s*void refreshPlatformLikedCopy\(provider\)/)
  const ipc = read('src/renderer/utils/ipc.ts')
  assert.match(ipc, /rendererOn\(WIN_MAIN_RENDERER_EVENT_NAME\.platform_liked_changed, listener\)/)
  assert.match(ipc, /rendererInvoke<LX\.PlatformLiked\.RemoveRequest, LX\.PlatformLiked\.Result>\(WIN_MAIN_RENDERER_EVENT_NAME\.platform_liked_remove/)
})

test('removing from a liked copy sends the copy account taken from its list id', async() => {
  const r = createRenderer()
  const listId = r.seed(summary('qq_music', 'created', '5', '10001'), { liked: true })
  await r.action.removeFromPlatformLikedCopy(listId, [{ id: 'tx_a' }])
  assert.deepEqual(r.removeRequests, [{ provider: 'qq_music', accountKey: '10001', songs: [{ id: 'tx_a' }] }])
  // 酷狗和不是平台复制的列表不发请求
  await r.action.removeFromPlatformLikedCopy(copyId('kugou', '7', 'created', '4'), [{ id: 'kg_a' }])
  await r.action.removeFromPlatformLikedCopy('userlist_1', [{ id: 'wy_1' }])
  assert.equal(r.removeRequests.length, 1)
})

test('removing from a liked copy drops the removed and already-missing songs from the copy right away', async() => {
  const r = createRenderer()
  const listId = r.seed(summary('netease', 'created', '1', '42'), { liked: true })
  const [a, b, c] = [{ id: 'wy_1' }, { id: 'wy_2' }, { id: 'wy_3' }]
  r.platform.result = () => ({ done: [a], skipped: [b], failed: [{ song: c, error: 'boom' }] })
  const result = await r.action.removeFromPlatformLikedCopy(listId, [a, b, c])
  assert.deepEqual(result.done, [a])
  // 只删复制列表本身，不再发平台请求
  assert.deepEqual(r.copyRemovals, [{ listId, ids: ['wy_1', 'wy_2'] }])
  assert.equal(r.removeRequests.length, 1)

  // 全部失败、账号已切换（空结果）或请求出错时，复制列表不动
  r.platform.result = request => ({ done: [], skipped: [], failed: request.songs.map(song => ({ song, error: 'boom' })) })
  await r.action.removeFromPlatformLikedCopy(listId, [a])
  r.platform.result = () => ({ done: [], skipped: [], failed: [] })
  await r.action.removeFromPlatformLikedCopy(listId, [a])
  r.platform.result = () => { throw new Error('ipc down') }
  assert.equal(await r.action.removeFromPlatformLikedCopy(listId, [a]), null)
  assert.equal(r.copyRemovals.length, 1)
})

// ---------- renderer: src/renderer/views/List/MusicList/useMenu.js ----------

const createMenu = (r, props) => {
  const useMenu = loadTsModule(path.join(root, 'src/renderer/views/List/MusicList/useMenu.js'), {
    '@common/utils/vueTools': vue,
    '@renderer/utils/musicSdk': {},
    '@renderer/plugins/i18n': { useI18n: () => value => value },
    '@renderer/core/dislikeList': { hasDislike: () => false },
    '@renderer/store/party': createPartyStore(),
    '@common/constants': { LIST_IDS: { WEBDAV: 'webdav' } },
  }).default
  const calls = []
  const menu = useMenu({
    props,
    // MusicList/index.vue 用同一个函数，按列表的元数据和当前登录账号算出来
    likedCopyProvider: { get value() { return r.action.getEditableLikedCopyProvider(props.listId, r.metadata[props.listId]?.profile) } },
    canStartPlayback: () => true,
    canOpenPrimaryDownload: () => true,
    emit: () => {},
    handlePlayMusic: () => calls.push('play'),
    handleShowMusicAddModal: () => calls.push('addTo'),
    handleShowMusicMoveModal: () => calls.push('moveTo'),
    handleShowSortModal: () => calls.push('sort'),
    handleShowMusicToggleModal: () => calls.push('toggleSource'),
    handleRemoveMusic: () => calls.push('remove'),
  })
  const open = () => {
    menu.showMenu({ pageX: 0, pageY: 0 }, { source: 'wy' })
    return Object.fromEntries(menu.menus.value.map(item => [item.action, !item.disabled]))
  }
  const click = action => { menu.menuClick({ action }, 0) }
  return { open, click, calls }
}

test('useMenu enables remove on the current account liked copy and still blocks move, sort and source toggle', () => {
  const r = createRenderer()
  const props = { listId: r.seed(summary('netease', 'created', '1', '42'), { liked: true }) }
  const menu = createMenu(r, props)
  const enabled = menu.open()
  assert.equal(enabled.remove, true)
  assert.equal(enabled.moveTo, false)
  assert.equal(enabled.sort, false)
  assert.equal(enabled.toggleSource, false)
  for (const action of ['moveTo', 'sort', 'toggleSource', 'remove', 'play', 'addTo']) menu.click(action)
  assert.deepEqual(menu.calls, ['remove', 'play', 'addTo'])
})

test('useMenu keeps remove disabled on a liked copy of another account', () => {
  const r = createRenderer()
  const props = { listId: r.seed(summary('qq_music', 'created', '5', '20002'), { liked: true }) }
  const menu = createMenu(r, props)
  assert.equal(menu.open().remove, false)
  menu.click('remove')
  assert.deepEqual(menu.calls, [])
})

test('useMenu keeps remove disabled on ordinary platform copies and on the KuGou liked copy', () => {
  const r = createRenderer()
  const props = { listId: r.seed(summary('netease', 'created', '2', '42')) }
  const menu = createMenu(r, props)
  assert.equal(menu.open().remove, false)
  menu.click('remove')
  props.listId = r.seed(summary('netease', 'collected', '3', '42'))
  assert.equal(menu.open().remove, false)
  menu.click('remove')
  props.listId = r.seed(summary('kugou', 'created', '4', '7'), { liked: true })
  assert.equal(menu.open().remove, false)
  menu.click('remove')
  assert.deepEqual(menu.calls, [])
})

const createActions = ({ props, list, selected = [], provider = null, confirm = true, onConfirm = () => {} }) => {
  const calls = { platform: [], local: [], confirms: [], cleared: 0 }
  const likedCopyProvider = { value: provider }
  const actions = loadTsModule(path.join(root, 'src/renderer/views/List/MusicList/useMusicActions.js'), {
    '@common/utils/vueRouter': { useRouter: () => ({ push: async() => {} }) },
    '@renderer/utils/musicSdk': {},
    '@common/utils/electron': { openUrl() {}, clipboardWriteText() {} },
    '@renderer/plugins/Dialog': {
      dialog: {
        confirm: async options => {
          calls.confirms.push(options.message)
          onConfirm(likedCopyProvider)
          return confirm
        },
      },
    },
    '@renderer/plugins/i18n': { useI18n: () => (key, vars) => vars ? `${key}:${JSON.stringify(vars)}` : key },
    '@renderer/store/list/action': { removeListMusics: data => { calls.local.push(data) } },
    '@renderer/store/setting': { appSetting: {} },
    '@renderer/utils/index': { toOldMusicInfo: value => value },
    '@renderer/core/dislikeList': { addDislikeInfo: async() => {}, hasDislike: () => false },
    '@renderer/core/player': {},
    '@renderer/store/player/state': { playMusicInfo: {} },
  }).default({
    props,
    list: { value: list },
    selectedList: { value: selected },
    removeAllSelect: () => { calls.cleared++ },
    likedCopyProvider,
    removeFromPlatformLikedCopy: async(listId, songs) => {
      calls.platform.push([listId, songs.map(song => song.id)])
      return { done: songs, skipped: [], failed: [] }
    },
  })
  return { actions, calls }
}

test('removing from the current account liked copy goes through platform_liked_remove with the ordinary confirmation', async() => {
  const listId = copyId('netease', '42', 'created', '1')
  const songs = ['wy_1', 'wy_2', 'wy_3'].map(id => ({ id }))
  const single = createActions({ props: { listId }, list: songs, provider: 'netease' })
  await single.actions.handleRemoveMusic(1, true)
  assert.deepEqual(single.calls.platform, [[listId, ['wy_2']]])
  assert.deepEqual(single.calls.confirms, [])
  assert.deepEqual(single.calls.local, [])

  const multi = createActions({ props: { listId }, list: songs, selected: [songs[0], songs[2]], provider: 'netease' })
  await multi.actions.handleRemoveMusic(0, false)
  assert.deepEqual(multi.calls.confirms, ['lists__remove_music_tip:{"len":2}'])
  assert.deepEqual(multi.calls.platform, [[listId, ['wy_1', 'wy_3']]])
  assert.equal(multi.calls.cleared, 1)

  const cancelled = createActions({ props: { listId }, list: songs, selected: [songs[0], songs[2]], provider: 'netease', confirm: false })
  await cancelled.actions.handleRemoveMusic(0, false)
  assert.deepEqual(cancelled.calls.platform, [])

  // 确认框开着时退出或切换了账号：这份复制不再可删，不发请求
  const switched = createActions({ props: { listId }, list: songs, selected: [songs[0], songs[2]], provider: 'netease', onConfirm: ref => { ref.value = null } })
  await switched.actions.handleRemoveMusic(0, false)
  assert.deepEqual(switched.calls.platform, [])
})

test('removing from any other platform copy does nothing, and ordinary lists keep the local removal', async() => {
  const songs = [{ id: 'wy_1' }]
  const other = createActions({ props: { listId: copyId('netease', '99', 'created', '9') }, list: songs, selected: songs })
  await other.actions.handleRemoveMusic(0, true)
  await other.actions.handleRemoveMusic(0, false)
  assert.deepEqual([other.calls.platform, other.calls.local, other.calls.confirms], [[], [], []])
  const local = createActions({ props: { listId: 'userlist_1' }, list: songs })
  await local.actions.handleRemoveMusic(0, true)
  assert.deepEqual(local.calls.local, [{ listId: 'userlist_1', ids: ['wy_1'] }])
  assert.deepEqual(local.calls.platform, [])
})

test('the list page offers batch remove, but not move, on the current account liked copy', () => {
  const view = read('src/renderer/views/List/MusicList/index.vue')
  assert.match(view, /v-if="canRemoveTracks"[^>]*@click="handleBatchRemove"/)
  assert.match(view, /v-if="!isReadOnlyList"[^>]*@click="handleBatchMoveTo"/)
  assert.match(view, /getEditableLikedCopyProvider\?\.\(props\.listId, userListProfiles\.value\[props\.listId\]\)/)
  assert.match(view, /useMusicActions\(\{ props, list, removeAllSelect, selectedList, likedCopyProvider, removeFromPlatformLikedCopy \}\)/)
})

// ---------- main: src/main/modules/platformLiked/index.ts ----------

const likedDir = path.join(root, 'src/main/modules/platformLiked')
const wySong = (id, extra = {}) => ({ id: `wy_${id}`, name: `song-${id}`, singer: 's', source: 'wy', interval: null, meta: { songId: String(id), albumName: '' }, ...extra })

const loadMain = ({ platformSongs = [1, 2], removeTracks, playlistsError, identity = { netease: 'session:1', qq_music: '' }, accountKeys = { netease: '1' }, love = [] } = {}) => {
  const calls = { platform: [], localRemove: [], sent: [] }
  const neteaseMock = {
    getNeteaseAccountIdentity: () => identity.netease,
    // 主进程里当前登录的网易云用户 id
    getNeteaseAccountKey: () => accountKeys.netease ?? '',
    isNeteaseLoginExpired: () => false,
    getNeteaseUserPlaylists: async() => {
      calls.platform.push(['playlists'])
      if (playlistsError) throw typeof playlistsError == 'string' ? new Error(playlistsError) : playlistsError
      return [{ provider: 'netease', accountKey: '1', kind: 'created', id: '20', sourceListId: '20', name: 'liked', liked: true }]
    },
    getNeteasePlaylistPage: async() => ({ list: platformSongs.map(id => wySong(id)), total: platformSongs.length }),
    getNeteasePlaylistTrackIds: async() => platformSongs.map(String),
    likeNeteaseSong: async song => { calls.platform.push(['like', song.meta.songId]) },
    removeNeteasePlaylistTracks: async(pid, ids) => {
      calls.platform.push(['remove', pid, ids])
      if (removeTracks) await removeTracks()
    },
  }
  const qqMock = {
    // QQ 的账号标识就是 uin
    getQQMusicAccountIdentity: () => identity.qq_music,
    isQQMusicAuthError: () => false,
    getQQMusicLikedRequests: () => { throw new Error('unexpected QQ request') },
    runQQMusicAuthenticatedRequest: async request => request(),
  }
  global.lx = {
    worker: { dbService: { getListMusics: async listId => { assert.equal(listId, 'love'); return love.map(item => ({ ...item })) } } },
    event_list: {
      list_music_remove: async(...args) => { calls.localRemove.push(args) },
    },
  }
  const index = loadTsModule(path.join(likedDir, 'index.ts'), {
    '../netease': neteaseMock,
    '../qqMusic': qqMock,
    ...likedModules,
    '@common/constants': { LIST_IDS: { LOVE: 'love' } },
    '@common/utils': { log: { warn() {} } },
    '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: { platform_liked_sync_failed: 'platform_liked_sync_failed', platform_liked_changed: 'platform_liked_changed' } },
    '@main/modules/winMain/main': { sendEvent: (name, params) => { calls.sent.push([name, params]) } },
  })
  return { index, calls }
}
const txSong = (mid, extra = {}) => ({ id: `tx_${mid}`, name: `tx-${mid}`, singer: 's', source: 'tx', interval: null, meta: { songId: mid, albumName: '' }, ...extra })

test('removeFromPlatformLiked removes on the platform once, then every matching Liked songs entry without syncing it back', async() => {
  const { index, calls } = loadMain({
    platformSongs: [1, 2],
    // 本地"我喜欢"里同一首可能有不同 id 的多条；与平台无关的歌不动
    love: [wySong(1), wySong(1, { id: 'wy_1_copy' }), wySong(3), wySong(8), { ...wySong(1), source: 'kw', id: 'kw_1' }],
  })
  const result = await index.removeFromPlatformLiked('netease', '1', [wySong(1), wySong(3)])
  assert.deepEqual(calls.platform, [['playlists'], ['remove', '20', ['1']]])
  assert.deepEqual(result.done.map(song => song.id), ['wy_1'])
  assert.deepEqual(result.skipped.map(song => song.id), ['wy_3'])
  assert.deepEqual(result.failed, [])
  assert.deepEqual(calls.localRemove, [['love', ['wy_1', 'wy_1_copy', 'wy_3'], false, { platformSync: false }]])
  assert.deepEqual(calls.sent, [['platform_liked_changed', 'netease']])
  assert.deepEqual(structuredClone(result), result)
})

test('removeFromPlatformLiked keeps failed songs locally and reports them in one dialog', async() => {
  const { index, calls } = loadMain({
    platformSongs: [1, 2],
    removeTracks: async() => { throw new Error('网络错误') },
    love: [wySong(1), wySong(2), wySong(3)],
  })
  const result = await index.removeFromPlatformLiked('netease', '1', [wySong(1), wySong(2), wySong(3)])
  assert.equal(calls.platform.filter(call => call[0] == 'remove').length, 1)
  assert.deepEqual(result.failed.map(item => [item.song.id, item.error]), [['wy_1', '网络错误'], ['wy_2', '网络错误']])
  // 平台上本来就没有的那首照样从本地删掉
  assert.deepEqual(calls.localRemove, [['love', ['wy_3'], false, { platformSync: false }]])
  const reports = calls.sent.filter(([name]) => name == 'platform_liked_sync_failed')
  assert.equal(reports.length, 1)
  assert.deepEqual(reports[0][1].map(item => [item.provider, item.action, item.failed.map(f => f.song.id)]), [['netease', 'remove', ['wy_1', 'wy_2']]])
  assert.deepEqual(calls.sent.filter(([name]) => name == 'platform_liked_changed'), [['platform_liked_changed', 'netease']])
})

test('removeFromPlatformLiked reports a whole-request failure and changes nothing locally', async() => {
  const { index, calls } = loadMain({ playlistsError: 'network down', love: [wySong(1)] })
  const result = await index.removeFromPlatformLiked('netease', '1', [wySong(1)])
  assert.deepEqual(result.failed.map(item => [item.song.id, item.error]), [['wy_1', 'network down']])
  assert.deepEqual(calls.localRemove, [])
  assert.deepEqual(calls.sent.map(([name]) => name), ['platform_liked_sync_failed'])
})

test('removeFromPlatformLiked extracts only the message from a rejected playlist response', async() => {
  const { index, calls } = loadMain({ playlistsError: { status: 502, body: { code: 502, msg: 'x' }, setCookie: ['sensitive-cookie'] }, love: [wySong(1)] })
  const result = await index.removeFromPlatformLiked('netease', '1', [wySong(1)])
  assert.deepEqual(result.failed.map(item => [item.song.id, item.error]), [['wy_1', 'x']])
  assert.deepEqual(calls.localRemove, [])
  const reports = calls.sent.filter(([name]) => name == 'platform_liked_sync_failed')
  assert.deepEqual(reports.map(([, items]) => items.map(item => item.failed.map(f => f.error))), [[['x']]])
  assert.doesNotMatch(JSON.stringify(calls.sent), /sensitive-cookie|object Object/)
})

test('removeFromPlatformLiked stays silent and leaves Liked songs alone when the account switches meanwhile', async() => {
  const identity = { netease: 'session:1', qq_music: '' }
  const { index, calls } = loadMain({ identity, removeTracks: async() => { identity.netease = 'session:2' }, love: [wySong(1)] })
  const result = await index.removeFromPlatformLiked('netease', '1', [wySong(1)])
  assert.deepEqual(result, { done: [], skipped: [], failed: [] })
  assert.deepEqual(calls.localRemove, [])
  assert.deepEqual(calls.sent, [])
})

test('removeFromPlatformLiked refuses a copy of another account: no platform call, no Liked songs change, no dialog', async() => {
  // 渲染进程还以为是账号 1，主进程里已经登录了账号 2
  const netease = loadMain({ accountKeys: { netease: '2' }, love: [wySong(1)] })
  assert.deepEqual(await netease.index.removeFromPlatformLiked('netease', '1', [wySong(1)]), { done: [], skipped: [], failed: [] })
  assert.deepEqual([netease.calls.platform, netease.calls.localRemove, netease.calls.sent], [[], [], []])
  // 主进程还不知道网易云用户 id 时也不删
  const unknown = loadMain({ accountKeys: { netease: '' }, love: [wySong(1)] })
  assert.deepEqual(await unknown.index.removeFromPlatformLiked('netease', '1', [wySong(1)]), { done: [], skipped: [], failed: [] })
  assert.deepEqual([unknown.calls.platform, unknown.calls.localRemove, unknown.calls.sent], [[], [], []])
  // QQ 比的是 uin；getQQMusicLikedRequests 一旦被调用就会报错
  const qq = loadMain({ identity: { netease: 'session:1', qq_music: '20002' }, love: [txSong('mid1')] })
  assert.deepEqual(await qq.index.removeFromPlatformLiked('qq_music', '10001', [txSong('mid1')]), { done: [], skipped: [], failed: [] })
  assert.deepEqual([qq.calls.localRemove, qq.calls.sent], [[], []])
})

test('removeFromPlatformLiked never touches Liked songs entries of another platform', async() => {
  const { index, calls } = loadMain({ platformSongs: [1], love: [wySong(1), txSong('mid1')] })
  // 网易云复制里混进一首 QQ 的歌：不调 QQ，也不从本地"我喜欢"删
  const result = await index.removeFromPlatformLiked('netease', '1', [wySong(1), txSong('mid1')])
  assert.deepEqual(result.done.map(song => song.id), ['wy_1'])
  assert.deepEqual([result.skipped, result.failed], [[], []])
  assert.deepEqual(calls.localRemove, [['love', ['wy_1'], false, { platformSync: false }]])
  // 全是别的平台的歌：什么都不做
  const only = loadMain({ love: [txSong('mid1')] })
  assert.deepEqual(await only.index.removeFromPlatformLiked('netease', '1', [txSong('mid1')]), { done: [], skipped: [], failed: [] })
  assert.deepEqual([only.calls.platform, only.calls.localRemove, only.calls.sent], [[], [], []])
})

test('removeFromPlatformLiked rejects KuGou outright', async() => {
  const { index, calls } = loadMain({ love: [wySong(1)] })
  await assert.rejects(index.removeFromPlatformLiked('kugou', '7', [{ ...wySong(1), source: 'kg', id: 'kg_1' }]), /not supported/)
  assert.deepEqual([calls.platform, calls.localRemove, calls.sent], [[], [], []])
})

test('a successful Liked songs sync tells the main window to refresh that platform liked copy', async() => {
  const { index, calls } = loadMain({ platformSongs: [1] })
  await index.likedSync.added([wySong(5)])
  assert.deepEqual(calls.platform, [['playlists'], ['like', '5']])
  assert.deepEqual(calls.sent, [['platform_liked_changed', 'netease']])
})

test('platform_liked_remove passes the copy account to removeFromPlatformLiked and rejects bad requests, including KuGou', async() => {
  const handlers = new Map()
  const removed = []
  const register = loadTsModule(path.join(root, 'src/main/modules/winMain/rendererEvent/platformLiked.ts'), {
    '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: { platform_liked_remove: 'platform_liked_remove' } },
    '@common/mainIpc': { mainHandle: (name, handler) => { handlers.set(name, handler) } },
    '@main/modules/platformLiked': {
      removeFromPlatformLiked: async(provider, accountKey, songs) => {
        removed.push([provider, accountKey, songs.map(song => song.id)])
        return { done: songs, skipped: [], failed: [] }
      },
    },
  }).default
  register()
  const handle = params => handlers.get('platform_liked_remove')({ params })
  const result = await handle({ provider: 'netease', accountKey: '1', songs: [wySong(1)] })
  assert.deepEqual(removed, [['netease', '1', ['wy_1']]])
  assert.deepEqual(result.done.map(song => song.id), ['wy_1'])
  // 拒绝的请求不进 removeFromPlatformLiked，所以不会弹报错框
  for (const params of [
    { provider: 'netease', accountKey: '1', songs: 'x' },
    { provider: 'netease', songs: [wySong(1)] },
    { provider: 'netease', accountKey: '', songs: [wySong(1)] },
    { provider: 'kugou', accountKey: '7', songs: [wySong(1)] },
    null,
  ]) await assert.rejects(handle(params))
  assert.equal(removed.length, 1)
  assert.match(read('src/main/modules/winMain/rendererEvent/index.ts'), /platformLiked\(\)/)
  assert.match(read('src/common/ipcNames.ts'), /platform_liked_remove: 'platform_liked_remove'/)
})
