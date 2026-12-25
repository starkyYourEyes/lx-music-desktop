const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '../src/renderer')
const queueItems = loadTsModule(path.join(root, 'components/layout/playQueueItems.ts'))
const song = id => ({ id, name: `Song ${id}`, singer: 'Artist', source: 'kw', interval: '03:20', meta: { songId: id, albumName: '' } })
const later = id => ({ musicInfo: song(id), listId: 'later-origin', isTempPlay: true })

// Just enough of a page for the real virtual list: a 600px high scroll container.
const createNode = type => ({
  type, props: {}, children: [], parent: null, scrollTop: 0, clientHeight: 600, offsetHeight: 0,
  addEventListener() {}, removeEventListener() {}, scrollTo({ top }) { this.scrollTop = top },
})
const renderer = vue.createRenderer({
  createElement: createNode,
  createText: text => ({ type: '#text', text, children: [], parent: null }),
  createComment: text => ({ type: '#comment', text, children: [], parent: null }),
  setText: (node, text) => { node.text = text },
  setElementText: (node, text) => { node.children = [{ type: '#text', text, children: [], parent: node }] },
  patchProp: (node, key, _, value) => { node.props[key] = value },
  insert: (node, parent, anchor) => {
    node.parent?.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    if (anchor) parent.children.splice(parent.children.indexOf(anchor), 0, node)
    else parent.children.push(node)
  },
  remove: node => { node.parent?.children.splice(node.parent.children.indexOf(node), 1); node.parent = null },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
})
const text = node => node.text ?? node.children.map(text).join('')
const findAll = (node, predicate) => [...predicate(node) ? [node] : [], ...node.children.flatMap(child => findAll(child, predicate))]
const byClass = (node, name) => findAll(node, ({ props }) => String(props?.class ?? '').split(' ').includes(name))
const byLabel = (node, label) => findAll(node, ({ props }) => props?.['aria-label'] == label)[0]
const settle = async() => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)) }

const mountQueue = async(t, { list, laterList = [], mode = 'listLoop', rowHeight = 60, upcoming = null, isConnected = true }) => {
  const previous = { window: global.window, requestAnimationFrame: global.requestAnimationFrame }
  const listeners = new Map()
  global.requestAnimationFrame = callback => setImmediate(callback)
  global.window = {
    addEventListener() {},
    removeEventListener() {},
    app_event: {
      on: (name, handler) => { listeners.set(name, handler) },
      off: name => { listeners.delete(name) },
    },
  }
  const calls = []
  const closed = []
  const record = name => (...args) => { calls.push([name, ...args]) }
  const tempPlayList = vue.shallowReactive(laterList)
  const playInfo = vue.shallowReactive({ playerListId: 'queue-list', playIndex: 0, playerPlayIndex: 0 })
  const playMusicInfo = vue.shallowReactive({ musicInfo: list[0], listId: 'queue-list', isTempPlay: false })
  let listReads = 0
  const lists = { 'queue-list': list }
  const PlayQueue = loadVueSfc(path.join(root, 'components/layout/PlayQueue.vue'), {
    '@common/utils/vueTools': vue,
    '@renderer/components/material/useMusicRowMetrics': { useMusicRowMetrics: () => ({ listItemHeight: vue.ref(rowHeight) }) },
    '@renderer/core/player': { playList: record('playList'), playMusicByInfo: record('playMusicByInfo'), playTempPlayListItem: record('playTempPlayListItem') },
    '@renderer/store/party': { party: { room: upcoming && {}, isConnected }, partyPlayer: { getUpcoming: () => upcoming, playQueueItem: record('playQueueItem') } },
    '@renderer/store/player/action': {
      getList: id => { listReads++; return lists[id] },
      removeTempPlayList: index => { calls.push(['remove', index]); tempPlayList.splice(index, 1) },
      clearTempPlayeList: () => { calls.push(['clear']); tempPlayList.splice(0) },
    },
    '@renderer/store/player/state': { playInfo, playMusicInfo, tempPlayList },
    '@renderer/store/setting': { appSetting: { 'player.togglePlayMethod': mode } },
    '@renderer/utils/compositions/useLocatePlaying': { __esModule: true, default: () => ({ canLocatePlaying: vue.ref(true), locatePlaying: record('locate') }) },
    './playQueueItems': queueItems,
  }).default

  const app = renderer.createApp({ render: () => vue.h(PlayQueue, { onClose: () => { closed.push(true) } }) })
  app.config.globalProperties.$style = new Proxy({}, { get: (_, property) => String(property) })
  app.config.globalProperties.$t = (key, params) => params ? `${key}:${params.num}` : key
  app.component('BaseVirtualizedList', loadVueSfc(path.join(root, 'components/base/VirtualizedList.vue')).default)
  app.component('CommonTrackArtwork', { props: ['musicInfo', 'size'], render() { return vue.h('cover', { size: this.size }) } })
  app.component('MaterialPlayingBars', { render: () => vue.h('bars') })
  app.component('SvgIcon', { render: () => vue.h('icon') })
  const page = createNode('#root')
  app.mount(page)
  await settle()
  t.after(() => { app.unmount(); Object.assign(global, previous) })
  return {
    page, calls, closed, lists, playInfo, listeners,
    get listReads() { return listReads },
    rows: () => byClass(page, 'row').filter(row => !byClass(row, 'current').length),
    songs: () => byClass(page, 'row').map(row => text(byClass(row, 'name')[0])),
  }
}

test('a long queue keeps only the visible rows in the page', async t => {
  const queue = await mountQueue(t, { list: Array.from({ length: 3000 }, (_, index) => song(`s${index}`)) })
  const names = queue.songs()
  assert.deepEqual(names.slice(0, 3), ['Song s0', 'Song s1', 'Song s2'])
  assert.ok(names.length > 8 && names.length < 40, `${names.length} rows rendered`)
  assert.match(text(byClass(queue.page, 'header')[0]), /player__play_queue_count:2999/)
})

test('the queue is only there while it is open', () => {
  const app = fs.readFileSync(path.join(root, 'App.vue'), 'utf8')
  assert.match(app, /<layout-play-queue v-if="isShowPlayQueue"/)
  assert.match(fs.readFileSync(path.join(root, 'components/layout/PlayDetail/index.vue'), 'utf8'), /PlayQueue\(v-if="isShowPlayQueue" overlay/)
})

test('in a room the songs of the room are listed and played', async t => {
  const queue = await mountQueue(t, {
    list: [song('a'), song('b')],
    mode: 'random',
    upcoming: { queue: [{ id: 'entry', index: 3, musicInfo: song('q') }], nextMusic: song('n'), isListOwner: false },
  })
  assert.deepEqual(queue.songs(), ['Song a', 'Song q', 'Song n'])
  const headings = byClass(queue.page, 'heading')
  assert.deepEqual(headings.map(heading => text(heading.children[0])), ['player__play_queue_party', 'player__play_queue_pending'])
  assert.deepEqual(byClass(queue.page, 'hint'), [], 'the order of the own list says nothing about these songs')
  for (const row of queue.rows()) byClass(row, 'song')[0].props.onClick()
  assert.deepEqual(queue.calls, [['playQueueItem', 3], ['playQueueItem', -1]])
})

test('songs of the room only play on this device while the connection is gone', async t => {
  const queue = await mountQueue(t, {
    list: [song('a')],
    upcoming: { queue: [{ id: 'entry', index: 3, musicInfo: song('q') }], nextMusic: song('n'), isListOwner: false },
    isConnected: false,
  })
  for (const row of queue.rows()) byClass(row, 'song')[0].props.onClick()
  assert.deepEqual(queue.calls, ['q', 'n'].map(id => ['playMusicByInfo', song(id), { clearTempList: false }]))
})

test('rows grow with the font size', async t => {
  const queue = await mountQueue(t, { list: [song('a'), song('b')], rowHeight: 72 })
  assert.equal(byClass(queue.page, 'current')[0].props.style.height, '64px')
  assert.deepEqual(findAll(queue.page, node => node.type == 'cover').map(node => node.props.size), [50, 50])
})

test('a song of the list plays from its own place, also after the list has changed', async t => {
  const list = ['a', 'b', 'c', 'd'].map(song)
  const queue = await mountQueue(t, { list })
  const click = id => { byClass(queue.page, 'row').find(row => text(row).includes(`Song ${id}`)).children.find(node => node.type == 'button').props.onClick() }
  click('c')
  assert.deepEqual(queue.calls, [['playList', 'queue-list', 2]])

  // 'b' was removed, the rows do not know yet.
  queue.lists['queue-list'] = [list[0], list[2], list[3]]
  click('d')
  click('b')
  assert.deepEqual(queue.calls.slice(1), [['playList', 'queue-list', 2]])
})

test('songs for later can be played, removed and cleared without touching the list', async t => {
  const queue = await mountQueue(t, { list: [song('a'), song('b')], laterList: [later('x'), later('y'), later('z')] })
  assert.deepEqual(queue.songs(), ['Song a', 'Song x', 'Song y', 'Song z', 'Song b'])
  const row = id => byClass(queue.page, 'row').find(node => text(node).includes(`Song ${id}`))
  row('y').children.find(node => node.type == 'button').props.onClick()
  byLabel(row('x'), 'player__play_queue_remove').props.onClick()
  await settle()
  assert.deepEqual(queue.calls, [['playTempPlayListItem', 1], ['remove', 0]])
  assert.deepEqual(queue.songs(), ['Song a', 'Song y', 'Song z', 'Song b'])
  assert.equal(byLabel(row('b'), 'player__play_queue_remove'), undefined)

  byClass(queue.page, 'heading')[0].children.find(node => node.type == 'button').props.onClick()
  await settle()
  assert.deepEqual(queue.songs(), ['Song a', 'Song b'])
})

test('the open queue follows changes to the playing list', async t => {
  const queue = await mountQueue(t, { list: [song('a'), song('b')] })
  const reads = queue.listReads
  queue.lists['queue-list'] = ['a', 'b', 'c'].map(song)
  queue.listeners.get('myListUpdate')(['some-other-list'])
  await settle()
  assert.equal(queue.listReads, reads)
  queue.listeners.get('myListUpdate')(['queue-list'])
  await settle()
  assert.deepEqual(queue.songs(), ['Song a', 'Song b', 'Song c'])
})

test('the queue says when its order is not the playing order', async t => {
  for (const [mode, hint] of [['listLoop', null], ['list', null], ['random', 'player__play_queue_random'], ['singleLoop', 'player__play_toggle_mode_single_loop'], ['none', 'player__play_toggle_mode_off']]) {
    await t.test(mode, async t => {
      const queue = await mountQueue(t, { list: [song('a'), song('b')], mode })
      assert.equal(byClass(queue.page, 'hint').map(text)[0] ?? null, hint)
    })
  }
})

test('an empty queue says so, and the queue can always be closed', async t => {
  const queue = await mountQueue(t, { list: [song('a')] })
  assert.equal(text(byClass(queue.page, 'empty')[0]), 'player__play_queue_empty')
  byLabel(queue.page, 'player__play_queue_close').props.onClick()
  byClass(queue.page, 'mask')[0].props.onClick()
  byLabel(queue.page, 'player__play_queue_locate').props.onClick()
  assert.equal(queue.closed.length, 2)
  assert.deepEqual(queue.calls, [['locate']])
})
