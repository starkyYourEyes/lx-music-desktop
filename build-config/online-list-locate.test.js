const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '..')
const song = (id, source = 'tx') => ({ id, source, name: id, meta: {} })
const deferred = () => {
  let resolvePromise
  const promise = new Promise(resolve => { resolvePromise = resolve })
  return { promise, resolve: resolvePromise }
}

const createHarness = (t, options = {}) => {
  const props = vue.reactive({
    list: [song('one'), song('two'), song('three')],
    listContextId: 'tx__211111',
    page: 1,
    limit: 30,
    total: 3,
    noItem: '',
    ...options.props,
  })
  const playInfo = vue.reactive({ playerListId: 'temp', playerPlayIndex: 1, ...options.playInfo })
  const playMusicInfo = vue.shallowReactive({
    musicInfo: song('two'), listId: 'temp', isTempPlay: false, ...options.playMusicInfo,
  })
  const tempListMeta = { id: options.queueContext ?? 'tx__211111' }
  const scrolls = []
  const listRef = vue.shallowRef({
    $el: { clientHeight: 400 },
    scrollToIndex: (index, offset, animate, onEnd) => {
      scrolls.push({ index, offset, animate, onEnd })
      if (!options.deferScroll) onEnd(true)
    },
  })
  const lifecycle = []
  const useLocateCurrent = loadTsModule(path.join(root, 'src/renderer/components/material/OnlineList/useLocateCurrent.ts'), {
    '@common/utils/vueTools': { ...vue, onBeforeUnmount: callback => lifecycle.push(callback) },
    '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
    '@renderer/store/player/state': { playInfo, playMusicInfo },
    '@renderer/store/list/state': { tempListMeta },
  }).default
  const scope = vue.effectScope()
  const api = scope.run(() => useLocateCurrent({ props, listRef, listItemHeight: vue.ref(52) }))
  const unmount = () => { lifecycle.forEach(callback => callback()); scope.stop() }
  t.after(unmount)
  return { api, props, playInfo, playMusicInfo, tempListMeta, listRef, scrolls, unmount }
}

test('locates by song identity, centers the row, and clears its highlight after 1.6 seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = createHarness(t, { playInfo: { playerPlayIndex: 0 } })
  assert.equal(h.api.canLocateCurrent.value, true)
  assert.equal(h.api.isCurrentPlayingRow(h.props.list[0]), false)
  assert.equal(h.api.isCurrentPlayingRow(h.props.list[1]), true)
  await h.api.handleLocateCurrent()
  assert.deepEqual(h.scrolls.map(({ index, offset, animate }) => ({ index, offset, animate })), [
    { index: 1, offset: -174, animate: true },
  ])
  assert.equal(h.api.locatingCurrentIndex.value, 1)
  assert.equal(h.api.isLocatingCurrent.value, false)
  t.mock.timers.tick(1600)
  assert.equal(h.api.locatingCurrentIndex.value, -1)
})

test('single-song playback can be located without making its playlist the active queue', async t => {
  const h = createHarness(t, {
    playMusicInfo: { listId: null, isTempPlay: true },
    playInfo: { playerListId: 'another-list', playerPlayIndex: -1 },
    queueContext: 'another-list',
  })
  await h.api.handleLocateCurrent()
  assert.equal(h.scrolls[0].index, 1)
  assert.equal(h.playInfo.playerListId, 'another-list')
})

test('download playback is matched to the underlying song', async t => {
  const h = createHarness(t, {
    playMusicInfo: { musicInfo: { id: 'download-two', progress: 100, metadata: { musicInfo: song('two') } } },
  })
  await h.api.handleLocateCurrent()
  assert.equal(h.scrolls[0].index, 1)
})

for (const [name, options] of [
  ['no playing song', { playMusicInfo: { musicInfo: null } }],
  ['a different platform with the same song id', { playMusicInfo: { musicInfo: song('two', 'wy') } }],
  ['a song absent from the visible page', { playMusicInfo: { musicInfo: song('missing') } }],
  ['a loading or failed page', { props: { noItem: 'Loading' } }],
  ['search results without a playlist context', { props: { listContextId: '' } }],
]) {
  test(`hides the locator for ${name}`, async t => {
    const h = createHarness(t, options)
    assert.equal(h.api.canLocateCurrent.value, false)
    await h.api.handleLocateCurrent()
    assert.equal(h.scrolls.length, 0)
  })
}

test('loads the playing song page before scrolling and ignores repeated clicks while loading', async t => {
  const loading = deferred()
  const pages = []
  const h = createHarness(t, {
    props: {
      list: [song('one'), song('two')],
      limit: 2,
      total: 6,
      loadPageForLocate: async page => {
        pages.push(page)
        h.props.noItem = 'Loading'
        await loading.promise
        h.props.page = page
        h.props.list = [song('five'), song('six')]
        h.props.noItem = ''
      },
    },
    playMusicInfo: { musicInfo: song('six') },
    playInfo: { playerPlayIndex: 5 },
  })
  assert.equal(h.api.canLocateCurrent.value, true)
  const locating = h.api.handleLocateCurrent()
  assert.equal(h.api.isLocatingCurrent.value, true)
  await h.api.handleLocateCurrent()
  assert.deepEqual(pages, [3])
  assert.equal(h.scrolls.length, 0)
  loading.resolve()
  await locating
  assert.equal(h.scrolls[0].index, 1)
  assert.equal(h.api.locatingCurrentIndex.value, 1)
})

test('does not use an unrelated queue or temporary single-song index to choose another page', async t => {
  const pages = []
  const h = createHarness(t, {
    props: { list: [song('one')], limit: 1, total: 6, loadPageForLocate: async page => pages.push(page) },
    playMusicInfo: { musicInfo: song('six'), isTempPlay: true },
    playInfo: { playerPlayIndex: 5 },
  })
  assert.equal(h.api.canLocateCurrent.value, false)
  h.tempListMeta.id = 'another-playlist'
  h.playMusicInfo.isTempPlay = false
  assert.equal(h.api.canLocateCurrent.value, false)
  await h.api.handleLocateCurrent()
  assert.deepEqual(pages, [])
})

test('rechecks song identity after a page load instead of highlighting its old queue index', async t => {
  const h = createHarness(t, {
    props: {
      list: [song('one')],
      limit: 1,
      total: 2,
      loadPageForLocate: async page => { h.props.page = page; h.props.list = [song('replacement')] },
    },
  })
  await h.api.handleLocateCurrent()
  assert.equal(h.scrolls.length, 0)
  assert.equal(h.api.locatingCurrentIndex.value, -1)
  assert.equal(h.api.isLocatingCurrent.value, false)
})

for (const change of ['song', 'playlist', 'unmount']) {
  test(`ignores a delayed scroll completion after changing ${change}`, async t => {
    const h = createHarness(t, { deferScroll: true })
    const locating = h.api.handleLocateCurrent()
    await vue.nextTick()
    assert.equal(h.scrolls.length, 1)
    if (change == 'song') h.playMusicInfo.musicInfo = song('three')
    else if (change == 'playlist') h.props.listContextId = 'tx__different'
    else h.unmount()
    h.scrolls[0].onEnd(true)
    await locating
    assert.equal(h.api.locatingCurrentIndex.value, -1)
    assert.equal(h.api.isLocatingCurrent.value, false)
  })
}

test('changing song during a page load does not scroll to the stale song', async t => {
  const loading = deferred()
  const h = createHarness(t, {
    props: { list: [song('one')], limit: 1, total: 2, loadPageForLocate: async() => loading.promise },
  })
  const locating = h.api.handleLocateCurrent()
  h.playMusicInfo.musicInfo = song('one')
  loading.resolve()
  await locating
  assert.equal(h.scrolls.length, 0)
  assert.equal(h.api.isLocatingCurrent.value, false)
})

test('canceled scrolling does not highlight a song and allows retrying', async t => {
  const h = createHarness(t, { deferScroll: true })
  const locating = h.api.handleLocateCurrent()
  await vue.nextTick()
  h.scrolls[0].onEnd('canceled')
  await locating
  assert.equal(h.api.locatingCurrentIndex.value, -1)
  const retry = h.api.handleLocateCurrent()
  await vue.nextTick()
  h.scrolls[1].onEnd(true)
  await retry
  assert.equal(h.api.locatingCurrentIndex.value, 1)
  h.playMusicInfo.musicInfo = null
  assert.equal(h.api.locatingCurrentIndex.value, -1)
  assert.equal(h.api.canLocateCurrent.value, false)
})

test('a failed page load releases the locate button without scrolling', async t => {
  const log = t.mock.method(console, 'warn', () => {})
  const h = createHarness(t, {
    props: {
      list: [song('one')],
      limit: 1,
      total: 2,
      loadPageForLocate: async() => { throw new Error('network unavailable') },
    },
  })
  await h.api.handleLocateCurrent()
  assert.equal(log.mock.callCount(), 1)
  assert.equal(h.api.isLocatingCurrent.value, false)
  assert.equal(h.scrolls.length, 0)
})

for (const provider of ['songList/Detail', 'Leaderboard/MusicList']) {
  test(`${provider} page loading can preserve the locate scroll position`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const reads = []
    const store = { getAndSetListDetail: async(...args) => reads.push(args) }
    const useList = loadTsModule(path.join(root, `src/renderer/views/${provider}/useList.ts`), {
      '@common/utils/vueTools': vue,
      '@renderer/store/songList/action': store,
      '@renderer/store/songList/state': { listDetailInfo: {} },
      '@renderer/store/leaderboard/action': store,
      '@renderer/store/leaderboard/state': { listDetailInfo: {} },
      './action': { playSongListDetail() {} },
      '../action': { playSongListDetail() {} },
    }).default
    const list = useList()
    let scrolledToTop = 0
    list.listRef.value = { scrollToTop: () => scrolledToTop++ }
    if (provider == 'songList/Detail') await list.getListData('tx', '211111', 2, false, false)
    else await list.getList('board', 2, false)
    t.mock.timers.runAll()
    assert.equal(scrolledToTop, 0)
    if (provider == 'songList/Detail') await list.getListData('tx', '211111', 1, false)
    else await list.getList('board', 1)
    t.mock.timers.runAll()
    assert.equal(scrolledToTop, 1)
    assert.equal(reads.length, 2)
  })
}
