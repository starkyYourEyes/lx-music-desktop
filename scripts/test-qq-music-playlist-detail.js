const assert = require('node:assert')
const path = require('node:path')
const loadTsModule = require('./qq-music-test-loader')

const root = path.resolve(__dirname, '..')
const deferred = () => {
  let resolve
  const promise = new Promise(promiseResolve => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

const normalizedSong = id => ({
  id: `tx_${id}`,
  name: `Song ${id}`,
  source: 'tx',
  meta: { id },
})

const detail = (id, name) => ({
  id,
  source: 'tx',
  list: [normalizedSong(name)],
  total: 1,
  page: 1,
  limit: 1,
  key: null,
  desc: null,
  info: { name, img: '', desc: null, author: '', play_count: '' },
  noItemLabel: '',
})

const testRendererPrefersAuthenticatedDetailAndFallsBack = async() => {
  const calls = { qq: [], legacy: [] }
  const listState = {
    tags: {},
    listInfo: {},
    listDetailInfo: {},
    selectListInfo: {},
    isVisibleListDetail: { value: false },
    openSongListInputInfo: {},
  }
  const action = loadTsModule(
    path.join(root, 'src/renderer/store/songList/action.ts'),
    {
      '@renderer/utils': {
        deduplicationList: list => list,
        toNewMusicInfo: music => ({ ...music, converted: true }),
      },
      '@renderer/utils/musicSdk': {
        tx: {
          songList: {
            getListDetail: async(id, page) => {
              calls.legacy.push({ id, page })
              return detail(id, 'legacy')
            },
          },
        },
      },
      '@renderer/utils/ipc': {
        getNeteasePlaylistDetail: async() => {
          throw new Error('NetEase should not load')
        },
        getQQMusicPlaylistDetail: async(id, page) => {
          calls.qq.push({ id, page })
          if (id == '211207') throw new Error('temporary QQ failure')
          return detail(id, 'authenticated')
        },
      },
      '@renderer/store/qqMusic': { getQQMusicAccountKey: () => 'account-a' },
      '@renderer/store/dailyRecommend/action': {
        getDailyRecommendPlaylistDetail: async() => detail('daily', 'netease daily'),
        loadDailyRecommendSongs: async() => [],
      },
      '@renderer/store/dailyRecommend/state': { DAILY_RECOMMEND_TEMP_LIST_ID: 'daily' },
      '@renderer/store/qqDailyRecommend/action': {
        getQQDailyRecommendPlaylistDetail: async() => detail('qq_daily_30', 'QQ daily'),
      },
      '@renderer/store/qqDailyRecommend/state': {
        QQ_DAILY_RECOMMEND_LIST_ID: 'qq_daily_30',
        qqDailyRecommendGeneration: { value: 0 },
      },
      '@common/utils/vueTools': {
        markRaw: value => value,
        markRawList: value => value,
      },
      './state': listState,
    },
  )

  const authenticated = await action.getListDetail('211111', 'tx', 1)
  assert.deepStrictEqual(calls.qq, [{ id: '211111', page: 1 }])
  assert.deepStrictEqual(calls.legacy, [])
  assert.strictEqual(authenticated.info.name, 'authenticated')
  assert.strictEqual(authenticated.list[0].id, 'tx_authenticated')

  const originalWarn = console.warn
  console.warn = () => {}
  let fallback
  try {
    fallback = await action.getListDetail('211207', 'tx', 1)
  } finally {
    console.warn = originalWarn
  }
  assert.deepStrictEqual(calls.qq, [
    { id: '211111', page: 1 },
    { id: '211207', page: 1 },
  ])
  assert.deepStrictEqual(calls.legacy, [{ id: '211207', page: 1 }])
  assert.strictEqual(fallback.info.name, 'legacy')
}

const testAccountSwitchDoesNotCacheStalePlaylistDetail = async() => {
  let accountKey = 'account-a'
  let requestCalls = 0
  const accountARequest = deferred()
  const action = loadTsModule(
    path.join(root, 'src/renderer/store/songList/action.ts'),
    {
      '@renderer/utils': { deduplicationList: list => list, toNewMusicInfo: music => music },
      '@renderer/utils/musicSdk': {
        tx: { songList: { getListDetail: async() => detail('legacy', 'legacy') } },
      },
      '@renderer/utils/ipc': {
        getNeteasePlaylistDetail: async() => detail('netease', 'netease'),
        getQQMusicPlaylistDetail: async(id) => {
          requestCalls++
          return requestCalls == 1 ? accountARequest.promise : detail(id, 'account-b')
        },
      },
      '@renderer/store/qqMusic': { getQQMusicAccountKey: () => accountKey },
      '@renderer/store/dailyRecommend/action': {
        getDailyRecommendPlaylistDetail: async() => detail('daily', 'netease daily'),
        loadDailyRecommendSongs: async() => [],
      },
      '@renderer/store/dailyRecommend/state': { DAILY_RECOMMEND_TEMP_LIST_ID: 'daily' },
      '@renderer/store/qqDailyRecommend/action': {
        getQQDailyRecommendPlaylistDetail: async() => detail('qq_daily_30', 'QQ daily'),
      },
      '@renderer/store/qqDailyRecommend/state': {
        QQ_DAILY_RECOMMEND_LIST_ID: 'qq_daily_30',
        qqDailyRecommendGeneration: { value: 0 },
      },
      '@common/utils/vueTools': {
        markRaw: value => value,
        markRawList: value => value,
      },
      './state': {
        tags: {},
        listInfo: {},
        listDetailInfo: {},
        selectListInfo: {},
        isVisibleListDetail: { value: false },
        openSongListInputInfo: {},
      },
    },
  )

  const stale = action.getListDetail('211111', 'tx', 1)
  accountKey = 'account-b'
  accountARequest.resolve(detail('211111', 'account-a'))
  await stale
  const current = await action.getListDetail('211111', 'tx', 1)

  assert.strictEqual(requestCalls, 2)
  assert.strictEqual(current.info.name, 'account-b')
}

const testAccountSwitchDoesNotRenderStalePlaylistDetail = async() => {
  let accountKey = 'account-a'
  const accountARequest = deferred()
  const listDetailInfo = { list: [], key: null, info: {} }
  const action = loadTsModule(
    path.join(root, 'src/renderer/store/songList/action.ts'),
    {
      '@renderer/utils': { deduplicationList: list => list, toNewMusicInfo: music => music },
      '@renderer/utils/musicSdk': {
        tx: { songList: { getListDetail: async() => detail('legacy', 'legacy') } },
      },
      '@renderer/utils/ipc': {
        getNeteasePlaylistDetail: async() => detail('netease', 'netease'),
        getQQMusicPlaylistDetail: async() => accountARequest.promise,
      },
      '@renderer/store/qqMusic': { getQQMusicAccountKey: () => accountKey },
      '@renderer/store/dailyRecommend/action': {
        getDailyRecommendPlaylistDetail: async() => detail('daily', 'netease daily'),
        loadDailyRecommendSongs: async() => [],
      },
      '@renderer/store/dailyRecommend/state': { DAILY_RECOMMEND_TEMP_LIST_ID: 'daily' },
      '@renderer/store/qqDailyRecommend/action': {
        getQQDailyRecommendPlaylistDetail: async() => detail('qq_daily_30', 'QQ daily'),
      },
      '@renderer/store/qqDailyRecommend/state': {
        QQ_DAILY_RECOMMEND_LIST_ID: 'qq_daily_30',
        qqDailyRecommendGeneration: { value: 0 },
      },
      '@common/utils/vueTools': {
        markRaw: value => value,
        markRawList: value => value,
      },
      './state': {
        tags: {},
        listInfo: {},
        listDetailInfo,
        selectListInfo: {},
        isVisibleListDetail: { value: false },
        openSongListInputInfo: {},
      },
    },
  )
  const originalWindow = global.window
  global.window = { i18n: { t: key => key } }
  try {
    const stale = action.getAndSetListDetail('211111', 'tx', 1)
    accountKey = 'account-b'
    accountARequest.resolve(detail('211111', 'account-a'))
    await stale
  } finally {
    global.window = originalWindow
  }

  assert.deepStrictEqual(listDetailInfo.list, [])
  assert.deepStrictEqual(listDetailInfo.info, {})
}

const main = async() => {
  await testRendererPrefersAuthenticatedDetailAndFallsBack()
  await testAccountSwitchDoesNotCacheStalePlaylistDetail()
  await testAccountSwitchDoesNotRenderStalePlaylistDetail()
  console.log('QQ Music playlist detail tests passed')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
