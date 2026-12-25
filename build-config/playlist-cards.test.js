const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const { createPlayer, useI18n } = require('../scripts/test-utils/song-list-components')

const { h, nextTick, reactive, ref } = vue
const renderer = path.resolve(__dirname, '../src/renderer')
const load = (file, mocks = {}) => loadVueSfc(path.join(renderer, file), {
  '@common/utils/vueTools': vue,
  '@renderer/plugins/i18n': { useI18n },
  ...mocks,
}).default
const SvgIcon = { props: ['name'], render() { return h('i', { name: this.name }) } }
const settle = async() => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const buttons = node => node.findAll(({ type }) => type == 'button')
const button = (node, label) => buttons(node).find(item => (item.label ?? item.textContent.trim()) == label)
const icon = node => node.find(({ type }) => type == 'i')?.props.name

const mountCard = (t, props) => {
  const events = []
  const card = mountNodes(load('components/material/CoverCard.vue'), {
    name: 'Late night radio',
    playLabel: 'play',
    ...props,
    onOpen: () => events.push('open'),
    onPlay: () => events.push('play'),
  }, app => { app.component('SvgIcon', SvgIcon) })
  t.after(card.unmount)
  return { ...card, events }
}

test('a card opens with a click anywhere on it, and its play button only plays', t => {
  const { root, events } = mountCard(t, { img: 'cover.jpg', desc: 'Kite', count: '3021' })
  root.find(node => node.type == 'img').fire('click')
  button(root, 'Late night radio').fire('click')
  assert.deepEqual(events, ['open', 'open'], 'once each: the name is a button of its own inside the card')
  assert.equal(icon(button(root, 'play')), 'ui-play')
  button(root, 'play').fire('click')
  assert.deepEqual(events, ['open', 'open', 'play'])
  assert.match(root.textContent, /Kite.*3021/)
})

test('a card shows what the player does with it, and can do without a cover and a play button', async t => {
  assert.equal(icon(button(mountCard(t, { playing: true, playLabel: 'pause' }).root, 'pause')), 'ui-pause')
  const loading = button(mountCard(t, { loading: true }).root, 'play')
  assert.deepEqual([icon(loading), loading.props.disabled], ['ui-disc', true])

  const { root } = mountCard(t, { img: 'gone.jpg', playLabel: undefined })
  assert.equal(buttons(root).length, 1)
  root.find(node => node.type == 'img').fire('error')
  await nextTick()
  assert.equal(root.find(node => node.type == 'img'), null)
  assert.equal(icon(root), 'ui-music-folder')
})

test('a list says that it loads, that it is empty, or that it failed, with a button to try again', t => {
  const state = label => {
    let retries = 0
    const { root, unmount } = mountNodes(load('components/common/ListStatus.vue'), { label, onRetry: () => retries++ }, app => {
      app.component('SvgIcon', SvgIcon)
      app.component('CommonEmptyState', load('components/common/EmptyState.vue'))
    })
    t.after(unmount)
    for (const item of buttons(root)) item.fire('click')
    return [icon(root), root.find(node => node.type == 'i').hasClass('turning'), root.textContent.trim(), retries]
  }
  assert.deepEqual(state('list__loading'), ['ui-disc', true, 'list__loading', 0])
  assert.deepEqual(state('no_item'), ['ui-disc', false, 'no_item', 0])
  assert.deepEqual(state('list__load_failed'), ['ui-warning', false, 'list__load_failedretry', 1])
})

/** The player as far as the playlists of the platforms know it. */
const createPlayback = ({ play } = {}) => {
  const player = { ...createPlayer(), calls: [], messages: [] }
  const { usePlaylistPlayback } = loadModule(path.join(renderer, 'views/songList/usePlaylistPlayback.ts'), {
    '@common/utils/vueTools': vue,
    '@renderer/core/player': { togglePlay: () => { player.calls.push('toggle'); player.isPlay.value = !player.isPlay.value } },
    '@renderer/plugins/Dialog': { dialog: async({ message }) => { player.messages.push(message) } },
    '@renderer/store/player/listState': player.listState,
    './Detail/action': {
      getTempListId: (id, source) => `${source}__${id}`,
      playSongListDetail: async(id, source, list) => {
        player.calls.push(['play', id, source, list])
        await play?.(player)
        player.play('temp', `${source}__${id}`)
      },
    },
  })
  return { ...player, usePlaylistPlayback, playback: usePlaylistPlayback() }
}

test('the first press plays a playlist, the next ones pause and go on', async() => {
  const { playback, playInfo, calls } = createPlayback()
  assert.equal(playback.getPlayState('1', 'tx'), 'none')
  await playback.togglePlaylist('1', 'tx')
  assert.deepEqual([playback.getPlayState('1', 'tx'), playback.getPlayState('1', 'wy'), playback.getPlayState('2', 'tx')], ['playing', 'none', 'none'])
  await playback.togglePlaylist('1', 'tx')
  assert.equal(playback.getPlayState('1', 'tx'), 'paused')
  await playback.togglePlaylist('1', 'tx')
  assert.deepEqual(calls, [['play', '1', 'tx', undefined], 'toggle', 'toggle'])

  playInfo.playerListId = 'love'
  assert.equal(playback.getPlayState('1', 'tx'), 'none', 'the player moved on to another list, the queue still has the songs')
})

test('a playlist that is on its way is not asked for twice, and another one can take its place', async() => {
  const requests = []
  const { playback, calls } = createPlayback({ play: () => new Promise(resolve => requests.push(resolve)) })
  const first = playback.togglePlaylist('1', 'tx')
  await playback.togglePlaylist('1', 'tx')
  assert.equal(calls.length, 1)
  assert.equal(playback.isLoading('1', 'tx'), true)

  const second = playback.togglePlaylist('2', 'kg')
  assert.deepEqual([playback.isLoading('1', 'tx'), playback.isLoading('2', 'kg')], [false, true])
  requests[0]()
  await first
  assert.equal(playback.isLoading('2', 'kg'), true, 'the end of the first request does not end the second')
  requests[1]()
  await second
  assert.equal(playback.isLoading('2', 'kg'), false)
  assert.equal(playback.getPlayState('2', 'kg'), 'playing')
})

test('a playlist that does not load says so, unless its first songs already play', async t => {
  t.mock.method(console, 'log', () => {})
  global.window = { i18n: { t: key => key } }
  t.after(() => { delete global.window })
  const failed = createPlayback({ play: () => { throw new Error('timeout') } })
  await failed.playback.togglePlaylist('1', 'tx')
  assert.deepEqual([failed.messages, failed.playback.isLoading('1', 'tx')], [['songlist__play_failed'], false])

  const partly = createPlayback({ play: player => { player.play('temp', 'tx__1'); throw new Error('page 2: timeout') } })
  await partly.playback.togglePlaylist('1', 'tx')
  assert.deepEqual(partly.messages, [])
})

/** The card of a playlist, on the page `Search`. */
const loadPlaylistCard = ({ routes, usePlaylistPlayback }) => load('views/songList/PlaylistCard.vue', {
  '@common/utils/vueRouter': { useRouter: () => ({ push: route => routes.push(route) }), useRoute: () => ({ name: 'Search' }) },
  '@renderer/utils/coverThumbnail': loadModule(path.join(renderer, 'utils/coverThumbnail.ts')),
  './usePlaylistPlayback': { usePlaylistPlayback },
})

const card = {
  props: ['name', 'img', 'desc', 'count', 'playLabel', 'playing', 'loading'],
  emits: ['open', 'play'],
  render() {
    return h('article', { state: [this.playLabel, this.playing, this.loading].join(), count: this.count, onOpen: () => this.$emit('open'), onPlay: () => this.$emit('play') }, [this.name, this.$slots.default?.()])
  },
}

test('the cards of a page open and play their playlist, and say where it is from only among several platforms', async t => {
  const { usePlaylistPlayback, calls } = createPlayback()
  const routes = []
  const item = (id, more) => ({ id, name: `List ${id}`, author: 'Kite', img: `${id}.jpg`, source: 'tx', play_count: '3021', ...more })
  const listInfo = reactive({ list: [item('1', { total: 27, time: '2026-10-12' }), item('2', { source: 'wy', play_count: 0 })], total: 60, limit: 30, page: 1, noItemLabel: '' })
  const visibleSource = ref(false)
  const events = []
  const PlaylistCard = loadPlaylistCard({ routes, usePlaylistPlayback })
  const SongList = load('views/songList/List/components/SongList.vue', { '../../PlaylistCard.vue': { __esModule: true, default: PlaylistCard } })
  const { root, unmount } = mountNodes({
    render: () => h(SongList, { listInfo, visibleSource: visibleSource.value, onRetry: () => events.push('retry'), onTogglePage: page => events.push(page) }),
  }, {}, app => {
    app.component('MaterialCoverCard', card)
    app.component('MaterialPagination', { emits: ['btn-click'], render() { return h('nav', { onClick: () => this.$emit('btn-click', 2) }) } })
    app.component('CommonListStatus', { props: ['label'], emits: ['retry'], render() { return h('p', { onClick: () => this.$emit('retry') }, this.label) } })
  })
  t.after(unmount)
  const cards = () => root.findAll(node => node.type == 'article')

  assert.deepEqual(cards().map(node => [node.props.state, node.props.count]), [['list__play,false,false', '3021'], ['list__play,false,false', '']])
  assert.match(cards()[0].textContent, /list_profile__song_count.*2026-10-12/)
  assert.doesNotMatch(cards()[0].textContent, /tx/)
  visibleSource.value = true
  await nextTick()
  assert.match(cards()[0].textContent, /tx/)

  cards()[0].fire('open')
  assert.deepEqual(routes[0], { path: '/songList/detail', query: { source: 'tx', id: '1', name: 'List 1', picUrl: '1.jpg', fromName: 'Search' } })
  cards()[1].fire('play')
  await settle()
  assert.deepEqual(calls, [['play', '2', 'wy', undefined]])
  assert.equal(cards()[1].props.state, 'player__pause,true,false')

  root.find(node => node.type == 'nav').fire('click')
  listInfo.noItemLabel = 'list__load_failed'
  await nextTick()
  root.find(node => node.textContent == 'list__load_failed').fire('click')
  assert.deepEqual(events, [2, 'retry'])
})

const createTagList = t => {
  const requests = []
  const tags = reactive({})
  const routes = []
  const props = reactive({ source: 'kw', tagId: '', sortId: 'hot' })
  const TagList = load('views/songList/List/components/TagList.vue', {
    '@common/utils/vueRouter': { useRouter: () => ({ replace: ({ query }) => { routes.push(query) } }), useRoute: () => ({ path: '/songList/list' }) },
    '@renderer/store/songList/state': { tags },
    '@renderer/store/songList/action': {
      setTags: (info, source) => { tags[source] = info },
      getTags: source => new Promise((resolve, reject) => { requests.push({ source, resolve, reject }) }),
    },
  })
  const { root, unmount } = mountNodes({ render: () => h('div', [h(TagList, props)]) }, {}, app => {
    app.component('SvgIcon', SvgIcon)
    app.component('CommonListStatus', { props: ['label'], emits: ['retry'], render() { return h('p', { onClick: () => this.$emit('retry') }, this.label) } })
  })
  t.after(unmount)
  const panel = root.find(node => node.props.popover)
  return { root, panel, props, requests, routes, name: () => buttons(root)[0].textContent.trim(), status: () => panel.find(node => node.type == 'p')?.textContent }
}
const tagInfo = prefix => ({ hotTag: [{ id: `${prefix}-1`, name: `${prefix} hot` }], tags: [{ name: 'Mood', list: [{ id: `${prefix}-2`, name: `${prefix} calm` }] }] })

test('the tags are in the page only while their panel is open, and the chosen one is marked', async t => {
  const { root, panel, props, requests, routes, name } = createTagList(t)
  requests[0].resolve(tagInfo('kw'))
  await settle()
  assert.equal(panel.children.filter(node => !node.type.startsWith('#')).length, 0)
  assert.equal(name(), 'songlist__tag_all')

  panel.showPopover()
  await nextTick()
  assert.equal(buttons(root)[0].props['aria-expanded'], true)
  assert.deepEqual(buttons(panel).map(node => [node.textContent.trim(), node.props['aria-pressed']]), [['songlist__tag_all', true], ['kw hot', false], ['kw calm', false]])
  button(panel, 'kw calm').fire('click')
  assert.deepEqual(routes, [{ source: 'kw', tagId: 'kw-2', sortId: 'hot' }])
  props.tagId = 'kw-2'
  await nextTick()
  assert.deepEqual([name(), buttons(root).length], ['kw calm', 1], 'the panel closed')
})

test('tags that did not load can be asked for again, and late ones of another source are left out', async t => {
  t.mock.method(console, 'log', () => {})
  const { root, panel, props, requests, name, status } = createTagList(t)
  panel.showPopover()
  await nextTick()
  assert.equal(status(), 'list__loading')
  props.source = 'kg'
  props.tagId = 'kg-2'
  await nextTick()
  requests[0].resolve(tagInfo('kw'))
  await settle()
  assert.equal(status(), 'list__loading', 'these are the tags of the source before')
  assert.equal(name(), 'songlist__tag', 'an id says nothing to the user')

  requests[1].reject(new Error('timeout'))
  await settle()
  assert.equal(status(), 'list__load_failed')
  panel.find(node => node.type == 'p').fire('click')
  requests[2].resolve(tagInfo('kg'))
  await settle()
  assert.deepEqual([requests[2].source, name(), !!button(root, 'kg hot')], ['kg', 'kg calm', true])
})
