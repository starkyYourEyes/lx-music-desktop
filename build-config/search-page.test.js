const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadModule = require('../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')

const { h, nextTick, reactive, shallowReactive } = vue
const renderer = path.resolve(__dirname, '../src/renderer')
const load = (file, mocks = {}) => loadVueSfc(path.join(renderer, file), { '@common/utils/vueTools': vue, ...mocks }).default
const settle = async() => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const buttons = node => node.findAll(({ type }) => type == 'button')

const mountStart = (t, { hot = true, history = true, words = [], getList }) => {
  const props = reactive({ visible: true, source: 'kw' })
  const historyList = shallowReactive([...words])
  const searches = []
  const BlankView = load('views/Search/components/BlankView.vue', {
    '@renderer/store/search/state': { historyList },
    '@renderer/store/search/action': {
      getHistoryList: async() => historyList,
      removeHistoryWord: index => { historyList.splice(index, 1) },
      clearHistoryList: () => { historyList.length = 0 },
    },
    '@renderer/store/hotSearch': { getList },
    '@renderer/store/setting': { appSetting: { 'search.isShowHotSearch': hot, 'search.isShowHistorySearch': history } },
    '@common/utils/vueRouter': { useRouter: () => ({ replace: ({ query }) => { searches.push(query.text) } }) },
  })
  const { root, unmount } = mountNodes({ render: () => h('div', [h(BlankView, props)]) }, {}, app => {
    app.component('SvgIcon', { render: () => h('i') })
    app.component('Transition', { render() { return this.$slots.default() } })
    app.component('CommonSectionHead', load('components/common/SectionHead.vue'))
    app.component('CommonEmptyState', load('components/common/EmptyState.vue'))
  })
  t.after(unmount)
  const headings = () => root.findAll(node => node.type == 'h3').map(node => node.textContent.trim())
  return { root, props, searches, headings }
}

test('the start page of the search offers the last words, one by one or all to be cleared', async t => {
  const { root, searches, headings } = mountStart(t, { words: ['Kite', 'Late night'], getList: async() => [] })
  await settle()
  assert.deepEqual(headings(), ['history_search'])
  const word = text => buttons(root).find(node => node.textContent.trim() == text)
  const remove = () => buttons(root).filter(node => node.label == 'history_remove')

  word('Kite').fire('click')
  assert.deepEqual(searches, ['Kite'])
  remove()[0].fire('click')
  await nextTick()
  assert.deepEqual([word('Kite'), searches.length], [undefined, 1], 'taking a word away does not search for it')
  buttons(root).find(node => node.label == 'history_clear').fire('click')
  await nextTick()
  assert.deepEqual([headings(), root.textContent.includes('search__welcome')], [[], true])
})

test('the hot words belong to the source that is chosen, also when an earlier one answers late', async t => {
  t.mock.method(console, 'log', () => {})
  const requests = []
  const getList = source => new Promise((resolve, reject) => { requests.push({ source, resolve, reject }) })
  const { root, props, searches, headings } = mountStart(t, { getList })
  const words = () => root.findAll(node => node.type == 'li').map(node => node.textContent.trim())
  props.source = 'tx'
  await nextTick()
  requests[1].resolve(['Second'])
  await settle()
  requests[0].resolve(['First'])
  await settle()
  assert.deepEqual([requests.map(({ source }) => source), headings(), words()], [['kw', 'tx'], ['search__hot_search'], ['1Second']])
  buttons(root)[0].fire('click')
  assert.deepEqual(searches, ['Second'])

  props.source = 'kg'
  await nextTick()
  requests[2].reject(new Error('timeout'))
  await settle()
  assert.deepEqual([headings(), root.textContent.trim()], [[], 'search__welcome'], 'the words of another source would be wrong here')
})

test('with both lists switched off the start page says where they can be switched on', async t => {
  let requests = 0
  const { root } = mountStart(t, { hot: false, history: false, words: ['Kite'], getList: async() => { requests++; return ['Hot'] } })
  await settle()
  assert.equal(requests, 0)
  assert.match(root.textContent, /search__welcome.*search__welcome_detail/)
  assert.doesNotMatch(root.textContent, /Kite|Hot/)
})

/** The two stores of the search are alike: songs and playlists, one source or all of them. */
const stores = [
  { name: 'songs', file: 'store/search/music/action.ts', wrap: search => ({ musicSearch: { search } }) },
  { name: 'playlists', file: 'store/search/songlist/action.ts', wrap: search => ({ songList: { search } }) },
]
const createStore = (t, { file, wrap }, searches) => {
  t.mock.method(console, 'log', () => {})
  global.window = { i18n: { t: key => key } }
  t.after(() => { delete global.window })
  const names = Object.keys(searches)
  const createInfo = () => ({ list: [], total: 0, page: 1, limit: 30, key: null, noItemLabel: '' })
  const listInfos = Object.fromEntries([...names, 'all'].map(name => [name, createInfo()]))
  const { search } = loadModule(path.join(renderer, file), {
    '@common/utils/vueTools': { ...vue, markRawList: list => list },
    '@renderer/utils/musicSdk': Object.fromEntries(names.map(name => [name, wrap(searches[name])])),
    '@renderer/utils': { deduplicationList: list => list, toNewMusicInfo: info => info },
    '@common/utils/common': { similar: () => 0, sortInsert: (list, item) => { list.push(item) } },
    './state': { sources: [...names, 'all'], maxPages: {}, listInfos },
  })
  return { search, listInfos }
}
const found = source => async(text, page, limit) => ({ list: [{ id: `${source}-1`, name: text, singer: '' }], allPage: 1, total: 1, limit, source })
const nothing = source => async(text, page, limit) => ({ list: [], allPage: 1, total: 0, limit, source })
const failing = async() => { throw new Error('timeout') }

for (const store of stores) {
  test(`searching all sources for ${store.name} tells "nothing found" from "could not search"`, async t => {
    const labelOf = async searches => {
      const { search, listInfos } = createStore(t, store, searches)
      const list = await search('Kite', 1, 'all')
      return [list.length, listInfos.all.noItemLabel]
    }
    assert.deepEqual(await labelOf({ kw: found('kw'), kg: failing }), [1, ''])
    assert.deepEqual(await labelOf({ kw: nothing('kw'), kg: failing }), [0, 'search__no_result'])
    assert.deepEqual(await labelOf({ kw: failing, kg: failing }), [0, 'list__load_failed'])
  })

  test(`a search for ${store.name} that failed can be repeated`, async t => {
    let isOnline = false
    const { search, listInfos } = createStore(t, store, { kw: (...args) => (isOnline ? found('kw') : failing)(...args) })
    for (const source of ['kw', 'all']) {
      isOnline = false
      await search('Kite', 1, source).catch(() => {})
      assert.equal(listInfos[source].noItemLabel, 'list__load_failed')
      isOnline = true
      const promise = search('Kite', 1, source)
      assert.equal(listInfos[source].noItemLabel, 'list__loading')
      assert.deepEqual([(await promise).length, listInfos[source].noItemLabel], [1, ''])
    }
  })
}
