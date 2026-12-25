const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')
const { registerSongList, useI18n } = require('../scripts/test-utils/song-list-components')

const { h, nextTick, reactive, ref } = vue
const renderer = path.resolve(__dirname, '../src/renderer')
const downloadStatus = { RUN: 'run', WAITING: 'waiting', PAUSE: 'pause', ERROR: 'error', COMPLETED: 'completed' }
const quality = loadModule(path.resolve(__dirname, '../src/common/utils/quality.ts'))

const createTask = (id, status, more = {}) => ({
  id,
  status,
  statusText: `text of ${status}`,
  isComplate: status == 'completed',
  progress: status == 'completed' ? 100 : 0,
  speed: '',
  metadata: { musicInfo: { id, name: `Song ${id}`, singer: 'Kite', source: 'kw', meta: {} }, quality: 'flac', reportedQuality: 'flac', filePath: `/music/${id}.flac` },
  ...more,
})

const mountDownloads = async(t, tasks, { playing } = {}) => {
  const listAll = reactive(tasks)
  const calls = []
  const keys = new Map()
  const previousWindow = global.window
  global.window = { performance: { now: () => 1000 }, key_event: { on: (name, listener) => keys.set(name, listener), off: name => keys.delete(name) } }
  const mocks = {
    '@common/utils/vueTools': vue,
    '@common/constants': { LIST_IDS: { DOWNLOAD: 'download' }, DOWNLOAD_STATUS: downloadStatus },
    '@common/utils/quality': quality,
    '@common/utils/vueRouter': { useRouter: () => ({ push: ({ query }) => { calls.push(['search', query.text]) } }) },
    '@common/musicFree': {},
    '@common/utils/electron': {},
    '@common/utils/nodejs': { checkPath: () => true },
    '@renderer/plugins/i18n': { useI18n },
    '@renderer/utils/musicSdk': {},
    '@renderer/utils/index': {},
    '@renderer/utils/ipc': { openDirInExplorer: file => { calls.push(['file', file]) } },
    '@renderer/core/player': { playList: (...args) => { calls.push(['play', ...args]) } },
    '@renderer/core/party': {},
    '@renderer/store/player/action': { addTempPlayList() {} },
    '@renderer/store/player/state': { playMusicInfo: { listId: playing == null ? null : 'download' }, playInfo: { playIndex: playing } },
    '@renderer/store/download/state': { downloadStatus },
    '@renderer/store/download/action': {
      getDownloadList: async() => listAll,
      startDownloadTasks: async list => { calls.push(['start', list.map(({ id }) => id)]) },
      pauseDownloadTasks: async list => { calls.push(['pause', list.map(({ id }) => id)]) },
      removeDownloadTasks: async ids => { calls.push(['remove', ids]) },
    },
    '@renderer/components/material/useMusicRowMetrics': { useMusicRowMetrics: () => ({ listItemHeight: ref(60), artworkSize: ref(44) }) },
    './useMenu': { __esModule: true, default: () => ({ menus: [], menuLocation: { x: 0, y: 0 }, isShowItemMenu: ref(false), showMenu: (_, task) => { calls.push(['menu', task.id]) }, menuClick() {} }) },
    './useMusicAdd': { __esModule: true, default: () => ({ isShowListAdd: ref(false), isShowListAddMultiple: ref(false), selectedAddMusicInfo: ref(null), handleShowMusicAddModal() {} }) },
  }
  for (const name of ['useTab', 'useListInfo', 'useList', 'usePlay', 'useTaskActions']) {
    mocks[`./${name}`] = loadModule(path.join(renderer, `views/Download/${name}.js`), mocks)
  }
  mocks['./components/TaskStatus.vue'] = loadVueSfc(path.join(renderer, 'views/Download/components/TaskStatus.vue'), mocks)
  const { root, unmount } = mountNodes(loadVueSfc(path.join(renderer, 'views/Download/index.vue'), mocks).default, {}, app => {
    registerSongList(app)
    app.component('SvgIcon', { props: ['name'], render() { return h('i', { name: this.name }) } })
    app.component('BaseTab', loadVueSfc(path.join(renderer, 'components/base/Tab.vue'), mocks).default)
    app.component('BaseMenu', { render: () => null })
    app.component('CommonListAddModal', { render: () => null })
    app.component('CommonListAddMultipleModal', { render: () => null })
    app.component('MaterialMusicTitleCell', { props: ['title', 'artist'], render() { return h('div', [this.title, ' ', this.artist, this.$slots.default()]) } })
    app.component('BaseVirtualizedList', { props: ['list'], render() { return h('main', this.list.map((item, index) => h('section', { key: item.id }, this.$slots.default({ item, index })))) } })
  })
  t.after(unmount)
  t.after(() => { global.window = previousWindow })
  await nextTick()
  await nextTick()

  const rows = () => root.findAll(node => node.type == 'section')
  const buttons = node => node.findAll(({ type }) => type == 'button')
  return {
    root,
    listAll,
    calls,
    rows,
    row: index => rows()[index].children[0],
    names: () => rows().map(node => /Song (\w+)/.exec(node.textContent)[1]),
    labels: index => buttons(rows()[index]).filter(node => node.label && !node.hasClass('play')).map(node => node.label),
    press: (label, index) => { buttons(index == null ? root : rows()[index]).find(node => (node.label ?? node.textContent.trim()) == label).fire('click') },
    tabs: () => buttons(root).filter(node => node.props.role == 'tab').map(node => node.textContent.trim()),
  }
}

test('each download offers what can be done with it', async t => {
  const { labels, press, calls } = await mountDownloads(t, [
    createTask('a', 'run', { progress: 42, speed: '2.31 MB' }),
    createTask('b', 'waiting'),
    createTask('c', 'pause', { progress: 77 }),
    createTask('d', 'error'),
    createTask('e', 'completed'),
  ])
  assert.deepEqual([0, 1, 2, 3, 4].map(labels), [
    ['list__pause', 'list__file', 'list__remove'],
    ['list__pause', 'list__remove'],
    ['list__start', 'list__file', 'list__remove'],
    ['list__start', 'list__search', 'list__remove'],
    ['list__file', 'list__remove'],
  ])
  press('list__pause', 0)
  press('list__start', 3)
  press('list__search', 3)
  press('list__file', 4)
  press('list__remove', 4)
  press('list__play', 4)
  assert.deepEqual(calls, [['pause', ['a']], ['start', ['d']], ['search', 'Song d Kite'], ['file', '/music/e.flac'], ['remove', ['e']], ['play', 'download', 4]])
})

test('a download shows how far it is, and its quality as a tag', async t => {
  const task = createTask('a', 'run', { progress: 42, speed: '2.31 MB' })
  const low = createTask('b', 'completed')
  low.metadata.quality = '320k'
  low.metadata.reportedQuality = null
  const { row, listAll } = await mountDownloads(t, [task, low])
  const bar = () => row(0).find(node => String(node.props.style?.transform ?? '').startsWith('scaleX'))
  assert.match(row(0).textContent, /FLAC.*text of run2\.31 MB\/s {2}42%/)
  assert.equal(bar().props.style.transform, 'scaleX(0.42)')
  Object.assign(listAll[0], { status: 'pause', statusText: 'paused' })
  await nextTick()
  assert.match(row(0).textContent, /paused42%/)
  listAll[0].progress = 0
  await nextTick()
  assert.equal(bar(), null)

  const tag = row(1).find(node => node.hasClass('badge'))
  assert.deepEqual([tag.textContent, tag.label, tag.hasClass('badge-theme-secondary')], ['320K?', 'quality__unverified', true])
  assert.equal(row(1).find(node => String(node.props.style?.transform ?? '').startsWith('scaleX')), null)
})

test('the tabs count their downloads, and all can be paused or started at once', async t => {
  const { tabs, press, names, calls, listAll, root } = await mountDownloads(t, [
    createTask('a', 'run'), createTask('b', 'waiting'), createTask('c', 'pause'), createTask('d', 'error'), createTask('e', 'completed'),
  ])
  assert.deepEqual(tabs(), ['download__all 5', 'download__running 2', 'download__paused 1', 'download__error 1', 'download__finished 1'])
  press('download__pause_all')
  press('download__start_all')
  assert.deepEqual(calls, [['pause', ['a', 'b']], ['start', ['c', 'd']]])

  press('download__error 1')
  await nextTick()
  assert.deepEqual(names(), ['d'])
  listAll.splice(3, 1)
  await nextTick()
  assert.match(root.textContent, /no_item/)
  listAll.length = 0
  await nextTick()
  assert.match(root.textContent, /download__empty.*download__empty_detail/)
  assert.doesNotMatch(root.textContent, /download__(pause|start)_all/)
})

test('a double click plays a finished download and pauses or starts any other', async t => {
  const { row, calls } = await mountDownloads(t, [createTask('a', 'run'), createTask('b', 'pause'), createTask('c', 'completed')])
  for (const index of [0, 1, 2]) {
    row(index).fire('click')
    row(index).fire('click')
  }
  assert.deepEqual(calls, [['pause', ['a']], ['start', ['b']], ['play', 'download', 2]])
  row(1).fire('contextmenu')
  assert.deepEqual(calls.at(-1), ['menu', 'b'])
})

test('the download that plays is marked by its place in the whole list, not in the open tab', async t => {
  const { row, press } = await mountDownloads(t, [createTask('a', 'pause'), createTask('b', 'completed'), createTask('c', 'completed')], { playing: 2 })
  const marked = () => [0, 1].map(index => !!row(index).props['aria-current'])
  press('download__finished 2')
  await nextTick()
  assert.deepEqual(marked(), [false, true])
})
