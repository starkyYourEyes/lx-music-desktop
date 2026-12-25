const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { createSSRApp, defineComponent, h, nextTick, reactive, ref } = require('vue')
const { renderToString } = require('@vue/server-renderer')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const { registerSongList } = require('../scripts/test-utils/song-list-components')

const root = path.resolve(__dirname, '..')
const qualityBadge = loadTsModule(path.join(root, 'src/renderer/components/material/musicQualityBadge.ts'))
const utilsPath = path.join(root, 'src/renderer/views/List/MusicList/utils.ts')
const headerPath = path.join(root, 'src/renderer/views/List/MusicList/components/PlaylistProfileHeader.vue')
const musicListPath = path.join(root, 'src/renderer/views/List/MusicList/index.vue')
const editModalPath = path.join(root, 'src/renderer/views/List/MusicList/components/ListProfileEditModal.vue')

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

test('the length of a playlist is the sum of its songs, and is left out when too many lengths are unknown', () => {
  const songs = intervals => intervals.map(interval => ({ interval }))
  assert.equal(utils.sumDuration([]), 0)
  assert.equal(utils.sumDuration(songs(['03:20', '04:10'])), 450)
  assert.equal(utils.sumDuration(songs(['1:02:03'])), 3723)
  // One song in five without a length counts as an average one.
  assert.equal(utils.sumDuration(songs(['04:00', '04:00', null, '02:00', '02:00'])), 900)
  assert.equal(utils.sumDuration(songs(['04:00', '04:00', '', '--/--', '02:00'])), 0)
  assert.equal(utils.sumDuration(songs(['00:00', null])), 0)
})

const loadHeader = (t = key => key) => loadVueSfc(headerPath, {
  '@common/utils/vueTools': require('vue'),
  '@renderer/plugins/i18n': { useI18n: () => t },
}, { whitespace: 'preserve' }).default
const headerProps = {
  title: '我喜欢',
  coverUrl: 'https://example.com/cover.jpg',
  songCount: 10,
  matchedCount: 10,
  duration: 0,
  createdTime: '',
  description: '',
  canEditProfile: false,
  playState: 'none',
  filterText: '',
}

test('PlaylistProfileHeader omits empty descriptions, renders shuffle/filter/sync warning, and falls back on broken cover', async() => {
  const Header = loadHeader()
  const renderHeader = async(props) => {
    const app = createSSRApp({ render: () => h(Header, { ...headerProps, ...props }) })
    app.config.globalProperties.$style = new Proxy({}, { get: (_, prop) => `hdr-${String(prop)}` })
    app.config.globalProperties.$t = key => key
    registerSongList(app)
    app.component('SvgIcon', { props: ['name'], setup: props => () => h('svg', { 'data-icon': props.name }) })
    return renderToString(app)
  }

  const htmlWithoutDesc = await renderHeader({
    platformProviderLabel: '网易云音乐',
    platformFailure: { name: '我喜欢', message: 'sync timeout', sourceListId: '123' },
  })
  assert.doesNotMatch(htmlWithoutDesc, /hdr-description/)
  assert.doesNotMatch(htmlWithoutDesc, /list_profile__edit_title/)
  assert.match(htmlWithoutDesc, /list_profile__play_all/)
  assert.match(htmlWithoutDesc, /list_profile__shuffle_play/)
  assert.match(htmlWithoutDesc, /list_profile__filter_placeholder/)
  assert.match(htmlWithoutDesc, /hdr-platform"[^>]*>网易云音乐</)
  assert.match(htmlWithoutDesc, /sync timeout/)
  assert.match(htmlWithoutDesc, /platform_playlist__retry/)
  assert.match(htmlWithoutDesc, /<img[^>]+src="https:\/\/example\.com\/cover\.jpg"/)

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
  assert.match(htmlWithDesc, /hdr-description"[^>]*>My description</)
  assert.match(htmlWithDesc, /list_profile__edit_title/)
  assert.match(htmlWithDesc, /list_profile__filter_count/)
  assert.match(htmlWithDesc, /data-icon="ui-music-folder"/)
  assert.doesNotMatch(htmlWithDesc, /<img/)
})

const mountHeader = (props = {}, t = undefined) => {
  const state = reactive({ ...headerProps, ...props })
  const events = []
  const Header = loadHeader(t)
  const on = name => value => { events.push(value === undefined ? name : [name, value]) }
  const page = mountNodes({
    setup: () => () => h(Header, {
      ...state,
      onPlayAll: on('play'),
      onShufflePlay: on('shuffle'),
      onMenu: on('menu'),
      'onUpdate:filterText': value => { events.push(['filter', value]); state.filterText = value },
    }),
  }, {}, app => {
    registerSongList(app)
    app.component('SvgIcon', { props: ['name'], setup: props => () => h('svg', { icon: props.name }) })
  })
  return { ...page, state, events, button: label => page.root.find(node => node.type == 'button' && (node.label == label || node.textContent.includes(label))) }
}

test('the header says how many songs there are and how long they take, without a gap before the comma', async t => {
  const texts = {
    list_profile__separator: () => '，',
    list_profile__song_count: ({ count }) => `${count} 首`,
    list_profile__filter_count: ({ matched, total }) => `匹配 ${matched} / ${total} 首`,
    list_profile__total_hours: ({ hours, minutes }) => `约 ${hours} 小时 ${minutes} 分钟`,
    list_profile__total_minutes: ({ minutes }) => `约 ${minutes} 分钟`,
    list_profile__created_at: ({ date }) => `${date} 创建`,
  }
  const page = mountHeader({ duration: 11580 }, (key, values) => texts[key]?.(values) ?? key)
  t.after(page.unmount)
  const facts = () => page.root.find(node => node.hasClass('meta')).textContent.trim()
  assert.equal(facts(), '10 首，约 3 小时 13 分钟')
  Object.assign(page.state, { duration: 150, createdTime: '2026/1/1' })
  await nextTick()
  assert.equal(facts(), '10 首，约 3 分钟，2026/1/1 创建')
  Object.assign(page.state, { duration: 0, createdTime: '', filterText: '夜', matchedCount: 4 })
  await nextTick()
  assert.equal(facts(), '匹配 4 / 10 首')
})

test('the record is out and the main button pauses while the player has this playlist on', async t => {
  const page = mountHeader()
  t.after(page.unmount)
  const sleeve = page.root.find(node => node.hasClass('sleeve'))
  assert.equal(sleeve.hasClass('out'), false)
  page.button('list_profile__play_all').fire('click')
  page.button('list_profile__shuffle_play').fire('click')
  assert.deepEqual(page.events, ['play', 'shuffle'])

  page.state.playState = 'playing'
  await nextTick()
  assert.equal(sleeve.hasClass('out'), true)
  assert.equal(page.button('player__pause').find(node => node.type == 'svg').props.icon, 'ui-pause')
  // Every song has been taken out of the list while one of them is still playing.
  Object.assign(page.state, { playState: 'paused', songCount: 0 })
  await nextTick()
  assert.equal(sleeve.hasClass('out'), true)
  assert.equal(page.button('list_profile__resume').props.disabled, false)
  page.state.playState = 'none'
  await nextTick()
  assert.equal(page.button('list_profile__play_all').props.disabled, true)
})

test('the menu of the playlist opens below its button, once the click is over', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = mountHeader()
  t.after(page.unmount)
  const button = page.button('list_profile__menu')
  button.rect = { left: 300, bottom: 180 }
  button.fire('click')
  assert.deepEqual(page.events, [])
  t.mock.timers.runAll()
  assert.deepEqual(page.events, [['menu', { x: 300, y: 184 }]])
})

test('escape first empties the filter and then leaves it', async t => {
  const page = mountHeader({ filterText: '夜' })
  t.after(page.unmount)
  const input = page.root.find(node => node.type == 'input')
  let blurs = 0
  input.blur = () => { blurs++ }
  input.fire('keydown', { key: 'Escape' })
  assert.deepEqual(page.events, [['filter', '']])
  await nextTick()
  assert.equal(blurs, 0)
  input.fire('keydown', { key: 'Escape' })
  assert.equal(blurs, 1)
})

test('MusicList keeps favorites title aligned with sidebar, reacts to actionButtonsVisible, resolves cover, and plays or pauses its songs', async() => {
  const EmptyStub = defineComponent({ setup: () => () => h('div') })
  const PlaylistProfileHeader = loadHeader()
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
  const menuRequests = []
  const isPlay = ref(true)
  const playInfo = reactive({ playerListId: 'userlist_1' })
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
    '@renderer/store/list/group': { requestUserListMenu: (id, position) => menuRequests.push([id, position]) },
    '@renderer/store/player/state': { isPlay, playInfo, playMusicInfo: { musicInfo: song } },
    '@renderer/core/player': {
      playList: (listId, index) => playCalls.push({ listId, index }),
      togglePlay: () => playCalls.push('toggle'),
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

    // Another playlist is on: the button starts this one. Then it pauses and goes on, wherever the player is in it.
    assert.equal(setupState.playState.value, 'none')
    setupState.handlePlayAll()
    playInfo.playerListId = 'love'
    assert.equal(setupState.playState.value, 'playing')
    setupState.handlePlayAll()
    isPlay.value = false
    assert.equal(setupState.playState.value, 'paused')
    setupState.handlePlayAll()
    assert.deepEqual(playCalls.slice(1), [{ listId: 'love', index: 0 }, 'toggle', 'toggle'])

    assert.equal(setupState.totalDuration.value, 195)
    setupState.handleShowListMenu({ x: 300, y: 184 })
    assert.deepEqual(menuRequests, [['love', { x: 300, y: 184 }]])
  } finally {
    global.window = previousWindow
  }
})

// Catches batch actions reaching songs the filter hides, such as removing a whole playlist after selecting its three results.
test('selecting in a filtered playlist never includes hidden songs, and a new filter starts over', async() => {
  const vue = require('vue')
  const songs = ['Rain 1', 'Sun', 'Rain 2', 'Wind', 'Snow', 'Rain 3'].map((name, index) => ({
    id: `wy_${index}`, name, singer: 'Singer', source: 'wy', interval: '03:00', meta: { songId: String(index), albumName: 'Album' },
  }))
  const EmptyStub = defineComponent({ inheritAttrs: false, setup: () => () => null })
  const listRef = ref(null)
  const keys = {}
  const played = []
  const removed = []
  let filterBy
  // Values and handlers of the composables that play no part in selecting.
  const unused = () => new Proxy({}, { get: (_, name) => /^(is|menu|selected|searchList)/.test(name) ? ref(null) : () => {} })
  const MusicList = loadVueSfc(musicListPath, {
    vue: { ...vue, Transition: (_, { slots }) => slots.default?.() },
    '@common/utils/electron': { clipboardWriteText() {} },
    '@common/utils/vueTools': vue,
    '@renderer/components/common/TrackArtwork/artworkSession': {},
    '@renderer/store/platformPlaylists/action': { getPlatformPlaylistFailure: () => undefined },
    '@renderer/store/utils': { canOpenPrimaryDownload: () => true, canStartPlayback: () => true },
    './components/PlaylistProfileHeader.vue': {
      inheritAttrs: false,
      setup(_, { attrs }) {
        filterBy = attrs['onUpdate:filterText']
        return () => null
      },
    },
    './components/SearchList.vue': EmptyStub,
    './components/MusicSortModal.vue': EmptyStub,
    './components/MusicToggleModal.vue': EmptyStub,
    './components/ListProfileEditModal.vue': EmptyStub,
    './utils': utils,
    './useListInfo': () => ({
      rightClickSelectedIndex: ref(-1),
      selectedIndex: ref(-1),
      dom_listContent: ref(null),
      listRef,
      list: vue.shallowRef(songs),
      playerInfo: ref({ isPlayList: false, playIndex: -1 }),
      setSelectedIndex() {},
      isShowSource: ref(false),
      excludeListIds: ref([]),
    }),
    './useList': loadTsModule(path.join(path.dirname(musicListPath), 'useList.js'), {
      '@common/utils/vueTools': vue,
      '@renderer/components/material/useMusicRowMetrics': { useMusicRowMetrics: () => ({ listItemHeight: ref(52), artworkSize: ref(36) }) },
    }),
    './useMusicActions': loadTsModule(path.join(path.dirname(musicListPath), 'useMusicActions.js'), {
      '@common/utils/vueRouter': { useRouter: () => ({}) },
      '@renderer/utils/musicSdk': {},
      '@common/utils/electron': {},
      '@renderer/plugins/Dialog': { dialog: { confirm: async() => true } },
      '@renderer/plugins/i18n': { useI18n: () => key => key },
      '@renderer/store/list/action': { removeListMusics: ({ ids }) => { removed.push(ids) } },
      '@renderer/store/setting': {},
      '@renderer/utils/index': {},
      '@renderer/core/dislikeList': {},
      '@renderer/core/player': {},
      '@renderer/store/player/state': {},
    }),
    './usePlay': () => ({ handlePlayMusic() {}, handlePlayMusicLater() {}, handlePlayMusicNext() {}, doubleClickPlay: index => { played.push(index) } }),
    './useMenu': unused,
    './useMusicDownload': unused,
    './useMusicAdd': unused,
    './useSort': unused,
    './useMusicToggle': unused,
    './useSearch': unused,
    './useListScroll': unused,
    '@renderer/store/setting': { appSetting: reactive({ 'list.actionButtonsVisible': false }) },
    '@renderer/store/list/state': { userLists: [], loveList: { id: 'love' } },
    '@renderer/store/list/action': {},
    '@renderer/store/list/group': {},
    '@renderer/store/player/state': { isPlay: ref(false), playInfo: {}, playMusicInfo: {} },
    '@renderer/utils/data': { getListUpdateInfo: async() => ({}) },
    '@renderer/core/player': {},
    '@common/constants': { LIST_IDS: { LOVE: 'love', WEBDAV: 'webdav' } },
  }).default

  const previousWindow = global.window
  const previousDocument = global.document
  global.window = {
    app_event: { on() {}, off() {} },
    key_event: { on(name, handler) { keys[name] = handler }, off() {} },
    i18n: { t: key => key },
  }
  let page
  // The rows count from one in the whole playlist, also while a filter hides some of its songs.
  const rows = () => page.root.findAll(node => node.hasClass('row'))
  try {
    page = mountNodes(MusicList, { listId: 'love' }, app => {
      registerSongList(app)
      for (const name of [
        'MaterialMusicTitleCell', 'CommonListAddModal', 'CommonListAddMultipleModal',
        'CommonDownloadModal', 'CommonDownloadMultipleModal', 'BaseMenu', 'BaseBtn', 'SvgIcon',
      ]) app.component(name, EmptyStub)
      app.component('BaseVirtualizedList', {
        props: ['list'],
        setup: (props, { slots }) => () => h('div', [slots.header(), props.list.map((item, index) => slots.default({ item, index }))]),
      })
    })
    global.document = { get activeElement() { return listRef.value.$el } }
    const selected = () => page.instance.selectedList.map(song => song.name)
    const click = (row, key) => {
      if (key) keys[`key_${key}_down`]()
      rows()[row].fire('click')
      if (key) keys[`key_${key}_up`]()
    }

    filterBy('rain')
    await vue.nextTick()
    assert.deepEqual(rows().map(row => row.find(node => node.hasClass('song-col-index')).textContent.trim()), ['1', '3', '6'])
    keys['key_mod+a_down']({ event: { target: { tagName: 'DIV' }, preventDefault() {} } })
    assert.deepEqual(selected(), ['Rain 1', 'Rain 2', 'Rain 3'])
    page.instance.handleBatchRemove()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(removed, [['wy_0', 'wy_2', 'wy_5']])

    click(2, 'shift')
    click(1, 'shift')
    assert.deepEqual(selected(), ['Rain 3', 'Rain 2'])
    // Playing by double click still needs the position in the whole playlist.
    assert.deepEqual(played, [5, 2])

    filterBy('w')
    await vue.nextTick()
    assert.equal(rows().length, 2)
    assert.deepEqual(selected(), [])
    click(0, 'mod')
    assert.deepEqual(selected(), ['Wind'])
    filterBy('')
    await vue.nextTick()
    assert.equal(rows().length, 6)
    assert.deepEqual(selected(), [])
  } finally {
    page?.unmount()
    global.window = previousWindow
    global.document = previousDocument
  }
})

test('ListProfileEditModal preserves remote cover URLs in preview', () => {
  const Modal = loadVueSfc(editModalPath, {
    '@common/utils/vueTools': require('vue'),
    '@renderer/utils/ipc': { showSelectDialog: async() => ({ canceled: true, filePaths: [] }) },
    '@renderer/utils/errorMessage': { getErrorMessage: error => error.message },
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
