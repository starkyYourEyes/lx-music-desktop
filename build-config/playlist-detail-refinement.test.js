const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { createSSRApp, defineComponent, h, reactive, ref } = require('vue')
const { renderToString } = require('@vue/server-renderer')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')

const root = path.resolve(__dirname, '..')
const qualityBadge = loadTsModule(path.join(root, 'src/renderer/components/material/musicQualityBadge.ts'))
const utilsPath = path.join(root, 'src/renderer/views/List/MusicList/utils.ts')
const headerPath = path.join(root, 'src/renderer/views/List/MusicList/components/PlaylistProfileHeader.vue')
const musicListPath = path.join(root, 'src/renderer/views/List/MusicList/index.vue')
const editModalPath = path.join(root, 'src/renderer/views/List/MusicList/components/ListProfileEditModal.vue')
const searchListPath = path.join(root, 'src/renderer/views/List/MusicList/components/SearchList.vue')

const utils = loadTsModule(utilsPath, {
  '@common/utils/common': { encodePath: value => value },
})

test('playlist detail utils normalize covers, badges, multi-token filtering, and centered scroll offsets', () => {
  assert.equal(utils.buildCoverUrl('https://example.com/a.jpg'), 'https://example.com/a.jpg')
  assert.equal(utils.buildCoverUrl('file:///tmp/a.jpg'), 'file:///tmp/a.jpg')
  assert.equal(utils.buildCoverUrl('data:image/png;base64,abc'), 'data:image/png;base64,abc')
  assert.equal(utils.buildCoverUrl('/home/user/cover.png'), 'file:////home/user/cover.png')
  assert.equal(utils.buildCoverUrl('webdav:/music/track.flac'), '')
  assert.equal(utils.buildCoverUrl(''), '')

  assert.deepEqual(qualityBadge.getMusicQualityBadge({ meta: { _qualitys: { flac24bit: {} } } }), {
    key: 'tag__lossless_24bit',
    variant: 'primary',
  })
  assert.deepEqual(qualityBadge.getMusicQualityBadge({ meta: { _qualitys: { flac: {} } } }), {
    key: 'tag__lossless',
    variant: 'primary',
  })
  assert.deepEqual(qualityBadge.getMusicQualityBadge({ meta: { _qualitys: { '320k': {} } } }), {
    key: 'tag__high_quality',
    variant: 'secondary',
  })
  assert.equal(qualityBadge.getMusicQualityBadge({ meta: {} }), null)

  const tracks = [
    { id: '1', name: 'Who Says', singer: 'Selena Gomez', meta: { albumName: 'For You' } },
    { id: '2', name: 'Bye-Bye Lover', singer: '高桥千春', meta: { albumName: 'Bye-Bye Lover' } },
    { id: '3', name: 'A LETTER', singer: 'Cyua', meta: { albumName: 'Gundam UC' } },
  ]
  const filtered = utils.filterPlaylistTracks(tracks, 'selena for')
  assert.deepEqual(filtered.map(entry => ({ id: entry.item.id, originalIndex: entry.originalIndex })), [
    { id: '1', originalIndex: 0 },
  ])
  const filteredSecond = utils.filterPlaylistTracks(tracks, 'gundam')
  assert.deepEqual(filteredSecond.map(entry => ({ id: entry.item.id, originalIndex: entry.originalIndex })), [
    { id: '3', originalIndex: 2 },
  ])

  assert.deepEqual(utils.parsePlatformPlaylistIdentity('platform:netease:123:created:456'), {
    provider: 'netease',
    kind: 'created',
  })
  assert.equal(utils.parsePlatformPlaylistIdentity('userlist_1'), null)

  assert.equal(utils.calculateCenteredScrollOffset(600, 52), -274)
  assert.equal(utils.calculateCenteredScrollOffset(0, 52), -150)
})

test('PlaylistProfileHeader omits empty descriptions, renders shuffle/filter/sync warning, and falls back on broken cover', async() => {
  const Header = loadVueSfc(headerPath, {
    '@common/utils/vueTools': require('vue'),
  }).default
  const SvgIcon = defineComponent({
    props: { name: { type: String, required: true } },
    setup(props) { return () => h('svg', { 'data-icon': props.name }) },
  })
  const renderHeader = async(props) => {
    const app = createSSRApp({ render: () => h(Header, props) })
    app.config.globalProperties.$style = new Proxy({}, { get: (_, prop) => `hdr-${String(prop)}` })
    app.config.globalProperties.$t = key => key
    app.component('SvgIcon', SvgIcon)
    return renderToString(app)
  }

  const htmlWithoutDesc = await renderHeader({
    title: '我喜欢',
    coverUrl: 'https://example.com/cover.jpg',
    songCount: 10,
    matchedCount: 10,
    createdTime: '',
    description: '',
    canEditProfile: false,
    filterText: '',
    platformProviderLabel: '网易云音乐',
    platformFailure: { name: '我喜欢', message: 'sync timeout', sourceListId: '123' },
  })
  assert.doesNotMatch(htmlWithoutDesc, /hdr-profileDesc/)
  assert.match(htmlWithoutDesc, /list_profile__play_all/)
  assert.match(htmlWithoutDesc, /list_profile__shuffle_play/)
  assert.match(htmlWithoutDesc, /list_profile__filter_placeholder/)
  assert.match(htmlWithoutDesc, /hdr-platformBadge[^>]*>网易云音乐</)
  assert.match(htmlWithoutDesc, /sync timeout/)
  assert.match(htmlWithoutDesc, /platform_playlist__retry/)

  const htmlWithDesc = await renderHeader({
    title: 'Custom',
    coverUrl: '',
    songCount: 2,
    matchedCount: 1,
    createdTime: '2026/1/1',
    description: 'My description',
    canEditProfile: true,
    filterText: 'abc',
  })
  assert.match(htmlWithDesc, /hdr-profileDesc[^>]*>My description</)
  assert.match(htmlWithDesc, /list_profile__filter_count/)
  assert.match(htmlWithDesc, /#icon-musicFolder/)
})

test('MusicList keeps favorites title aligned with sidebar, reacts to actionButtonsVisible, resolves cover, and renders quality badges', async() => {
  const EmptyStub = defineComponent({ setup: () => () => h('div') })
  const PlaylistProfileHeader = loadVueSfc(headerPath, {
    '@common/utils/vueTools': require('vue'),
  }).default
  const appSetting = reactive({
    'list.actionButtonsVisible': false,
    'list.playlistProfileScale': 85,
    'common.sourceNameType': 'real',
    'download.enable': true,
  })
  const song = {
    id: 'wy_1',
    name: 'Who Says',
    singer: 'Selena Gomez',
    source: 'wy',
    interval: '03:15',
    meta: {
      songId: '1',
      albumName: 'For You',
      picUrl: null,
      _qualitys: { flac: { size: '25M' } },
    },
  }
  const playCalls = []
  const modeCalls = []
  let resolveArtwork
  const artworkPromise = new Promise(resolve => { resolveArtwork = resolve })

  const MusicList = loadVueSfc(musicListPath, {
    '@common/utils/electron': { clipboardWriteText() {} },
    '@common/utils/vueTools': require('vue'),
    '@renderer/components/common/TrackArtwork/artworkSession': {
      artworkSession: {
        peek: () => undefined,
        resolve: () => artworkPromise,
      },
    },
    '@renderer/store/platformPlaylists/action': {
      getPlatformPlaylistFailure: () => undefined,
      retryPlatformUserPlaylistGroup: async() => {},
    },
    '@renderer/store/utils': {
      canOpenPrimaryDownload: () => true,
      canStartPlayback: () => true,
    },
    './components/PlaylistProfileHeader.vue': PlaylistProfileHeader,
    './components/SearchList.vue': EmptyStub,
    './components/MusicSortModal.vue': EmptyStub,
    './components/MusicToggleModal.vue': EmptyStub,
    './components/ListProfileEditModal.vue': EmptyStub,
    './utils': utils,
    '@renderer/components/material/musicQualityBadge': qualityBadge,
    './useListInfo': () => ({
      rightClickSelectedIndex: ref(-1),
      selectedIndex: ref(-1),
      dom_listContent: ref(null),
      listRef: ref(null),
      list: ref([song]),
      playerInfo: ref({ isPlayList: false, playIndex: -1 }),
      setSelectedIndex() {},
      isShowSource: ref(true),
      excludeListIds: ref(['love']),
    }),
    './useList': () => ({
      selectedList: ref([]),
      selectedIdSet: ref(new Set()),
      listItemHeight: ref(52),
      artworkSize: ref(36),
      handleSelectData() {},
      removeAllSelect() {},
    }),
    './useMenu': () => ({
      menus: ref([]),
      menuLocation: ref({ x: 0, y: 0 }),
      isShowItemMenu: ref(false),
      showMenu() {},
      menuClick() {},
    }),
    './usePlay': () => ({
      handlePlayMusic() {},
      handlePlayMusicLater() {},
      doubleClickPlay() {},
    }),
    './useMusicDownload': () => ({
      isShowDownload: ref(false),
      isShowDownloadMultiple: ref(false),
      selectedDownloadMusicInfo: ref(null),
      handleShowDownloadModal() {},
    }),
    './useMusicAdd': () => ({
      isShowListAdd: ref(false),
      isMove: ref(false),
      isShowListAddMultiple: ref(false),
      isMoveMultiple: ref(false),
      selectedAddMusicInfo: ref(null),
      handleShowMusicAddModal() {},
      handleShowMusicMoveModal() {},
    }),
    './useSort': () => ({
      isShowMusicSortModal: ref(false),
      selectedNum: ref(0),
      selectedSortMusicInfo: ref(null),
      handleShowSortModal() {},
      sortMusic() {},
    }),
    './useMusicToggle': () => ({
      handleShowMusicToggleModal() {},
      isShowMusicToggleModal: ref(false),
      selectedToggleMusicInfo: ref(null),
      toggleSource() {},
    }),
    './useMusicActions': () => ({
      handleSearch() {},
      handleOpenMusicDetail() {},
      handleCopyName() {},
      handleDislikeMusic() {},
      handleRemoveMusic() {},
    }),
    './useSearch': () => ({
      isShowSearchBar: ref(false),
      searchList: ref([]),
      handleMusicSearchAction() {},
    }),
    './useListScroll': () => ({
      saveListPosition() {},
      scheduleSaveListPosition() {},
      restoreScroll: async() => {},
      scrollToListIndex: async() => {},
    }),
    '@renderer/store/setting': {
      appSetting,
      setTogglePlayMode: mode => modeCalls.push(mode),
    },
    '@renderer/store/list/state': {
      userLists: [],
      loveList: { id: 'love', name: 'list__name_love' },
    },
    '@renderer/store/list/action': { updateUserList: async() => {} },
    '@renderer/utils/data': {
      getListUpdateInfo: async() => ({}),
      setUserListProfile: async() => {},
    },
    '@renderer/core/player': {
      playList: (listId, index) => playCalls.push({ listId, index }),
    },
    '@common/constants': { LIST_IDS: { LOVE: 'love', WEBDAV: 'webdav' } },
  }).default

  const previousWindow = global.window
  global.window = {
    app_event: { on() {}, off() {} },
    i18n: {
      t: key => ({
        sidebar_favorites: '我喜欢',
        source_wy: '网易',
      }[key] ?? key),
    },
  }
  try {
    const setupState = MusicList.setup({ listId: 'love' }, { emit() {} })
    assert.equal(setupState.listTitle.value, '我喜欢')
    assert.equal(setupState.actionButtonsVisible.value, false)
    appSetting['list.actionButtonsVisible'] = true
    assert.equal(setupState.actionButtonsVisible.value, true)

    resolveArtwork('https://cdn.example.com/resolved.jpg')
    await artworkPromise
    await Promise.resolve()
    assert.equal(setupState.listCover.value, 'https://cdn.example.com/resolved.jpg')

    setupState.handleShufflePlay()
    assert.deepEqual(modeCalls, ['random'])
    assert.deepEqual(playCalls, [{ listId: 'love', index: 0 }])

    const badge = setupState.getMusicQualityBadge(song)
    assert.equal(badge.key, 'tag__lossless')
  } finally {
    global.window = previousWindow
  }
})

test('ListProfileEditModal preserves remote cover URLs in preview', () => {
  const Modal = loadVueSfc(editModalPath, {
    '@common/utils/vueTools': require('vue'),
    '@renderer/utils/ipc': { showSelectDialog: async() => ({ canceled: true, filePaths: [] }) },
    '../utils': utils,
  }).default

  const props = reactive({
    visible: false,
    listInfo: { id: 'userlist_1', name: 'Test' },
    profile: { description: 'Desc', coverUrl: 'https://cdn.example.com/cover.jpg' },
  })
  const state = Modal.setup(props, { emit() {} })
  props.visible = true
  // Wait a microtask for watcher flush
  return Promise.resolve().then(() => {
    assert.equal(state.coverPreview.value, 'https://cdn.example.com/cover.jpg')
  })
})

test('SearchList uses item.id as key and falls back to localized placeholder', async() => {
  const fs = require('node:fs')
  const source = fs.readFileSync(searchListPath, 'utf8')
  assert.match(source, /:key="item\.id"/)
  assert.doesNotMatch(source, /:key="item\.songmid"/)
  assert.match(source, /placeholder \|\| \$t\('list_profile__filter_placeholder'\)/)
})
