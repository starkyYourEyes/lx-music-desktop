const path = require('node:path')
const vue = require('vue')
const loadTsModule = require('./load-ts-module')
const { loadVueSfc } = require('./load-vue-sfc')
const { loadCoverImage } = require('./cover-image')
const { mountNodes } = require('./mount-nodes')
const { createPlayer, registerSongList, useI18n } = require('./song-list-components')

const renderer = path.resolve(__dirname, '../../src/renderer')
const { h } = vue

const component = (file, mocks = {}) => ({
  __esModule: true,
  default: loadVueSfc(path.join(renderer, file), {
    '@common/utils/vueTools': vue,
    '@renderer/plugins/i18n': { useI18n },
    ...mocks,
  }, { whitespace: 'preserve' }).default,
})

/** A cover card as a page sees it: what it shows, and the two things it can be asked for. */
const coverCard = {
  props: ['name', 'img', 'desc', 'count', 'playLabel', 'playing', 'loading'],
  emits: ['open', 'play'],
  render() {
    return h('article', {
      ...this.$props,
      onOpen: () => this.$emit('open'),
      onPlay: () => this.$emit('play'),
    }, this.name)
  },
}

/**
 * The pages of the platforms, with their real sections. What is not real: the player, the favourites, the
 * router, the dialog and the drawing of a cover card. `resize()` tells the shelves that their size is known.
 */
const createRecommendPage = () => {
  const player = {
    ...createPlayer(),
    playMusicInfo: vue.reactive({ musicInfo: null }),
    calls: [],
  }
  const play = (tempId, song) => {
    player.play('temp', tempId)
    player.playMusicInfo.musicInfo = song
  }
  const favorites = vue.reactive({})
  const routes = []
  const leaveHooks = []
  const route = vue.reactive({ name: 'Page', path: '/page', query: {} })
  const modules = {
    '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
    '@common/utils/vueTools': vue,
    '@common/utils/vueRouter': {
      useRoute: () => route,
      useRouter: () => ({
        push: async to => { routes.push(to) },
        replace: async to => { route.query = to.query },
      }),
      onBeforeRouteLeave: hook => { leaveHooks.push(hook) },
      onBeforeRouteUpdate: hook => { leaveHooks.push(hook) },
    },
    '@renderer/store/player/state': player,
    '@renderer/store/list/state': { tempListMeta: player.tempListMeta },
    '@renderer/store/list/action': {
      setTempList: async(id, list) => {
        player.tempListMeta.id = id
        player.queue = list
      },
    },
    '@renderer/store/list/favorite': {
      isFavoriteSong: id => !!favorites[id],
      lookUpFavoriteSong: id => { favorites[id] ??= false },
      toggleFavoriteSong: async({ id }) => { favorites[id] = !favorites[id] },
    },
    '@renderer/core/player': {
      pause: () => { player.calls.push('pause'); player.isPlay.value = false },
      play: () => { player.calls.push('play'); player.isPlay.value = true },
      playList: (listId, index) => {
        player.calls.push(['playList', player.tempListMeta.id, index])
        play(player.tempListMeta.id, player.queue[index])
      },
    },
    '@renderer/utils/coverThumbnail': loadTsModule(path.join(renderer, 'utils/coverThumbnail.ts')),
    '@renderer/views/Recommend/utils': { toCloneable: value => JSON.parse(JSON.stringify(value)) },
    './utils': { toCloneable: value => JSON.parse(JSON.stringify(value)) },
    '@renderer/views/songList/usePlaylistPlayback': {
      usePlaylistPlayback: () => ({
        getPlayState: (id, source) => player.listState.getTempListPlayState(`${source}__${id}`),
        isLoading: () => false,
        togglePlaylist: async(id, source) => { player.calls.push(['playlist', source, id]); play(`${source}__${id}`, null) },
      }),
    },
  }
  modules['./usePlaylistPlayback'] = modules['@renderer/views/songList/usePlaylistPlayback']

  const sections = {}
  for (const name of ['ChartsSection', 'FeatureCards', 'RecommendLayout', 'SongSection']) {
    const file = `views/Recommend/components/${name}.vue`
    sections[`./components/${name}.vue`] = sections[`@renderer/${file}`] = component(file, modules)
  }
  sections['@renderer/views/songList/PlaylistCard.vue'] = component('views/songList/PlaylistCard.vue', modules)

  const observers = new Set()
  global.ResizeObserver = class {
    constructor(callback) { this.callback = callback }
    observe(element) { this.element = element; observers.add(this) }
    disconnect() { observers.delete(this) }
  }
  global.window = new EventTarget()
  global.requestAnimationFrame = callback => { callback() }
  const setUp = app => {
    registerSongList(app, { isPlay: player.isPlay })
    app.component('SvgIcon', { props: ['name'], render() { return h('i', { name: this.name }) } })
    app.component('MaterialCoverCard', coverCard)
    app.component('MaterialModal', {
      props: ['show'],
      emits: ['close'],
      render() { return this.show ? h('dialog', { onClose: () => this.$emit('close') }, [this.$slots.default(), this.$slots.footer?.()]) : null },
    })
    app.component('CommonSectionHead', component('components/common/SectionHead.vue').default)
    app.component('CommonPageSection', component('components/common/PageSection.vue').default)
    app.component('CommonCoverImage', loadCoverImage())
    app.component('CommonCoverShelf', component('components/common/CoverShelf.vue', { '@renderer/store/setting': { isShowAnimation: vue.ref(true) } }).default)
    app.component('CommonQrLoginModal', component('components/common/QrLoginModal.vue').default)
  }

  return {
    player,
    play,
    favorites,
    routes,
    route,
    /** As the router does it: the page is asked before the address changes. */
    goTo(query) {
      leaveHooks[0]()
      route.query = query
    },
    modules: { ...modules, ...sections },
    /** Loads a composable of a page with the same player and router. */
    load: (file, mocks = {}) => loadTsModule(path.join(renderer, file), { ...modules, ...mocks }),
    mount: (page, props = {}) => mountNodes(typeof page == 'string' ? component(page, { ...modules, ...sections }).default : page, props, setUp),
    mountPage: (file, mocks) => mountNodes(component(file, { ...modules, ...sections, ...mocks }).default, {}, setUp),
    resize: () => { for (const { callback } of observers) callback() },
    observers,
  }
}

const isElement = type => node => node.type == type
const buttons = node => node.findAll(isElement('button'))
const nameOf = node => node.label ?? node.textContent.trim()

/** How a test reads and uses what was mounted. */
const view = root => ({
  has: text => root.textContent.includes(text),
  buttons: () => buttons(root).map(nameOf),
  button: name => buttons(root).find(node => nameOf(node) == name),
  /** The section with this title, with the same readers. */
  section(title) {
    const found = root.findAll(isElement('section')).find(node => node.find(isElement('h3'))?.textContent.trim() == title)
    return found ? view(found) : null
  },
  titles: () => root.findAll(isElement('h3')).map(node => node.textContent.trim()),
  cards: () => root.findAll(isElement('article')),
  items: () => root.findAll(isElement('li')),
  find: type => root.find(isElement(type)),
  states: () => root.findAll(node => node.props.role == 'status').map(node => node.textContent.trim()),
  root,
})

module.exports = { createRecommendPage, component, renderer, view }
