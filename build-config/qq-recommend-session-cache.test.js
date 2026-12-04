const assert = require('node:assert/strict')
const test = require('node:test')
const vue = require('vue')
const loadTs = require('../scripts/test-utils/load-ts-module')

const song = id => ({ id, source: 'tx', name: id, singer: 'Singer', meta: {} })
const deferred = () => {
  let resolve
  const promise = new Promise(_resolve => { resolve = _resolve })
  return { promise, resolve }
}

const createHarness = (t, beforeResponse = async() => {}) => {
  const appScope = vue.effectScope()
  t.after(() => appScope.stop())
  const settings = vue.reactive({ 'performance.features.qqRecommend': 'onDemand', 'recommend.qqGuessLikeApiVersion': 'new' })
  const accountKey = vue.ref('account-A')
  const calls = { guess: 0, brush: 0, daily: 0, home: 0 }
  const access = appScope.run(() => loadTs('src/renderer/core/features/recommendationAccess.ts', {
    vue,
    '@common/performance/featurePolicy': { getFeatureMode: (setting, feature) => setting[`performance.features.${feature}`] ?? 'onDemand' },
    '@renderer/store/setting': { appSetting: settings },
    '@common/rendererIpc': { rendererInvoke: async() => {} },
    '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: {} },
  }))
  const fetch = async key => {
    const count = ++calls[key]
    const owner = accountKey.value
    await beforeResponse(key, count)
    return key == 'home' ? { title: `${owner}-${count}` } : [song(`${owner}-${key}-${count}`)]
  }
  const mocks = {
    '@common/utils/vueTools': { ...vue, markRawList: list => list },
    '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
    '@renderer/core/features/recommendationAccess': access,
    '@renderer/core/player': {},
    '@renderer/store/list/action': {},
    '@renderer/store/list/state': { tempListMeta: { id: '' } },
    '@renderer/store/player/action': {},
    '@renderer/store/player/state': { playInfo: {}, playMusicInfo: {} },
    '@renderer/store/setting': { appSetting: settings },
    '@renderer/store/qqMusic': { getQQMusicAccountKey: () => accountKey.value, initQQMusicAccount: async() => {} },
    '@renderer/views/Recommend/constants': {},
    '@renderer/utils/ipc': {
      getQQMusicGuessLikeSongs: async() => fetch('guess'),
      getQQMusicBrushSongs: async() => fetch('brush'),
      getQQMusicDailyRecommendSongs: async() => fetch('daily'),
      getQQMusicHomeRecommendation: async() => fetch('home'),
    },
  }
  for (const folder of ['qqGuessLike', 'qqBrushMode', 'qqDailyRecommend']) {
    const state = loadTs(`src/renderer/store/${folder}/state.ts`, mocks)
    mocks[`@renderer/store/${folder}/state`] = state
    mocks[`@renderer/store/${folder}/action`] = loadTs(`src/renderer/store/${folder}/action.ts`, { ...mocks, './state': state })
  }
  const factories = [
    loadTs('src/renderer/views/Recommend/useQQGuessLikeData.ts', mocks).useQQGuessLikeData,
    loadTs('src/renderer/views/QQRecommend/useQQBrushModeData.ts', mocks).useQQBrushModeData,
    loadTs('src/renderer/views/QQRecommend/useQQDailyRecommendData.ts', mocks).useQQDailyRecommendData,
    loadTs('src/renderer/views/QQRecommend/useQQHomeRecommendData.ts', mocks).useQQHomeRecommendData,
  ]
  const { useQQRadioCardSong } = loadTs('src/renderer/views/QQRecommend/useQQRadioCardSong.ts', mocks)
  const mount = () => {
    const scope = vue.effectScope()
    t.after(() => scope.stop())
    const pages = scope.run(() => factories.map(factory => factory({ accountKey })))
    return {
      scope,
      pages,
      load: async(force = false) => Promise.all(pages.map(page => page.load(force))),
      snapshot: () => pages.map(page => page.data ? page.data.value?.title : page.songs.value.map(item => item.id)),
    }
  }
  return { mount, calls, settings, accountKey, useQQRadioCardSong }
}

test('QQ recommendations survive page disposal and reload only on manual refresh or a new app session', async t => {
  const h = createHarness(t)
  const first = h.mount()
  await first.load()
  const initial = first.snapshot()
  first.scope.stop()

  const second = h.mount()
  await second.load()
  assert.deepEqual(second.snapshot(), initial)
  assert.deepEqual(h.calls, { guess: 1, brush: 1, daily: 1, home: 1 })

  await second.load(true)
  const refreshed = second.snapshot()
  assert.notDeepEqual(refreshed, initial)
  second.scope.stop()
  const third = h.mount()
  await third.load()
  assert.deepEqual(third.snapshot(), refreshed)
  assert.deepEqual(h.calls, { guess: 2, brush: 2, daily: 2, home: 2 })

  h.accountKey.value = 'account-B'
  third.pages.forEach(page => page.clear())
  await third.load()
  assert.match(third.pages[3].data.value.title, /^account-B-/)
  for (const page of third.pages.slice(0, 3)) assert.match(page.songs.value[0].id, /^account-B-/)

  const restarted = createHarness(t)
  await restarted.mount().load()
  assert.deepEqual(restarted.calls, { guess: 1, brush: 1, daily: 1, home: 1 })
})

for (const returnBeforeResponse of [true, false]) {
  test(`QQ pending requests survive navigation when returning ${returnBeforeResponse ? 'before' : 'after'} they complete`, async t => {
    const response = deferred()
    const h = createHarness(t, async() => response.promise)
    const first = h.mount()
    const pending = first.load()
    first.scope.stop()
    let second
    let reloading
    if (returnBeforeResponse) {
      second = h.mount()
      reloading = second.load()
    }
    response.resolve()
    await pending
    if (!second) {
      second = h.mount()
      reloading = second.load()
    }
    await reloading
    assert.deepEqual(h.calls, { guess: 1, brush: 1, daily: 1, home: 1 })
    assert.equal(second.pages[3].data.value.title, 'account-A-1')
    for (const page of second.pages.slice(0, 3)) assert.equal(page.songs.value.length, 1)
  })
}

for (const disableWhilePending of [true, false]) {
  test(`disabling QQ recommendations off-page clears ${disableWhilePending ? 'pending requests' : 'cached data'}`, async t => {
    const response = deferred()
    const h = createHarness(t, async() => response.promise)
    const first = h.mount()
    const pending = first.load()
    if (!disableWhilePending) {
      response.resolve()
      await pending
    }
    first.scope.stop()
    h.settings['performance.features.qqRecommend'] = 'off'
    h.settings['performance.features.qqRecommend'] = 'onDemand'
    response.resolve()
    await pending
    const second = h.mount()
    await second.load()
    assert.deepEqual(h.calls, { guess: 2, brush: 2, daily: 2, home: 2 })
    assert.equal(second.pages[3].data.value.title, 'account-A-2')
  })
}

test('returning during a manual home refresh joins it and stale responses cannot overwrite the session cache', async t => {
  const oldRefresh = deferred()
  const currentRefresh = deferred()
  const h = createHarness(t, async(key, count) => {
    if (key == 'home' && count == 2) await oldRefresh.promise
    if (key == 'home' && count == 3) await currentRefresh.promise
  })
  const first = h.mount()
  await first.load()
  const oldPending = first.pages[3].load(true)
  first.scope.stop()
  const second = h.mount()
  const joined = second.pages[3].load()
  assert.equal(h.calls.home, 2)
  const newest = second.pages[3].load(true)
  currentRefresh.resolve()
  await newest
  oldRefresh.resolve()
  await Promise.all([oldPending, joined])
  assert.equal(second.pages[3].data.value.title, 'account-A-3')
  second.scope.stop()
  const third = h.mount()
  await third.load()
  assert.equal(third.pages[3].data.value.title, 'account-A-3')
  assert.equal(h.calls.home, 3)
})

test('QQ radio card song history survives disposal and is cleared when disabled off-page', t => {
  const h = createHarness(t)
  const first = h.mount()
  const currentSong = vue.ref(song('last-played'))
  first.scope.run(() => h.useQQRadioCardSong('guessLike', { accountKey: h.accountKey, currentSong }))
  currentSong.value = null
  first.scope.stop()
  const second = h.mount()
  const card = second.scope.run(() => h.useQQRadioCardSong('guessLike', { accountKey: h.accountKey, currentSong }))
  assert.equal(card.song.value.id, 'last-played')
  second.scope.stop()
  h.settings['performance.features.qqRecommend'] = 'off'
  h.settings['performance.features.qqRecommend'] = 'onDemand'
  const third = h.mount()
  const cleared = third.scope.run(() => h.useQQRadioCardSong('guessLike', { accountKey: h.accountKey, currentSong }))
  assert.equal(cleared.song.value, null)
})
