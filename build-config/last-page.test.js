const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const vueRouter = require('vue-router')
const load = require('../scripts/test-utils/load-ts-module')
const loadAsyncModule = require('../scripts/test-utils/load-async-module')
const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')

const views = path.join(__dirname, '../src/renderer/views')
const settle = () => new Promise(resolve => { setTimeout(resolve, 10) })
const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((...handlers) => { [resolve, reject] = handlers })
  return { promise, resolve, reject }
}

/**
 * The real router, with the real guards of the pages that read something before they open. They get it when the test
 * says so. Of all other pages only the address matters.
 */
const createPages = () => {
  const settings = deferred()
  const broken = new Set()
  const readSetting = async() => settings.promise.then(() => ({ source: 'kw', type: 'music', boardId: 'kw__16', tagId: '', sortId: 'new' }))
  const nothing = () => {}
  const router = {}
  const mocks = {
    '@renderer/router': router,
    '@common/utils/vueTools': vue,
    '@common/constants': { LIST_IDS: { DEFAULT: 'default', WEBDAV: 'webdav', LOVE: 'love' } },
    '@renderer/utils/data': {
      getSearchSetting: readSetting,
      getLeaderboardSetting: readSetting,
      getSongListSetting: readSetting,
      getListPrevSelectId: async() => settings.promise.then(() => 'love'),
      setSearchSetting: nothing,
      setLeaderboardSetting: nothing,
      setSongListSetting: nothing,
    },
    '@renderer/store/search/state': { searchText: vue.ref(''), useMusicFreeSearch: vue.ref(false) },
    '@renderer/store/search/music': { sources: [] },
    '@renderer/store/songList/state': { sources: [], listInfo: {}, isVisibleListDetail: vue.ref(false) },
  }
  const loadPage = name => {
    if (broken.has(name)) throw new Error(name + ' is damaged')
    if (!/^(Search|Leaderboard|List|songList\/List)\/index\.vue$/.test(name)) return { __esModule: true, default: { render: nothing } }
    const file = path.join(views, name)
    const imports = [...fs.readFileSync(file, 'utf8').matchAll(/ from '([^']+)'/g)].map(([, request]) => [request, {}])
    return loadVueSfc(file, { vue, ...Object.fromEntries(imports), ...mocks })
  }
  Object.assign(router, loadAsyncModule('src/renderer/router.ts', request => {
    if (request.startsWith('./views/')) return loadPage(request.replace('./views/', ''))
    return {
      vue,
      'vue-router': { ...vueRouter, createWebHashHistory: vueRouter.createMemoryHistory },
      '@renderer/store/setting': { appSetting: {} },
      '@common/performance/featurePolicy': { getFeatureForPath: () => null, isFeatureEnabled: () => true },
      '@renderer/core/features/recommendations': { loadRecommendationPage: nothing, noteFeaturePageLoaded: nothing },
    }[request]
  }))
  return { router: router.default, module: router, settings, broken }
}

/** The app at its start: the router is on the way to the start page, the search. */
const startApp = async({ handleArguments = () => {}, broken = [] } = {}) => {
  const pages = createPages()
  const { router } = pages
  for (const name of broken) pages.broken.add(name)
  const lastPage = deferred()
  const data = deferred()
  const saved = []
  const nothing = () => () => {}
  const mocks = {
    '@renderer/utils/ipc': { getEnvParams: async() => ({ cmdParams: {} }), getViewPrevState: async() => lastPage.promise, sendInited() {} },
    '@renderer/utils/data': { saveViewPrevState: state => { saved.push(state) } },
    '@renderer/store': { proxy: {}, isFullscreen: {}, themeId: {} },
    '@renderer/store/setting': { appSetting: {} },
    '@common/utils/vueRouter': { useRouter: () => router },
    './useHandleEnvParams': () => () => { handleArguments(router) },
    './useDataInit': () => async() => data.promise,
    './useParty': () => async() => {},
    './listAutoUpdate': () => {},
    '@renderer/router': pages.module,
    get './useLastPage'() { return load('src/renderer/core/useApp/useLastPage.ts', mocks) },
  }
  for (const name of ['useSync', 'useOpenAPI', 'useStatusbarLyric', 'useEventListener', 'useDeeplink', 'usePlayer', 'useSettingSync']) mocks['./' + name] = nothing

  router.push('/').catch(() => {})
  load('src/renderer/core/useApp/index.ts', mocks).default()
  await settle()
  return { ...pages, lastPage, data, saved, page: () => router.currentRoute.value.fullPath }
}

const list = { url: '/list', query: { id: 'userlist_1' } }

test('the page that was opened last stays open, also when the one before it was still reading its settings', async() => {
  for (const slow of ['/search', '/search?text=abc', '/leaderboard', '/songList/list', '/list']) {
    const { router, settings } = createPages()
    await router.push('/download')
    const opened = router.push(slow)
    await settle()
    router.push('/setting?name=SettingAbout')
    await settle()
    settings.resolve()
    await opened
    assert.equal(router.currentRoute.value.fullPath, '/setting?name=SettingAbout', slow + ' before it')

    await router.push(slow)
    assert.equal(router.currentRoute.value.path, slow.split('?')[0], 'and that one still opens')
    assert.notEqual(Object.keys(router.currentRoute.value.query).length, 0, 'with what it has read')
  }
})

test('the last page opens, whether it is known before or after the start page is open', async() => {
  for (const order of [['lastPage', 'settings'], ['settings', 'lastPage']]) {
    const app = await startApp()
    for (const name of order) {
      app[name].resolve(list)
      await settle()
    }
    assert.equal(app.page(), '/list?id=userlist_1', order.join(' first, then '))
  }
})

test('the start page is not saved in the place of the last page, the pages after it are', async() => {
  const app = await startApp()
  app.settings.resolve()
  await settle()
  assert.equal(app.router.currentRoute.value.path, '/search')
  assert.deepEqual(app.saved, [], 'a start that takes long has not read the last page yet')

  app.lastPage.resolve(list)
  await settle()
  app.router.push('/leaderboard')
  await app.router.push('/setting?name=SettingAbout')
  await app.router.push('/songList/detail?id=1')
  await settle()
  assert.deepEqual(app.saved, [list, { url: '/setting', query: { name: 'SettingAbout' } }], 'neither is one that did not open, nor an online playlist')
})

test('a page that was asked for during the start stays open and is saved, whenever the last page is known', async() => {
  for (const order of [['lastPage', 'click', 'settings'], ['click', 'lastPage', 'settings'], ['click', 'settings', 'lastPage'], ['settings', 'click', 'lastPage']]) {
    for (const asked of ['/setting', '/search?text=abc', '/leaderboard']) {
      const app = await startApp()
      for (const name of order) {
        if (name == 'click') app.router.push(asked)
        else app[name].resolve(list)
        await settle()
      }
      assert.equal(app.page().slice(0, asked.length), asked, order.join(', then '))
      const { path: url, query } = app.router.currentRoute.value
      assert.deepEqual(app.saved.at(-1), { url, query: { ...query } })
    }
  }
})

test('start arguments and links wait for no page, and the page they ask for stays open', async() => {
  for (const order of [['data', 'lastPage'], ['lastPage', 'data']]) {
    let handled = false
    const app = await startApp({ handleArguments: router => { handled = true; router.push('/setting') } })
    for (const name of order) {
      app[name].resolve(list)
      await settle()
      if (name == 'data') assert.ok(handled, 'neither the start page nor the last page has opened yet')
    }
    app.settings.resolve()
    await settle()
    assert.equal(app.page(), '/setting', order.join(' first, then '))
  }
})

test('without a last page the start page stays, and pages are saved', async t => {
  t.mock.method(console, 'error', () => {})
  const app = await startApp()
  app.settings.resolve()
  app.lastPage.reject(new Error('the database is damaged'))
  await settle()
  assert.equal(app.router.currentRoute.value.path, '/search')
  await app.router.push('/setting')
  assert.deepEqual(app.saved, [{ url: '/setting', query: {} }])
})

test('the start page comes back when the last page does not open', async t => {
  t.mock.method(console, 'error', () => {})
  const app = await startApp({ broken: ['List/index.vue'] })
  app.lastPage.resolve(list)
  await settle()
  app.settings.resolve()
  await settle()
  assert.equal(app.router.currentRoute.value.path, '/search')
})
