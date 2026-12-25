const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { createRenderer, createSSRApp, defineComponent, h, nextTick, ref } = require('vue')
const { renderToString } = require('@vue/server-renderer')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { registerSongList, useI18n } = require('../scripts/test-utils/song-list-components')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '..')
const artworkPath = path.join(root, 'src/renderer/components/common/TrackArtwork/index.vue')
const titleCellPath = path.join(root, 'src/renderer/components/material/MusicTitleCell.vue')
const onlineListPath = path.join(root, 'src/renderer/components/material/OnlineList/index.vue')
const musicListPath = path.join(root, 'src/renderer/views/List/MusicList/index.vue')
const recentPlayPath = path.join(root, 'src/renderer/views/RecentPlay/index.vue')

const music = (id, picUrl = null, source = 'wy') => ({
  id,
  name: `Song ${id}`,
  singer: 'Artist',
  source,
  interval: '03:20',
  meta: { songId: id, albumName: 'Album', picUrl },
})

const getInitialArtworkUrl = musicInfo => {
  const picUrl = musicInfo?.meta.picUrl
  return picUrl && !picUrl.startsWith('webdav:') ? picUrl : null
}

const getArtworkIdentity = musicInfo => musicInfo ? `${musicInfo.source}:${musicInfo.id}` : ''

const SvgIcon = {
  inheritAttrs: false,
  setup(_, { attrs }) {
    return () => h('svg', attrs)
  },
}

const styleProxy = new Proxy({}, { get: (_, property) => String(property) })

const createSessionStub = () => ({
  peek: getInitialArtworkUrl,
  resolve: async musicInfo => getInitialArtworkUrl(musicInfo),
  fail() {},
})

const loadArtwork = (session = createSessionStub(), vueTools = require('vue')) => {
  return loadVueSfc(artworkPath, {
    '@common/utils/vueTools': vueTools,
    '@renderer/utils/coverThumbnail': loadTsModule(path.join(root, 'src/renderer/utils/coverThumbnail.ts')),
    './artworkSession': { artworkSession: session, getArtworkIdentity, getInitialArtworkUrl },
  }).default
}

const configureApp = (app, Artwork = loadArtwork()) => {
  app.component('SvgIcon', SvgIcon)
  app.component('CommonTrackArtwork', Artwork)
  app.config.globalProperties.$style = styleProxy
  return app
}

const renderArtwork = async props => {
  const Artwork = loadArtwork()
  const app = configureApp(createSSRApp({ render: () => h(Artwork, props) }), Artwork)
  return renderToString(app)
}

const renderTitleCell = async(props, slots = {}) => {
  const Artwork = loadArtwork()
  const TitleCell = loadVueSfc(titleCellPath).default
  const app = configureApp(createSSRApp({ render: () => h(TitleCell, props, slots) }), Artwork)
  app.component('MaterialMusicTitleCell', TitleCell)
  return renderToString(app)
}

const createOnlineListHarness = async(actionButtonsVisible, options = {}) => {
  const item = {
    ...music('online'),
    name: 'Online Song',
    singer: 'Online Artist',
    interval: '04:05',
    meta: {
      songId: 'online',
      albumName: 'Online Album',
      picUrl: 'online.jpg',
      _qualitys: options.qualitys ?? { flac24bit: true },
    },
  }
  const observed = {
    adds: [],
    clickIndexes: [],
    contextMenus: [],
    downloads: [],
    playNext: [],
    plays: [],
    rows: [],
    titleCells: [],
  }
  const value = initialValue => ref(initialValue)
  const noop = () => {}
  const OnlineList = loadVueSfc(onlineListPath, {
    '@common/utils/electron': { clipboardWriteText: noop },
    '@renderer/store/utils': {
      canOpenPrimaryDownload: () => true,
      canStartPlayback: () => true,
    },
    '@common/utils/vueTools': require('vue'),
    './useList': () => ({
      selectedList: value([]),
      listItemHeight: value(52),
      artworkSize: value(36),
      handleSelectData: index => observed.clickIndexes.push(index),
      removeAllSelect: noop,
    }),
    './useMenu': () => ({
      menus: value([]),
      menuLocation: value({ x: 0, y: 0 }),
      isShowItemMenu: value(false),
      showMenu: (event, musicInfo, index) => observed.contextMenus.push({ event, musicInfo, index }),
      menuClick: noop,
    }),
    './usePlay': () => ({
      handlePlayMusic: (...args) => observed.plays.push(args),
      handlePlayMusicLater: noop,
      handlePlayMusicNext: (...args) => observed.playNext.push(args),
      doubleClickPlay: noop,
    }),
    './useLocateCurrent': loadTsModule(path.join(root, 'src/renderer/components/material/OnlineList/useLocateCurrent.ts'), {
      '@common/utils/vueTools': require('vue'),
      '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
      '@renderer/store/player/state': {
        playInfo: { playerListId: '', playerPlayIndex: -1 },
        playMusicInfo: { musicInfo: options.currentSong ? item : null },
      },
      '@renderer/store/list/state': { tempListMeta: { id: '' } },
    }).default,
    './useMusicDownload': () => ({
      isShowDownload: value(false),
      isShowDownloadMultiple: value(false),
      selectedDownloadMusicInfo: value(null),
      handleShowDownloadModal: (...args) => observed.downloads.push(args),
    }),
    './useMusicAdd': () => ({
      isShowListAdd: value(false),
      isShowListAddMultiple: value(false),
      selectedAddMusicInfo: value(null),
      handleShowMusicAddModal: (...args) => observed.adds.push(args),
    }),
    './useMusicActions': () => ({
      handleSearch: noop,
      handleOpenMusicDetail: noop,
      handleDislikeMusic: noop,
    }),
    '@renderer/store/setting': {
      appSetting: {
        'list.actionButtonsVisible': actionButtonsVisible,
        'download.enable': options.download ?? true,
      },
    },
    '@renderer/store/player/state': {
      playInfo: { playerListId: '', playerPlayIndex: -1 },
      playMusicInfo: { musicInfo: null },
    },
    '@renderer/store/list/state': { tempListMeta: { id: '' } },
    '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
  }).default

  const VirtualizedList = defineComponent({
    props: { list: { type: Array, required: true } },
    setup(props, { slots }) {
      return () => {
        const renderedRow = props.list.length
          ? slots.default?.({ item: props.list[0], index: 0 })
          : null
        const row = Array.isArray(renderedRow) ? renderedRow[0] : renderedRow
        if (row) observed.rows.push(row)
        return h('div', { class: 'virtualized-list' }, [slots.header?.(), slots.columns?.(), row, slots.footer?.()])
      }
    },
  })
  const TitleCell = defineComponent({
    props: {
      musicInfo: { type: Object, default: null },
      title: { type: String, required: true },
      artist: { type: String, required: true },
      artworkSize: { type: Number, required: true },
    },
    setup(props, { slots }) {
      return () => {
        observed.titleCells.push({
          musicInfo: props.musicInfo,
          title: props.title,
          artist: props.artist,
          artworkSize: props.artworkSize,
        })
        return h('div', { class: 'title-cell' }, [
          h('span', { class: 'title' }, props.title),
          h('span', { class: 'artist' }, props.artist),
          slots.default?.(),
        ])
      }
    },
  })
  const EmptyStub = defineComponent({ setup: () => () => h('div') })
  const app = createSSRApp({
    render: () => h(OnlineList, {
      list: options.noItem ? [] : [item],
      page: 1,
      limit: 30,
      total: options.noItem ? 0 : 1,
      noItem: options.noItem ?? '',
      sourceTag: true,
      listContextId: 'playlist',
    }, options.scrollHeader
      ? { header: () => h('section', { class: 'playlist-header-marker' }, 'Playlist Header') }
      : {}),
  })
  app.config.globalProperties.$style = styleProxy
  app.config.globalProperties.$t = key => key
  app.component('BaseVirtualizedList', VirtualizedList)
  app.component('MaterialMusicTitleCell', TitleCell)
  registerSongList(app)
  app.component('MaterialPagination', EmptyStub)
  app.component('CommonListAddModal', EmptyStub)
  app.component('CommonListAddMultipleModal', EmptyStub)
  app.component('CommonDownloadModal', EmptyStub)
  app.component('CommonDownloadMultipleModal', EmptyStub)
  app.component('BaseMenu', EmptyStub)
  app.component('SvgIcon', SvgIcon)

  const previousWindow = global.window
  global.window = { app_event: { on() {}, off() {} }, i18n: { t: key => key } }
  try {
    const html = await renderToString(app)
    return { html, item, observed }
  } finally { global.window = previousWindow }
}

const createMusicListHarness = async(actionButtonsVisible, options = {}) => {
  const item = {
    ...music('saved'),
    name: 'Saved Song',
    singer: 'Saved Artist',
    interval: '05:06',
    meta: {
      songId: 'saved',
      albumName: 'Saved Album',
      picUrl: 'saved.jpg',
      _qualitys: options.qualitys,
    },
  }
  const observed = {
    adds: [],
    clickIndexes: [],
    contextMenus: [],
    doubleClickIndexes: [],
    downloads: [],
    footerRenders: 0,
    headerRenders: 0,
    playNext: [],
    rows: [],
    titleCells: [],
    virtualListAttrs: [],
  }
  const value = initialValue => ref(initialValue)
  const noop = () => {}
  const EmptyStub = defineComponent({ setup: () => () => h('div') })
  const vueTools = {
    ...require('vue'),
    ref: initialValue => ref(initialValue === -1 ? 0 : initialValue),
  }
  const PlaylistProfileHeader = loadVueSfc(path.join(root, 'src/renderer/views/List/MusicList/components/PlaylistProfileHeader.vue'), {
    '@common/utils/vueTools': require('vue'),
    '@renderer/plugins/i18n': { useI18n },
  }).default
  const musicListUtils = loadTsModule(path.join(root, 'src/renderer/views/List/MusicList/utils.ts'), {
    '@common/utils/common': { encodePath: path => path },
  })
  const MusicList = loadVueSfc(musicListPath, {
    '@common/utils/electron': { clipboardWriteText: noop },
    '@common/utils/vueTools': vueTools,
    '@renderer/components/common/TrackArtwork/artworkSession': {
      artworkSession: {
        peek: musicInfo => musicInfo?.meta?.picUrl ?? undefined,
        resolve: async() => null,
      },
    },
    '@renderer/store/platformPlaylists/action': {
      getPlatformPlaylistFailure: noop,
      retryPlatformUserPlaylistGroup: async() => {},
    },
    '@renderer/store/utils': {
      canOpenPrimaryDownload: () => true,
      canStartPlayback: () => false,
    },
    './components/PlaylistProfileHeader.vue': PlaylistProfileHeader,
    './components/SearchList.vue': EmptyStub,
    './components/MusicSortModal.vue': EmptyStub,
    './components/MusicToggleModal.vue': EmptyStub,
    './components/ListProfileEditModal.vue': EmptyStub,
    './utils': musicListUtils,
    './useListInfo': () => ({
      rightClickSelectedIndex: value(-1),
      selectedIndex: value(0),
      dom_listContent: value(null),
      listRef: value(null),
      list: value(options.empty ? [] : [item]),
      playerInfo: value({ isPlayList: true, playIndex: 0 }),
      setSelectedIndex: noop,
      isShowSource: value(true),
      excludeListIds: value(['userlist_test']),
    }),
    './useList': () => ({
      selectedList: value([item]),
      listItemHeight: value(52),
      artworkSize: value(36),
      handleSelectData: index => observed.clickIndexes.push(index),
      removeAllSelect: noop,
    }),
    './useMenu': () => ({
      menus: value([]),
      menuLocation: value({ x: 0, y: 0 }),
      isShowItemMenu: value(false),
      showMenu: (event, musicInfo, index) => observed.contextMenus.push({ event, musicInfo, index }),
      menuClick: noop,
    }),
    './usePlay': () => ({
      handlePlayMusic: noop,
      handlePlayMusicLater: noop,
      handlePlayMusicNext: (...args) => observed.playNext.push(args),
      doubleClickPlay: index => observed.doubleClickIndexes.push(index),
    }),
    './useMusicDownload': () => ({
      isShowDownload: value(false),
      isShowDownloadMultiple: value(false),
      selectedDownloadMusicInfo: value(null),
      handleShowDownloadModal: (...args) => observed.downloads.push(args),
    }),
    './useMusicAdd': () => ({
      isShowListAdd: value(false),
      isMove: value(false),
      isShowListAddMultiple: value(false),
      isMoveMultiple: value(false),
      selectedAddMusicInfo: value(null),
      handleShowMusicAddModal: (...args) => observed.adds.push(args),
      handleShowMusicMoveModal: noop,
    }),
    './useSort': () => ({
      isShowMusicSortModal: value(false),
      selectedNum: value(0),
      selectedSortMusicInfo: value(null),
      handleShowSortModal: noop,
      sortMusic: noop,
    }),
    './useMusicToggle': () => ({
      handleShowMusicToggleModal: noop,
      isShowMusicToggleModal: value(false),
      selectedToggleMusicInfo: value(null),
      toggleSource: noop,
    }),
    './useMusicActions': () => ({
      handleSearch: noop,
      handleOpenMusicDetail: noop,
      handleCopyName: noop,
      handleDislikeMusic: noop,
      handleRemoveMusic: noop,
    }),
    './useSearch': () => ({
      isShowSearchBar: value(false),
      searchList: value([]),
      handleMusicSearchAction: noop,
    }),
    './useListScroll': () => ({
      saveListPosition: noop,
      restoreScroll: async() => {},
      scrollToListIndex: async() => {},
    }),
    '@renderer/store/setting': {
      appSetting: {
        'list.actionButtonsVisible': actionButtonsVisible,
        'download.enable': options.download ?? true,
        'list.playlistProfileScale': 85,
      },
    },
    '@renderer/store/list/state': {
      userLists: [{ id: 'userlist_test', name: 'Saved Songs' }],
      loveList: { id: 'love', name: 'Love' },
    },
    '@renderer/store/list/action': { updateUserList: async() => {} },
    '@renderer/store/list/group': { requestUserListMenu: noop },
    '@renderer/store/player/state': { isPlay: value(false), playInfo: { playerListId: null }, playMusicInfo: { musicInfo: null } },
    '@renderer/utils/data': {
      getListUpdateInfo: async() => ({}),
      setUserListProfile: async() => {},
    },
    '@renderer/core/player': { playList: noop, togglePlay: noop },
    '@common/constants': { LIST_IDS: { LOVE: 'love' } },
  }).default

  const VirtualizedList = defineComponent({
    inheritAttrs: false,
    props: { list: { type: Array, required: true } },
    setup(props, { attrs, slots }) {
      return () => {
        observed.virtualListAttrs.push({ ...attrs })
        const header = slots.header?.()
        const columns = slots.columns?.()
        if (header) observed.headerRenders++
        const rows = props.list.map((rowItem, index) => {
          const renderedRow = slots.default?.({ item: rowItem, index })
          const row = Array.isArray(renderedRow) ? renderedRow[0] : renderedRow
          if (row) observed.rows.push(row)
          return row
        })
        const footer = slots.footer?.()
        if (footer) observed.footerRenders++
        return h('div', { class: 'virtualized-list' }, [header, columns, ...rows, footer])
      }
    },
  })
  const TitleCell = defineComponent({
    props: {
      musicInfo: { type: Object, default: null },
      title: { type: String, required: true },
      artist: { type: String, required: true },
      artworkSize: { type: Number, required: true },
    },
    setup(props, { slots }) {
      return () => {
        observed.titleCells.push({
          musicInfo: props.musicInfo,
          title: props.title,
          artist: props.artist,
          artworkSize: props.artworkSize,
        })
        return h('div', { class: 'title-cell' }, [
          h('span', { class: 'title' }, props.title),
          h('span', { class: 'artist' }, props.artist),
          slots.default?.(),
        ])
      }
    },
  })
  const app = createSSRApp({ render: () => h(MusicList, { listId: 'userlist_test' }) })
  app.component('BaseBtn', EmptyStub)
  app.config.globalProperties.$style = new Proxy({}, { get: (_, property) => `music-list-${String(property)}` })
  app.config.globalProperties.$t = key => key
  app.component('BaseVirtualizedList', VirtualizedList)
  app.component('MaterialMusicTitleCell', TitleCell)
  registerSongList(app)
  app.component('CommonListAddModal', EmptyStub)
  app.component('CommonListAddMultipleModal', EmptyStub)
  app.component('CommonDownloadModal', EmptyStub)
  app.component('CommonDownloadMultipleModal', EmptyStub)
  app.component('BaseMenu', EmptyStub)
  app.component('SvgIcon', SvgIcon)

  const previousWindow = global.window
  global.window = { app_event: { on() {}, off() {} }, i18n: { t: key => key } }
  try {
    const html = await renderToString(app)
    return { html, item, observed }
  } finally { global.window = previousWindow }
}

const createRecentPlayHarness = async(options = {}) => {
  const { actionButtonsVisible = false } = options
  const playablePayload = {
    ...music('history-playable', 'history.jpg', 'tx'),
    name: 'Resolved Song Name',
    singer: 'Resolved Artist',
    interval: '04:32',
    meta: {
      songId: 'history-playable',
      albumName: 'History Album',
      picUrl: 'history.jpg',
      _qualitys: options.qualitys ?? { flac24bit: true },
    },
  }
  const playableRecord = {
    id: 'history-record',
    source: 'tx',
    sourceTrackId: 'history-playable',
    name: 'Recorded Song Name',
    singer: 'Recorded Artist',
    durationMs: 272000,
    playablePayload,
  }
  const unavailableRecord = {
    id: 'history-unavailable',
    source: 'wy',
    sourceTrackId: 'history-unavailable',
    name: 'Unavailable Song Name',
    singer: '',
    durationMs: 125000,
    playablePayload: null,
  }
  const observed = {
    playCalls: [],
    queued: [],
    rows: [],
    titleCells: [],
    virtualListAttrs: [],
  }
  let performanceTime = 900
  const originalWindow = global.window
  global.window = { performance: { now: () => performanceTime += 100 } }

  try {
    const vueTools = {
      ...require('vue'),
      ref: initialValue => ref(initialValue === -1 ? 0 : initialValue),
    }
    const RecentPlay = loadVueSfc(recentPlayPath, {
      '@common/utils/vueTools': vueTools,
      '@common/utils/common': { formatPlayTime2: seconds => `formatted-${seconds}` },
      '@root/lang': { useI18n: () => key => key },
      '@renderer/core/player': {
        playMusicByInfo: (...args) => observed.playCalls.push(args),
      },
      '@common/constants': { LIST_IDS: { PLAY_LATER: null } },
      '@renderer/store/player/action': { addTempPlayList: songs => observed.queued.push(songs) },
      '@renderer/store/player/state': {
        playMusicInfo: { musicInfo: playablePayload },
      },
      '@renderer/store/recentPlay/action': { RECENT_PLAY_LIMIT: 500 },
      '@renderer/store/recentPlay/state': {
        recentPlayList: [playableRecord, unavailableRecord],
      },
      '@renderer/store/setting': {
        appSetting: { 'common.sourceNameType': 'name', 'list.actionButtonsVisible': actionButtonsVisible },
      },
      '@renderer/components/material/useMusicRowMetrics': {
        useMusicRowMetrics: () => ({
          listItemHeight: ref(60),
          artworkSize: ref(44),
        }),
      },
    }).default

    const VirtualizedList = defineComponent({
      inheritAttrs: false,
      props: {
        list: { type: Array, required: true },
        itemHeight: { type: Number, required: true },
      },
      setup(props, { attrs, slots }) {
        return () => {
          observed.virtualListAttrs.push({ ...attrs, itemHeight: props.itemHeight })
          const rows = props.list.map((item, index) => {
            const renderedRow = slots.default?.({ item, index })
            const row = Array.isArray(renderedRow) ? renderedRow[0] : renderedRow
            if (row) observed.rows.push(row)
            return row
          })
          return h('div', { class: 'virtualized-list' }, rows)
        }
      },
    })
    const TitleCell = defineComponent({
      props: {
        musicInfo: { type: Object, default: null },
        title: { type: String, required: true },
        artist: { type: String, required: true },
        artworkSize: { type: Number, required: true },
      },
      setup(props, { slots }) {
        return () => {
          observed.titleCells.push({
            musicInfo: props.musicInfo,
            title: props.title,
            artist: props.artist,
            artworkSize: props.artworkSize,
          })
          return h('div', { class: 'title-cell' }, [
            h('span', { class: 'title' }, props.title),
            h('span', { class: 'artist' }, props.artist),
            slots.default?.(),
          ])
        }
      },
    })
    const EmptyStub = defineComponent({ setup: () => () => h('div') })
    const app = createSSRApp({ render: () => h(RecentPlay) })
    app.config.globalProperties.$style = new Proxy({}, { get: (_, property) => `recent-${String(property)}` })
    app.config.globalProperties.$t = key => key
    app.component('BaseVirtualizedList', VirtualizedList)
    app.component('MaterialMusicTitleCell', TitleCell)
    app.component('SvgIcon', SvgIcon)
    registerSongList(app)
    app.component('CommonListAddModal', EmptyStub)

    const html = await renderToString(app)
    observed.rows[0].props.onClick()
    observed.rows[0].props.onClick()
    observed.rows[1].props.onClick()
    observed.rows[1].props.onClick()
    for (const row of observed.rows) row.props.onAction('playNext')
    return { html, observed, playablePayload, playableRecord, unavailableRecord }
  } finally {
    global.window = originalWindow
  }
}

const countRenderedText = (html, expected) => {
  const renderedText = html.replace(/<[^>]+>/g, '')
  return renderedText.split(expected).length - 1
}

const badges = html => [...html.matchAll(/class="no-select badge badge-theme-(\w+)"[^>]*>([^<]*)</g)].map(match => [match[1], match[2]])
const rowButtons = html => [...html.matchAll(/class="icon-btn (?:[\w-]+-)?button"[^>]*aria-label="([^"]+)"/g)].map(match => match[1])

const assertOnlineListMode = async(actionButtonsVisible) => {
  const { html, item, observed } = await createOnlineListHarness(actionButtonsVisible)

  assert.match(html, />music_title</)
  assert.doesNotMatch(html, />music_singer</)
  assert.deepEqual(observed.titleCells, [{
    musicInfo: item,
    title: 'Online Song',
    artist: 'Online Artist',
    artworkSize: 36,
  }])
  assert.match(html, /class="title"[^>]*>Online Song</)
  assert.match(html, /class="artist"[^>]*>Online Artist</)
  assert.deepEqual(badges(html), [['tertiary', 'wy'], ['primary', 'tag__lossless_24bit']])
  assert.equal(countRenderedText(html, 'Online Album'), 1)
  assert.equal(countRenderedText(html, '04:05'), 1)
  assert.deepEqual(rowButtons(html), actionButtonsVisible
    ? ['list__favorite', 'list__play_next', 'list__add_to', 'list__download', 'list__more']
    : [])

  const { props } = observed.rows.at(-1)
  const contextMenuEvent = {}
  props.onClick({})
  assert.deepEqual(observed.clickIndexes, [0])
  props.onContextmenu(contextMenuEvent)
  assert.deepEqual(observed.contextMenus, [{ event: contextMenuEvent, musicInfo: item, index: 0 }])
  assertRowActions(props, observed, item)
  props.onPlay()
  assert.deepEqual(observed.plays, [[0, true]])
}

// The buttons of a row are for this song, even while others are selected.
const assertRowActions = (props, observed, item) => {
  const position = { pageX: 640, pageY: 216 }
  for (const action of ['playNext', 'listAdd', 'download', 'more']) props.onAction(action, position)
  assert.deepEqual(observed.playNext, [[0, true]])
  assert.deepEqual(observed.adds, [[0, true]])
  assert.deepEqual(observed.downloads, [[0, true]])
  assert.deepEqual(observed.contextMenus.at(-1), { event: position, musicInfo: item, index: 0 })
}

const assertMusicListMode = async(actionButtonsVisible) => {
  const { html, item, observed } = await createMusicListHarness(actionButtonsVisible)

  assert.match(html, />music_title</)
  assert.doesNotMatch(html, />music_singer</)
  assert.deepEqual(observed.titleCells, [{
    musicInfo: item,
    title: 'Saved Song',
    artist: 'Saved Artist',
    artworkSize: 36,
  }])
  assert.match(html, /class="title"[^>]*>Saved Song</)
  assert.match(html, /class="artist"[^>]*>Saved Artist</)
  assert.deepEqual(badges(html), [['tertiary', 'wy']])
  assert.equal(countRenderedText(html, 'Saved Album'), 1)
  assert.equal(countRenderedText(html, '05:06'), 1)
  assert.deepEqual(rowButtons(html), actionButtonsVisible
    ? ['list__favorite', 'list__play_next', 'list__add_to', 'list__download', 'list__more']
    : [])

  const rowClass = html.match(/class="(song-columns music-list-row[^"]*)"/)[1].split(' ')
  assert.deepEqual(rowClass.slice(2).sort(), ['playing', 'selected', 'highlighted', 'located', 'unplayable']
    .map(name => `music-list-${name}`).sort())

  const { props } = observed.rows.at(-1)
  const contextMenuEvent = {}
  props.onClick({})
  assert.deepEqual(observed.clickIndexes, [0])
  assert.deepEqual(observed.doubleClickIndexes, [0])
  props.onContextmenu(contextMenuEvent)
  assert.deepEqual(observed.contextMenus, [{ event: contextMenuEvent, musicInfo: item, index: 0 }])
  assertRowActions(props, observed, item)

  const virtualListAttrs = observed.virtualListAttrs.at(-1)
  assert.equal(typeof virtualListAttrs.onScroll, 'function')
  assert.equal(typeof virtualListAttrs.onContextmenuCapture, 'function')
}

const createLifecycleHarness = () => {
  let mounted
  let beforeUnmount
  let propChanged
  const vueTools = {
    ref: value => ({ value }),
    watch: (_, callback) => { propChanged = callback },
    onMounted: callback => { mounted = callback },
    onBeforeUnmount: callback => { beforeUnmount = callback },
  }
  return {
    vueTools,
    mount: () => mounted(),
    unmount: () => beforeUnmount(),
    changeMusic: musicInfo => propChanged(musicInfo),
  }
}

const setupArtwork = (props, session) => {
  const lifecycle = createLifecycleHarness()
  const Artwork = loadArtwork(session, lifecycle.vueTools)
  const bindings = Artwork.setup(props, { expose() {} })
  bindings.root.value = {}
  return { bindings, lifecycle }
}

const mountArtwork = (initialMusicInfo, session) => {
  const createNode = (type, text = '') => ({ type, text, children: [], parent: null, props: {}, dataset: {} })
  const renderer = createRenderer({
    patchProp(node, key, _, value) {
      node.props[key] = value
      if (key.startsWith('data-')) {
        const datasetKey = key.slice(5).replace(/-([a-z])/g, (__, char) => char.toUpperCase())
        node.dataset[datasetKey] = value
      }
    },
    insert(node, parent, anchor) {
      node.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(node)
      else parent.children.splice(index, 0, node)
    },
    remove(node) {
      if (!node.parent) return
      const index = node.parent.children.indexOf(node)
      if (index > -1) node.parent.children.splice(index, 1)
      node.parent = null
    },
    createElement: type => createNode(type),
    createText: text => createNode('#text', text),
    createComment: text => createNode('#comment', text),
    setText: (node, text) => { node.text = text },
    setElementText: (node, text) => { node.children = [createNode('#text', text)] },
    parentNode: node => node.parent,
    nextSibling(node) {
      if (!node.parent) return null
      return node.parent.children[node.parent.children.indexOf(node) + 1] ?? null
    },
    querySelector: () => null,
    setScopeId() {},
    insertStaticContent(content, parent, anchor) {
      const node = createNode('#static', content)
      this.insert(node, parent, anchor)
      return [node, node]
    },
  })
  const Artwork = loadArtwork(session)
  const musicInfo = ref(initialMusicInfo)
  const app = renderer.createApp({ render: () => h(Artwork, { musicInfo: musicInfo.value, size: 44 }) })
  app.component('SvgIcon', SvgIcon)
  app.config.globalProperties.$style = styleProxy
  const container = createNode('#root')
  app.mount(container)
  return {
    image: () => container.children[0].children[0],
    setMusic: value => { musicInfo.value = value },
    unmount: () => app.unmount(),
  }
}

const setupSharedArtworkInstances = (propsList, session) => {
  const mounted = []
  const beforeUnmount = []
  const propChanged = []
  const vueTools = {
    ref: value => ({ value }),
    watch: (_, callback) => { propChanged.push(callback) },
    onMounted: callback => { mounted.push(callback) },
    onBeforeUnmount: callback => { beforeUnmount.push(callback) },
  }
  const Artwork = loadArtwork(session, vueTools)
  const instances = propsList.map((props, index) => {
    const bindings = Artwork.setup(props, { expose() {} })
    bindings.root.value = { id: props.musicInfo.id }
    return {
      bindings,
      props,
      mount: () => mounted[index](),
      unmount: () => beforeUnmount[index](),
      changeMusic: musicInfo => propChanged[index](musicInfo),
    }
  })
  return { Artwork, instances }
}

test('title cell renders artwork, a badge-bearing title line, and a muted artist line', async() => {
  const html = await renderTitleCell({
    musicInfo: music('1', 'cover.jpg'),
    title: 'A very good song',
    artist: 'The Artist',
    artworkSize: 44,
  }, { default: () => h('span', { class: 'badge' }, 'HQ') })

  assert.match(html, /<img[^>]+src="cover\.jpg"/)
  assert.match(html, />A very good song</)
  assert.match(html, />The Artist</)
  assert.match(html, />HQ</)
})

test('a row loads a small version of its cover and remembers the cover it stands for', async() => {
  const picUrl = 'https://p1.music.126.net/a==/1.jpg'
  const html = await renderArtwork({ musicInfo: music('1', picUrl), size: 44 })
  assert.match(html, / src="https:\/\/p1\.music\.126\.net\/a==\/1\.jpg\?param=150y150"/)
  assert.ok(html.includes(` data-artwork-url="${picUrl}"`))
})

test('artwork renders a stable placeholder when no track is available', async() => {
  const html = await renderArtwork({ musicInfo: null, size: 44 })

  assert.doesNotMatch(html, /<img/)
  assert.match(html, /aria-hidden="true"/)
  assert.match(html, /width:44px;height:44px/)
})

test('intersection gates missing artwork resolution but not a stored cover', async t => {
  const originalIntersectionObserver = global.IntersectionObserver
  let observerCallback
  global.IntersectionObserver = class {
    constructor(callback) { observerCallback = callback }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  t.after(() => { global.IntersectionObserver = originalIntersectionObserver })

  let missingCalls = 0
  const missing = setupArtwork({ musicInfo: music('2'), size: 44 }, {
    peek: () => undefined,
    resolve: async() => { missingCalls++; return 'resolved.jpg' },
    fail() {},
  })
  missing.lifecycle.mount()
  assert.equal(missingCalls, 0)
  observerCallback([{ target: missing.bindings.root.value, isIntersecting: true }])
  await Promise.resolve()
  assert.equal(missingCalls, 1)
  assert.equal(missing.bindings.artworkUrl.value, 'resolved.jpg')

  let storedCalls = 0
  const stored = setupArtwork({ musicInfo: music('3', 'stored.jpg'), size: 44 }, {
    peek: () => 'stored.jpg',
    resolve: async() => { storedCalls++; return 'stored.jpg' },
    fail() {},
  })
  stored.lifecycle.mount()
  assert.equal(stored.bindings.artworkUrl.value, 'stored.jpg')
  observerCallback([{ target: stored.bindings.root.value, isIntersecting: true }])
  await Promise.resolve()
  assert.equal(storedCalls, 0)
})

test('late artwork results cannot repaint a reused or unmounted row', async t => {
  const originalIntersectionObserver = global.IntersectionObserver
  let observerCallback
  global.IntersectionObserver = class {
    constructor(callback) { observerCallback = callback }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  t.after(() => { global.IntersectionObserver = originalIntersectionObserver })

  const releases = new Map()
  const session = {
    peek: () => undefined,
    resolve: track => new Promise(resolve => { releases.set(track.id, resolve) }),
    fail() {},
  }
  const props = { musicInfo: music('4'), size: 44 }
  const { bindings, lifecycle } = setupArtwork(props, session)
  lifecycle.mount()
  observerCallback([{ target: bindings.root.value, isIntersecting: true }])

  props.musicInfo = music('5')
  lifecycle.changeMusic(props.musicInfo)
  observerCallback([{ target: bindings.root.value, isIntersecting: true }])
  releases.get('5')('new.jpg')
  await Promise.resolve()
  assert.equal(bindings.artworkUrl.value, 'new.jpg')
  releases.get('4')('stale.jpg')
  await Promise.resolve()
  assert.equal(bindings.artworkUrl.value, 'new.jpg')

  props.musicInfo = music('6')
  lifecycle.changeMusic(props.musicInfo)
  observerCallback([{ target: bindings.root.value, isIntersecting: true }])
  lifecycle.unmount()
  releases.get('6')('unmounted.jpg')
  await Promise.resolve()
  assert.equal(bindings.artworkUrl.value, null)
})

test('a queued intersection callback cannot start artwork resolution after unmount', async t => {
  const originalIntersectionObserver = global.IntersectionObserver
  let observerCallback
  global.IntersectionObserver = class {
    constructor(callback) { observerCallback = callback }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  t.after(() => { global.IntersectionObserver = originalIntersectionObserver })

  let resolveCalls = 0
  const { bindings, lifecycle } = setupArtwork({ musicInfo: music('7'), size: 44 }, {
    peek: () => undefined,
    resolve: async() => { resolveCalls++; return 'late.jpg' },
    fail() {},
  })
  lifecycle.mount()
  lifecycle.unmount()

  observerCallback([{ target: bindings.root.value, isIntersecting: true }])
  await Promise.resolve()

  assert.equal(resolveCalls, 0)
  assert.equal(bindings.artworkUrl.value, null)
})

test('unresolved artwork instances share one observer and unobserve visible targets before resolving', async t => {
  const originalIntersectionObserver = global.IntersectionObserver
  const callbacks = []
  const events = []
  let constructorCalls = 0
  global.IntersectionObserver = class {
    constructor(callback) {
      constructorCalls++
      callbacks.push(callback)
    }

    observe(target) { events.push(`observe:${target.id}`) }
    unobserve(target) { events.push(`unobserve:${target.id}`) }
    disconnect() { events.push('disconnect') }
  }
  t.after(() => { global.IntersectionObserver = originalIntersectionObserver })

  const session = {
    peek: () => undefined,
    resolve: async musicInfo => {
      events.push(`resolve:${musicInfo.id}`)
      return `${musicInfo.id}.jpg`
    },
    fail() {},
  }
  const { instances } = setupSharedArtworkInstances([
    { musicInfo: music('shared-a'), size: 44 },
    { musicInfo: music('shared-b'), size: 44 },
  ], session)

  instances.forEach(instance => instance.mount())
  assert.equal(constructorCalls, 1)
  assert.deepEqual(events, ['observe:shared-a', 'observe:shared-b'])

  callbacks[0]([{ target: instances[0].bindings.root.value, isIntersecting: true }])
  await Promise.resolve()
  assert.deepEqual(events.slice(2), ['unobserve:shared-a', 'resolve:shared-a'])
  assert.equal(instances[0].bindings.artworkUrl.value, 'shared-a.jpg')
})

test('artwork observation skips settled outcomes and unregisters targets on reuse and unmount', () => {
  const originalIntersectionObserver = global.IntersectionObserver
  const observed = []
  const unobserved = []
  let disconnectCalls = 0
  global.IntersectionObserver = class {
    observe(target) { observed.push(target.id) }
    unobserve(target) { unobserved.push(target.id) }
    disconnect() { disconnectCalls++ }
  }

  try {
    const outcomes = new Map([
      ['stored', 'stored.jpg'],
      ['cached-success', 'cached.jpg'],
      ['cached-failure', null],
    ])
    const session = {
      peek: musicInfo => outcomes.has(musicInfo.id) ? outcomes.get(musicInfo.id) : undefined,
      resolve: async() => null,
      fail() {},
    }
    const { instances } = setupSharedArtworkInstances([
      { musicInfo: music('stored', 'stored.jpg'), size: 44 },
      { musicInfo: music('cached-success'), size: 44 },
      { musicInfo: music('cached-failure'), size: 44 },
      { musicInfo: music('reuse'), size: 44 },
      { musicInfo: music('unmount'), size: 44 },
    ], session)

    instances.forEach(instance => instance.mount())
    assert.deepEqual(observed, ['reuse', 'unmount'])

    instances[3].props.musicInfo = music('stored', 'stored.jpg')
    instances[3].changeMusic(instances[3].props.musicInfo)
    assert.deepEqual(unobserved, ['reuse'])
    assert.equal(disconnectCalls, 0)

    instances[4].unmount()
    assert.deepEqual(unobserved, ['reuse', 'unmount'])
    assert.equal(disconnectCalls, 1)
  } finally {
    global.IntersectionObserver = originalIntersectionObserver
  }
})

test('unresolved artwork resolves immediately when IntersectionObserver is unavailable', async t => {
  const originalIntersectionObserver = global.IntersectionObserver
  delete global.IntersectionObserver
  t.after(() => { global.IntersectionObserver = originalIntersectionObserver })

  let resolveCalls = 0
  const { bindings, lifecycle } = setupArtwork({ musicInfo: music('no-observer'), size: 44 }, {
    peek: () => undefined,
    resolve: async() => { resolveCalls++; return 'immediate.jpg' },
    fail() {},
  })

  lifecycle.mount()
  await Promise.resolve()
  assert.equal(resolveCalls, 1)
  assert.equal(bindings.artworkUrl.value, 'immediate.jpg')
})

test('native image errors ignore stale rendered nodes and fail the current identity and URL', async t => {
  const trackA = music('error-a', 'a.jpg')
  const trackB = music('error-b', 'b.jpg')
  const failed = []
  const resolved = []
  const session = {
    peek: getInitialArtworkUrl,
    resolve: async musicInfo => {
      resolved.push(musicInfo)
      return getInitialArtworkUrl(musicInfo)
    },
    fail: (musicInfo, url) => failed.push({ musicInfo, url }),
  }
  const mounted = mountArtwork(trackA, session)
  t.after(() => mounted.unmount())
  const imageA = mounted.image()

  mounted.setMusic(trackB)
  await nextTick()
  const imageB = mounted.image()

  await imageA.props.onError({ currentTarget: imageA })
  assert.equal(mounted.image().props.src, 'b.jpg')
  assert.deepEqual(resolved, [])
  assert.deepEqual(failed, [])

  await imageB.props.onError({ currentTarget: imageB })
  await nextTick()
  assert.equal(mounted.image().type, 'svg')
  assert.deepEqual(resolved, [trackB])
  assert.deepEqual(failed, [{ musicInfo: trackB, url: 'b.jpg' }])
})

test('OnlineList renders artwork title cells and preserves interactive rows with action buttons', async() => {
  await assertOnlineListMode(true)
})

test('OnlineList renders artwork title cells and preserves interactive rows without action buttons', async() => {
  await assertOnlineListMode(false)
})

for (const actionButtonsVisible of [true, false]) {
  test(`OnlineList exposes an accessible locate button with action buttons ${actionButtonsVisible}`, async() => {
    const { html } = await createOnlineListHarness(actionButtonsVisible, { currentSong: true })
    assert.match(html, /aria-label="list__locate_current"/)
    assert.match(html, /name="ui-locate"/)
    const { html: idleHtml } = await createOnlineListHarness(actionButtonsVisible)
    assert.doesNotMatch(idleHtml, /aria-label="list__locate_current"/)
  })
}

test('OnlineList puts opted-in playlist and column headers before rows in one scroll area', async() => {
  const { html } = await createOnlineListHarness(true, { scrollHeader: true })
  const scrollStart = html.indexOf('class="virtualized-list"')
  const playlistHeader = html.indexOf('Playlist Header')
  const columnHeader = html.indexOf('music_title')
  const songRow = html.indexOf('Online Song')

  assert.ok(scrollStart > -1)
  assert.ok(scrollStart < playlistHeader)
  assert.ok(playlistHeader < columnHeader)
  assert.ok(columnHeader < songRow)
})

test('OnlineList keeps column headers outside scrolling for existing callers', async() => {
  const { html } = await createOnlineListHarness(true)

  assert.ok(html.indexOf('music_title') < html.indexOf('class="virtualized-list"'))
})

test('OnlineList keeps an opted-in header above its empty message', async() => {
  const { html } = await createOnlineListHarness(true, {
    scrollHeader: true,
    noItem: 'No songs',
  })
  const scrollStart = html.indexOf('class="virtualized-list"')
  const playlistHeader = html.indexOf('Playlist Header')
  const emptyMessage = html.indexOf('No songs')

  assert.ok(scrollStart > -1)
  assert.ok(scrollStart < playlistHeader)
  assert.ok(playlistHeader < emptyMessage)
  assert.equal(html.includes('Online Song'), false)
})

test('My Lists renders artwork title cells and preserves interactive rows with action buttons', async() => {
  await assertMusicListMode(true)
})

test('My Lists renders artwork title cells and preserves interactive rows without action buttons', async() => {
  await assertMusicListMode(false)
})

for (const actionButtonsVisible of [true, false]) {
  test(`My Lists puts its profile and column header before rows in one scroll area (${actionButtonsVisible ? 'actions' : 'no actions'})`, async() => {
    const { html, observed } = await createMusicListHarness(actionButtonsVisible)
    const scrollStart = html.indexOf('class="virtualized-list"')
    const profileTitle = html.indexOf('Saved Songs')
    const columnHeader = html.indexOf('music_title')
    const songRow = html.indexOf('>Saved Song<')

    assert.ok(scrollStart > -1)
    assert.ok(scrollStart < profileTitle)
    assert.ok(profileTitle < columnHeader)
    assert.ok(columnHeader < songRow)
    assert.equal(observed.headerRenders, 1)
    assert.equal(observed.footerRenders, 1)
  })
}

test('My Lists keeps profile and headings above its empty message in the same scroll area', async() => {
  const { html, observed } = await createMusicListHarness(true, { empty: true })
  const scrollStart = html.indexOf('class="virtualized-list"')
  const profileTitle = html.indexOf('Saved Songs')
  const columnHeader = html.indexOf('music_title')
  const emptyMessage = html.indexOf('no_item')

  assert.ok(scrollStart > -1)
  assert.ok(scrollStart < profileTitle)
  assert.ok(profileTitle < columnHeader)
  assert.ok(columnHeader < emptyMessage)
  assert.equal(html.includes('>Saved Song<'), false)
  assert.equal(observed.headerRenders, 1)
  assert.equal(observed.footerRenders, 1)
  assert.equal(observed.rows.length, 0)
})

test('all song rows show just the best available premium quality even when Hi-Res is also present', async() => {
  const { html: online } = await createOnlineListHarness(false, { qualitys: { master: {}, atmos: {}, flac24bit: {} } })
  const { html: saved } = await createMusicListHarness(true, { qualitys: { atmos: {}, flac24bit: {} } })
  const { html: history } = await createRecentPlayHarness({ qualitys: { atmos_plus: {}, atmos: {}, flac24bit: {} } })
  assert.deepEqual(online.match(/tag__\w+/g), ['tag__master'])
  assert.deepEqual(saved.match(/tag__\w+/g), ['tag__atmos'])
  assert.deepEqual(history.match(/tag__\w+/g), ['tag__atmos_plus'])
})

test('download buttons are left out of the rows while downloading is switched off', async() => {
  for (const createHarness of [createOnlineListHarness, createMusicListHarness]) {
    const { html } = await createHarness(true, { download: false })
    assert.deepEqual(rowButtons(html), ['list__favorite', 'list__play_next', 'list__add_to', 'list__more'])
  }
})

test('Recent Play renders history records through artwork title cells and preserves row behavior', async() => {
  const { html, observed, playablePayload } = await createRecentPlayHarness({ actionButtonsVisible: true })

  assert.match(html, />music_title</)
  assert.match(html, />list__source</)
  assert.doesNotMatch(html, />music_singer</)
  assert.deepEqual(observed.titleCells, [
    {
      musicInfo: playablePayload,
      title: 'Recorded Song Name',
      artist: 'Recorded Artist',
      artworkSize: 44,
    },
    {
      musicInfo: null,
      title: 'Unavailable Song Name',
      artist: '--/--',
      artworkSize: 44,
    },
  ])
  assert.deepEqual(badges(html), [['primary', 'tag__lossless_24bit']])
  assert.equal(countRenderedText(html, 'History Album'), 1)
  assert.equal(countRenderedText(html, '--/--'), 2)
  assert.equal(countRenderedText(html, '04:32'), 1)
  assert.equal(countRenderedText(html, 'formatted-125'), 1)
  assert.equal(countRenderedText(html, 'source_tx'), 1)
  assert.equal(countRenderedText(html, 'source_wy'), 1)
  assert.equal(observed.virtualListAttrs.at(-1).itemHeight, 60)

  const rowClasses = [...html.matchAll(/class="(song-columns recent-row[^"]*)"/g)].map(match => match[1])
  assert.match(rowClasses[0], /recent-playing/)
  assert.match(rowClasses[1], /recent-unplayable/)
  assert.deepEqual(observed.playCalls, [[playablePayload, {
    listId: null,
    isTempPlay: true,
    clearTempList: false,
  }]])
  assert.deepEqual(observed.queued, [[{ listId: null, musicInfo: playablePayload, isTop: true }]])

  // Nothing can be done with a song whose data is gone.
  assert.deepEqual(rowButtons(html), [...'12'].flatMap(() => ['list__favorite', 'list__play_next', 'list__add_to']))
  const unavailableRow = html.slice(html.lastIndexOf('song-columns recent-row'))
  assert.equal((unavailableRow.match(/<button/g) ?? []).length, 4)
  assert.equal((unavailableRow.match(/<button[^>]* disabled/g) ?? []).length, 4)
  assert.doesNotMatch(html.slice(0, html.lastIndexOf('song-columns recent-row')), /<button[^>]* disabled/)
})
