const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const { createPlayer, registerSongList, useI18n } = require('../scripts/test-utils/song-list-components')

const { h, nextTick, reactive, ref } = vue
const renderer = path.resolve(__dirname, '../src/renderer')
const load = (file, mocks = {}) => loadVueSfc(path.join(renderer, file), {
  '@common/utils/vueTools': vue,
  '@renderer/plugins/i18n': { useI18n },
  ...mocks,
}).default
const settle = async() => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const buttons = node => node.findAll(({ type }) => type == 'button')
const board = id => ({ id, name: `Board ${id}` })

const mountBoards = (t, boards = {}) => {
  t.mock.method(console, 'log', () => {})
  const props = reactive({ source: 'kw', boardId: undefined })
  const requests = []
  const BoardList = load('views/Leaderboard/BoardList/index.vue', {
    '@renderer/store/leaderboard/action': {
      getBoardsList: source => new Promise((resolve, reject) => { requests.push({ source, resolve, reject }) }),
      setBoard: (info, source) => { boards[source] = info },
    },
    '@renderer/store/leaderboard/state': { boards },
    './useMenu': { __esModule: true, default: () => ({ menus: [], menuLocation: { x: 0, y: 0 }, isShowMenu: ref(false), showMenu() {}, menuClick() {} }) },
    '@common/utils/vueRouter': {
      useRouter: () => ({ replace: ({ query }) => { props.boardId = query.boardId } }),
      useRoute: () => ({ path: '/leaderboard' }),
    },
  })
  const { root, unmount } = mountNodes({ render: () => h('div', [h(BoardList, props)]) }, {}, app => {
    app.component('BaseMenu', { render: () => null })
    app.component('CommonListStatus', { props: ['label'], emits: ['retry'], render() { return h('p', { onClick: () => this.$emit('retry') }, this.label) } })
  })
  t.after(unmount)
  return {
    props,
    requests,
    boards,
    names: () => buttons(root).map(node => node.textContent.trim()),
    current: () => buttons(root).filter(node => node.props['aria-current'] == 'page').map(node => node.textContent.trim()),
    status: () => root.find(node => node.type == 'p'),
    click: index => { buttons(root)[index].fire('click') },
  }
}

test('the first board opens by itself, and another one with a click', async t => {
  const { props, requests, names, current, status, click } = mountBoards(t)
  assert.equal(status().textContent, 'list__loading')
  requests[0].resolve({ list: [board('1'), board('2')] })
  await settle()
  assert.deepEqual([names(), current(), status()], [['Board 1', 'Board 2'], ['Board 1'], null])
  click(1)
  await nextTick()
  assert.deepEqual([props.boardId, current()], ['2', ['Board 2']])
})

test('boards that do not load can be asked for again, and a late answer does not replace those of the chosen source', async t => {
  const { props, requests, names, status } = mountBoards(t, { tx: { list: [board('tx')] } })
  requests[0].reject(new Error('timeout'))
  await settle()
  assert.equal(status().textContent, 'list__load_failed')
  status().fire('click')
  await nextTick()
  assert.equal(status().textContent, 'list__loading')

  props.source = 'tx'
  props.boardId = 'tx'
  await nextTick()
  assert.deepEqual([names(), status()], [['Board tx'], null])
  requests[1].resolve({ list: [board('kw')] })
  await settle()
  assert.deepEqual([names(), props.boardId], [['Board tx'], 'tx'])
  assert.equal(requests.length, 2, 'the boards of a source are asked for once')
})

const mountSongs = (t, { userLists = [] } = {}) => {
  const listDetailInfo = reactive({ id: '', list: [], page: 1, limit: 30, total: 0, noItemLabel: '' })
  const player = createPlayer()
  const calls = []
  const props = reactive({ source: 'kw', boardId: '1' })
  const MusicList = load('views/Leaderboard/MusicList/index.vue', {
    '@renderer/store/leaderboard/state': { boards: reactive({ kw: { list: [board('1'), board('2')] } }) },
    '@renderer/store/list/state': { userLists },
    '@renderer/store/player/listState': player.listState,
    '@renderer/core/player': { togglePlay: () => { calls.push(['toggle']) } },
    '../action': {
      addSongListDetail: async(...args) => { calls.push(['collect', ...args]) },
      playSongListDetail: async(...args) => { calls.push(['play', ...args]) },
    },
    './useList': {
      __esModule: true,
      default: () => ({ listRef: ref(null), listDetailInfo, getList: async(...args) => { calls.push(['load', ...args]) }, handlePlayList() {} }),
    },
  })
  const { root, unmount } = mountNodes({ render: () => h(MusicList, props) }, {}, app => {
    app.component('SvgIcon', { props: ['name'], render() { return h('i', { name: this.name }) } })
    registerSongList(app)
    app.component('MaterialOnlineList', { emits: ['toggle-page', 'retry'], render() { return h('main', { onPage: ({ page }) => this.$emit('toggle-page', page), onRetry: () => this.$emit('retry') }) } })
  })
  t.after(unmount)
  return { root, listDetailInfo, player, calls, props, list: root.find(node => node.type == 'main'), icons: () => root.findAll(node => node.type == 'i').map(node => node.props.name) }
}

test('a board has its name above it, and plays from its first song', async t => {
  const { root, listDetailInfo, player, calls, icons } = mountSongs(t)
  assert.equal(root.find(node => node.type == 'h2').textContent, 'Board 1')
  Object.assign(listDetailInfo, { id: '1', list: ['song'] })
  const [play, collect] = buttons(root)
  play.fire('click')
  listDetailInfo.page = 2
  play.fire('click')
  collect.fire('click')
  assert.deepEqual(calls, [['load', '1', 1], ['play', '1', ['song']], ['play', '1', undefined], ['collect', '1', 'Board 1', 'kw']])

  player.play('temp', 'board__1')
  await nextTick()
  assert.deepEqual(icons(), ['ui-pause', 'ui-heart'])
  play.fire('click')
  assert.deepEqual(calls.at(-1), ['toggle'])
})

test('the heart of a board is filled once its songs are in a list of the user', t => {
  assert.deepEqual(mountSongs(t, { userLists: [{ sourceListId: 'board__1' }] }).icons(), ['ui-play', 'ui-heart-fill'])
})

test('trying again loads the page of the board that failed', async t => {
  const { calls, props, list } = mountSongs(t)
  list.fire('page', { page: 3 })
  list.fire('retry')
  props.boardId = '2'
  await nextTick()
  list.fire('retry')
  assert.deepEqual(calls, [['load', '1', 1], ['load', '1', 3], ['load', '1', 3], ['load', '2', 1], ['load', '2', 1]])
})
