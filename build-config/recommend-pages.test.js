const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadModule = require('../scripts/test-utils/load-ts-module')
const { createRecommendPage, renderer, view } = require('../scripts/test-utils/recommend-page')

const { computed, nextTick, reactive, ref } = vue
const settle = async() => { for (let i = 0; i < 60; i++) await Promise.resolve() }
const song = (id, name = `Song ${id}`) => ({ id, name, singer: 'Kite', source: id.split('_')[0], meta: { picUrl: `${id}.jpg`, hash: id } })
const playlists = (source, ...ids) => ids.map(id => ({ id, source, name: `List ${id}`, img: `${id}.jpg`, author: 'Kite', desc: '', description: '', play_count: '1', playCount: '1' }))
const failure = channel => new Error(`Error invoking remote method '${channel}': Error: connect ETIMEDOUT`)

/** Requests that wait until the test answers them, by their name. */
const createRequests = () => {
  const pending = []
  return {
    ask: name => new Promise((resolve, reject) => { pending.push({ name, resolve, reject }) }),
    names: () => pending.map(({ name }) => name),
    async answer(name, value) {
      const index = pending.findIndex(request => request.name == name)
      assert.ok(index >= 0, `nobody asked for ${name}, only for ${pending.map(request => request.name).join()}`)
      const [{ resolve, reject }] = pending.splice(index, 1)
      if (value instanceof Error) reject(value)
      else resolve(value)
      await settle()
    },
  }
}

const createLogin = () => {
  const showLoginPanel = ref(false)
  return {
    qrStatusText: ref('Waiting'),
    qrImg: ref('code.png'),
    isCreatingQr: ref(false),
    showLoginPanel,
    handleCreateLoginQr() {},
    handleShowLogin() { showLoginPanel.value = true },
    handleCloseLogin() { showLoginPanel.value = false },
    handleQrImageLoad() {},
  }
}

const CORE = 'radarPlaylists,styleSongs,dailySongCategories,similarSongs,recommendPlaylists'
const SECTIONS = ['radarPlaylists', 'styleSongs', 'dailySongCategories', 'similarSongs', 'recommendPlaylists', 'charts']
const emptyHome = { radarPlaylists: [], styleSongsTitle: '', styleSongs: [], dailySongCategoryPlaylists: [], similarSongs: [], recommendPlaylists: [], charts: [] }

const mountNetease = async(t, { user = null, order = SECTIONS, query = {}, enterPrivateFmMode = async() => {} } = {}) => {
  t.mock.method(console, 'warn', () => {})
  const page = createRecommendPage()
  const requests = createRequests()
  const login = createLogin()
  const profile = ref(null)
  const isInited = ref(false)
  let accountIsKnown
  const dailyRecommendSongs = reactive([])
  const privateFmQueue = reactive([])
  const mocks = {
    '@renderer/store/netease': {
      initNeteaseAccount: () => new Promise(resolve => {
        accountIsKnown = async() => {
          profile.value = user
          isInited.value = true
          resolve()
          await settle()
        }
      }),
      isLoggedIn: computed(() => !!profile.value),
      isNeteaseAccountInited: isInited,
      profile,
    },
    '@renderer/store/setting': { appSetting: reactive({ 'recommend.homeSectionOrder': order, 'recommend.dailySongCategoryTagKeys': [] }) },
    '@renderer/utils/recommendSectionOrder': loadModule(path.join(renderer, 'utils/recommendSectionOrder.ts'), { '@common/constants': { RECOMMEND_HOME_SECTION_IDS: SECTIONS } }),
    '@renderer/utils/ipc': {
      getNeteaseHomeRecommendation: ({ sections }) => requests.ask(sections.join()),
      getNeteaseRecommendPlaylists: () => requests.ask('playlists'),
    },
    '@renderer/store/privateFm/state': { isPrivateFmMode: ref(false), isLoadingPrivateFm: ref(false), privateFmQueue },
    '@renderer/store/privateFm/action': { enterPrivateFmMode, preparePrivateFmQueue: async() => { privateFmQueue.push(song('wy_fm')) } },
    '@renderer/store/dailyRecommend/state': {
      DAILY_RECOMMEND_TEMP_LIST_ID: 'wy__daily',
      dailyRecommendSongs,
      isLoadingDailyRecommend: ref(false),
      isDailyRecommendPlayingList: computed(() => page.player.tempListMeta.id == 'wy__daily'),
    },
    '@renderer/store/dailyRecommend/action': {
      loadDailyRecommendSongs: async() => { dailyRecommendSongs.push(song('wy_daily')) },
      playDailyRecommend: async() => { page.play('wy__daily', dailyRecommendSongs[0]) },
    },
    './constants': loadModule(path.join(renderer, 'views/Recommend/constants.ts')),
    './useNeteaseLoginQr': { useNeteaseLoginQr: () => login },
  }
  for (const name of ['accountLoadCoordinator', 'useRecommendCards', 'useRecommendData', 'useRecommendPlayback']) {
    mocks[`./${name}`] = page.load(`views/Recommend/${name}.ts`, mocks)
  }
  page.route.query = query
  const { root, unmount } = page.mountPage('views/Recommend/index.vue', mocks)
  t.after(unmount)
  return { ...page, ...view(root), requests, login, accountIsKnown, scroller: root.find(node => node.hasClass('scroll')) }
}

test('a guest gets what NetEase has for everyone, and is offered to log in once it is known that they are one', async t => {
  const page = await mountNetease(t)
  assert.deepEqual([page.states(), page.button('登录网易云音乐')], [['正在加载推荐内容'], undefined])
  await page.accountIsKnown()
  assert.ok(page.has('登录后获取每日推荐、私人 FM 与雷达歌单'))
  page.button('登录网易云音乐').fire('click')
  await nextTick()
  assert.ok(page.find('dialog'))

  await page.requests.answer(CORE, { ...emptyHome, recommendPlaylists: playlists('wy', '1', '2') })
  assert.deepEqual([page.states(), page.titles(), page.cards().length], [['Waiting'], ['推荐歌单'], 2])
  await page.requests.answer('charts', { ...emptyHome, charts: [{ id: '3', source: 'wy', name: 'Top', img: '', songs: [] }, { id: 'sales', name: 'Sales', isSales: true, songs: [] }] })
  assert.deepEqual(page.titles(), ['推荐歌单', '榜单精选'])

  for (const chart of page.section('榜单精选').items()) chart.fire('click')
  assert.deepEqual(page.routes.map(({ query }) => query.id), ['3'], 'the chart of sales has no songs to open')
})

test('a login that is asked for elsewhere opens the dialog, and leaves nothing behind in the address', async t => {
  const page = await mountNetease(t, { query: { login: 'netease', category: 'playlists' } })
  await settle()
  assert.deepEqual([!!page.find('dialog'), page.route.query], [true, { category: 'playlists' }])
  page.find('dialog').fire('close')
  await nextTick()
  assert.equal(page.find('dialog'), null)
  global.window.dispatchEvent(new Event('show-netease-login'))
  await nextTick()
  assert.ok(page.find('dialog'))
})

test('a NetEase page that does not load says why, and tries again', async t => {
  const page = await mountNetease(t)
  await page.accountIsKnown()
  await page.requests.answer(CORE, failure('netease_get_home_recommendation'))
  assert.deepEqual(page.states(), ['推荐内容加载失败connect ETIMEDOUTretry'])
  page.button('retry').fire('click')
  await settle()
  assert.deepEqual(page.states(), ['正在加载推荐内容'])
  await page.requests.answer(CORE, { ...emptyHome })
  assert.deepEqual(page.states(), ['暂时没有推荐内容重新获取'])
})

const user = { userId: 7, nickname: 'Lan' }
const fullHome = {
  radarPlaylists: playlists('wy', '10'),
  styleSongsTitle: 'Slow songs',
  styleSongs: [song('wy_1'), song('wy_2')],
  dailySongCategoryPlaylists: playlists('wy', '20'),
  similarSongs: [song('wy_3')],
  recommendPlaylists: playlists('wy', '30', '3136952023'),
  charts: [],
}

test('the page of a user has the sections in the order of the settings, without the empty ones', async t => {
  const page = await mountNetease(t, { user, order: ['recommendPlaylists', 'similarSongs', 'styleSongs', 'radarPlaylists', 'dailySongCategories', 'charts'] })
  await page.accountIsKnown()
  await page.requests.answer(CORE, fullHome)
  assert.deepEqual([page.titles(), page.has('Lan 的音乐首页'), page.button('登录网易云音乐')], [['推荐歌单', '红心相似歌曲', 'Slow songs', '雷达歌单', '风格日推'], true, undefined])
  assert.ok(page.has('每日推荐') && page.has('从《Song wy_daily》开始') && page.has('私人 FM'))

  await page.requests.answer('playlists', playlists('wy', '3136952023'))
  assert.ok(page.button('播放List 3136952023'), 'the private radar is one of the big cards')
  assert.deepEqual(page.section('推荐歌单').cards().map(card => card.props.name), ['List 30'], 'and not in the shelf as well')

  page.button('设置风格日推标签').fire('click')
  page.section('推荐歌单').button('查看全部').fire('click')
  assert.deepEqual(page.routes, [{ path: '/setting', query: { name: 'SettingRecommend' } }, { path: '/recommend', query: { category: 'playlists' } }])
})

test('the songs of a section play from the one that was clicked, and another section takes over from there', async t => {
  const page = await mountNetease(t, { user })
  await page.accountIsKnown()
  await page.requests.answer(CORE, fullHome)
  const playing = () => ['Slow songs', '红心相似歌曲'].map(title => [!!page.section(title).button('player__pause'), page.section(title).items().findIndex(item => item.hasClass('current'))])

  page.section('Slow songs').items()[1].fire('click')
  await settle()
  assert.deepEqual(playing(), [[true, 1], [false, -1]])
  page.section('红心相似歌曲').button('list_profile__play_all').fire('click')
  await settle()
  assert.deepEqual(playing(), [[false, -1], [true, 0]], 'the songs of both sections go into the same list of the player')
  page.section('红心相似歌曲').button('player__pause').fire('click')
  await settle()
  assert.deepEqual(page.player.calls, [['playList', 'wy__home_style_songs', 1], ['playList', 'wy__home_similar_songs', 0], 'pause'])

  page.button('播放每日推荐').fire('click')
  await settle()
  assert.ok(page.button('暂停每日推荐'))
  assert.deepEqual(playing(), [[false, -1], [false, -1]])
})

test('a section that does not load again keeps its songs and says so, and the next try can succeed', async t => {
  const page = await mountNetease(t, { user })
  await page.accountIsKnown()
  await page.requests.answer(CORE, fullHome)
  const section = page.section('Slow songs')
  section.button('刷新风格推荐歌曲').fire('click')
  await settle()
  await page.requests.answer('styleSongs', failure('netease_get_home_recommendation'))
  assert.deepEqual([section.states(), section.items().length], [['风格推荐歌曲刷新失败retry'], 2])

  section.button('retry').fire('click')
  await settle()
  await page.requests.answer('styleSongs', { ...emptyHome, styleSongsTitle: 'Slow songs', styleSongs: [song('wy_4')] })
  assert.deepEqual([page.section('Slow songs').states(), page.section('Slow songs').items().length, page.section('红心相似歌曲').items().length], [[], 1, 1])
})

test('a page that does not load again keeps what it has', async t => {
  const page = await mountNetease(t, { user })
  await page.accountIsKnown()
  await page.requests.answer(CORE, fullHome)
  page.button('刷新推荐内容').fire('click')
  await settle()
  await page.requests.answer(CORE, failure('netease_get_home_recommendation'))
  assert.deepEqual([page.states(), page.titles().length], [['推荐内容刷新失败，下面是上次的内容retry'], 5])
})

test('a radio that does not start says so until the next try', async t => {
  const results = [new Error('timeout'), new Error('timeout'), null]
  const page = await mountNetease(t, { user, enterPrivateFmMode: async() => { const error = results.shift(); if (error) throw error } })
  await page.accountIsKnown()
  await page.requests.answer(CORE, fullHome)
  const start = async() => { page.button('播放私人 FM').fire('click'); await settle() }
  await start()
  assert.deepEqual(page.states(), ['私人 FM 播放失败，请稍后重试'])
  page.button('close').fire('click')
  await nextTick()
  assert.deepEqual(page.states(), [])
  await start()
  assert.equal(page.states().length, 1)
  await start()
  assert.deepEqual(page.states(), [])
})

test('all recommended playlists have a page of their own, and both pages keep their place', async t => {
  const page = await mountNetease(t)
  await page.accountIsKnown()
  await page.requests.answer(CORE, { ...emptyHome, recommendPlaylists: playlists('wy', '1') })
  await page.requests.answer('playlists', playlists('wy', '1'))
  page.scroller.scrollTop = 640

  page.goTo({ category: 'playlists' })
  await settle()
  assert.deepEqual([page.states(), page.has('更多推荐'), page.titles()], [['正在加载推荐内容'], true, []])
  await page.requests.answer('playlists', playlists('wy', '1', '2', '3'))
  assert.deepEqual([page.cards().length, page.scroller.scrollTop], [3, 0])
  page.scroller.scrollTop = 300

  page.goTo({})
  await settle()
  assert.deepEqual([page.titles(), page.scroller.scrollTop], [['推荐歌单'], 640])
  page.goTo({ category: 'playlists' })
  await settle()
  assert.deepEqual([page.cards().length, page.scroller.scrollTop, page.requests.names().includes('playlists')], [3, 300, false])
})

const mountQQ = async(t, { user = { uin: '1', nickname: 'Lan' }, play = async() => {} } = {}) => {
  t.mock.method(console, 'warn', () => {})
  const page = createRecommendPage()
  const requests = createRequests()
  const login = createLogin()
  const profile = ref(null)
  const isInited = ref(false)
  let accountIsKnown
  const opened = []
  const songData = id => () => {
    const songs = ref([])
    return { songs, isLoading: ref(false), isRefreshing: ref(false), loadError: ref(''), load: async() => { songs.value = [song(id)] }, clear() { songs.value = [] } }
  }
  const cardPlayback = name => () => ({
    isCardPlaying: () => page.player.tempListMeta.id == name,
    getCardPlayLabel: () => `play ${name}`,
    handleCardAction: async() => { await play(name); page.play(name, null) },
    handleCardPlay: async() => { await play(name); page.play(name, null) },
    handleCardOpen: async() => { opened.push(name) },
  })
  const constants = loadModule(path.join(renderer, 'views/Recommend/constants.ts'))
  const mocks = {
    '@renderer/store/qqBrushMode/action': { isQQBrushModeListActive: () => page.player.tempListMeta.id == 'brush' },
    '@renderer/store/qqGuessLike/action': { isQQGuessLikeListActive: () => page.player.tempListMeta.id == 'guess' },
    '@renderer/store/qqDailyRecommend/state': { QQ_DAILY_RECOMMEND_LIST_ID: 'qq_daily_30' },
    '@renderer/store/qqMusic': {
      // A page that fails asks once more whether the login is still valid.
      initQQMusicAccount: async() => isInited.value || new Promise(resolve => {
        accountIsKnown = async() => {
          profile.value = user
          isInited.value = true
          resolve()
          await settle()
        }
      }),
      isLoggedIn: computed(() => !!profile.value),
      isQQMusicAccountInited: isInited,
      profile,
    },
    '@renderer/utils/ipc': { getQQMusicHomeRecommendation: () => requests.ask('home') },
    '@renderer/views/Recommend/constants': constants,
    '@renderer/views/Recommend/useQQGuessLikeData': { useQQGuessLikeData: songData('tx_guess') },
    '@renderer/views/Recommend/useQQMusicLoginQr': { useQQMusicLoginQr: () => login },
    './useQQBrushModeData': { useQQBrushModeData: songData('tx_brush') },
    './useQQDailyRecommendData': { useQQDailyRecommendData: songData('tx_daily') },
    './useQQGuessLikePlayback': { useQQGuessLikePlayback: cardPlayback('guess') },
    './useQQBrushModePlayback': { useQQBrushModePlayback: cardPlayback('brush') },
    './useQQDailyRecommendPlayback': { useQQDailyRecommendPlayback: cardPlayback('daily') },
  }
  for (const name of ['useQQBrushModeCard', 'useQQDailyRecommendCard', 'useQQGuessLikeCard', 'useQQHomeRecommendData', 'useQQHomeRecommendPlayback', 'useQQRadioCardSong']) {
    mocks[`./${name}`] = page.load(`views/QQRecommend/${name}.ts`, mocks)
  }
  const { root, unmount } = page.mountPage('views/QQRecommend/index.vue', mocks)
  t.after(unmount)
  return { ...page, ...view(root), requests, login, profile, opened, accountIsKnown }
}
const qqHome = more => ({
  title: 'Hi Lan',
  featuredPlaylists: playlists('tx', '1', '2'),
  privatePlaylists: playlists('tx', '2', '3'),
  relatedSongTitle: 'Like Song 0',
  relatedSongGroups: Array.from({ length: 4 }, (_, group) => [song(`tx_${group}a`), song(`tx_${group}b`)]),
  guidePlaylists: playlists('tx', '4'),
  brushMode: null,
  ...more,
})

test('without a login the QQ page is an invitation to log in, but not before it is known that there is none', async t => {
  const page = await mountQQ(t, { user: null })
  assert.deepEqual([page.states(), page.buttons()], [['正在加载推荐内容'], []])
  await page.accountIsKnown()
  assert.deepEqual([page.titles(), page.buttons()], [[], ['登录 QQ 音乐']])
  page.button('登录 QQ 音乐').fire('click')
  await nextTick()
  assert.ok(page.find('dialog'))
  page.profile.value = { uin: '1' }
  await settle()
  assert.deepEqual([page.find('dialog'), page.requests.names()], [null, ['home']], 'the login closes the dialog and loads the page')
})

test('the QQ page has the playlists of the platform once each, its own choice first', async t => {
  const page = await mountQQ(t)
  await page.accountIsKnown()
  assert.deepEqual(page.titles(), ['你的私荐歌单', '为你推荐的歌曲', '歌单遨游指南'], 'the sections are there while they load')
  await page.requests.answer('home', qqHome())
  assert.ok(page.has('Hi Lan'))
  assert.deepEqual(page.section('你的私荐歌单').cards().map(card => card.props.name), ['List 1', 'List 2', 'List 3'])
  assert.deepEqual(page.titles(), ['你的私荐歌单', 'Like Song 0', '歌单遨游指南'])
})

test('the related songs turn in both directions, and what plays is marked only in its own group', async t => {
  const page = await mountQQ(t)
  await page.accountIsKnown()
  await page.requests.answer('home', qqHome())
  const section = () => page.section('Like Song 0')
  const songs = () => section().items().length
  const turn = async direction => { section().button(`${direction}一组相关歌曲`).fire('click'); await nextTick() }
  assert.equal(songs(), 6, 'three groups at a time')
  section().items()[4].fire('click')
  await settle()
  assert.deepEqual([page.player.calls, section().items().findIndex(item => item.hasClass('current'))], [[['playList', 'tx__qq_home_related', 4]], 4])

  await turn('下')
  assert.deepEqual([songs(), section().items().some(item => item.hasClass('current')), !!section().button('list_profile__play_all')], [2, false, true])
  await turn('下')
  assert.deepEqual([songs(), !!section().button('player__pause')], [6, true], 'after the last page comes the first')
  await turn('上')
  section().items()[1].fire('click')
  await settle()
  assert.deepEqual([songs(), section().items().findIndex(item => item.hasClass('current'))], [2, 1], 'the other group took over')
})

test('a QQ radio starts from its whole card, the daily songs have a page', async t => {
  const failing = new Set(['brush'])
  const page = await mountQQ(t, { play: async name => { if (failing.has(name)) throw new Error('timeout') } })
  await page.accountIsKnown()
  await page.requests.answer('home', qqHome())
  page.button('每日30首').fire('click')
  page.button('猜你喜欢').fire('click')
  await settle()
  assert.deepEqual([page.opened, page.player.tempListMeta.id], [['daily'], 'guess'])

  page.button('play brush').fire('click')
  await settle()
  assert.deepEqual([page.states(), page.button('play brush').props.disabled], [['刷歌模式播放失败，请稍后重试'], false])
  failing.clear()
  page.button('play brush').fire('click')
  await settle()
  assert.deepEqual([page.states(), page.player.tempListMeta.id], [[], 'brush'])
})

test('a QQ page that does not load keeps its cards, and says when there is nothing new', async t => {
  const page = await mountQQ(t)
  await page.accountIsKnown()
  await page.requests.answer('home', failure('qq_music_get_home_recommendation'))
  await settle()
  assert.deepEqual([page.states(), page.titles(), page.items().length], [['QQ 音乐推荐加载失败，请稍后重试retry'], [], 3])
  page.button('retry').fire('click')
  await settle()
  assert.deepEqual([page.states(), page.titles().length], [[], 3])
  await page.requests.answer('home', qqHome({ featuredPlaylists: [], privatePlaylists: [], relatedSongGroups: [], guidePlaylists: [] }))
  assert.deepEqual([page.states(), page.titles()], [['暂时没有新的个性化推荐'], []])
})

const translate = (key, values) => key.replace('kugou_recommend_', '') + (values ? `(${Object.values(values).join()})` : '')

const mountKugou = async(t, { user = null } = {}) => {
  const page = createRecommendPage()
  const requests = createRequests()
  const login = createLogin()
  const profile = ref(null)
  const isInited = ref(false)
  let accountIsKnown
  const mocks = {
    '@root/lang': { useI18n: () => translate },
    '@common/kugouMusic': { isKugouAuthError: () => false },
    '@renderer/store/kugouMusic': {
      getKugouMusicAccountKey: () => profile.value ? `${profile.value.userId}:1` : null,
      initKugouMusicAccount: () => new Promise(resolve => {
        accountIsKnown = async() => {
          profile.value = user
          isInited.value = true
          resolve()
          await settle()
        }
      }),
      isKugouMusicAccountInited: isInited,
      isLoggedIn: computed(() => !!profile.value),
      profile,
    },
    '@renderer/utils/ipc': {
      getKugouPublicRecommendation: () => requests.ask('public'),
      getKugouRankRecommendation: () => requests.ask('rank'),
      getKugouDailyRecommendSongs: () => requests.ask('daily'),
      getKugouStyleRecommendation: () => requests.ask('style'),
      getKugouPrivateFmSongs: () => requests.ask('fm'),
    },
    './useKugouMusicLoginQr': { useKugouMusicLoginQr: () => login },
  }
  for (const name of ['useKugouRecommendData', 'useKugouRecommendPlayback']) {
    mocks[`./${name}`] = page.load(`views/KugouRecommend/${name}.ts`, mocks)
  }
  const { root, unmount } = page.mountPage('views/KugouRecommend/index.vue', mocks)
  t.after(unmount)
  return { ...page, ...view(root), requests, login, profile, accountIsKnown }
}
const kugouSongs = (prefix, count) => Array.from({ length: count }, (_, index) => song(`kg_${prefix}${index}`))

test('KuGou shows a guest its playlists and charts, each on its own, and offers to log in for the rest', async t => {
  const page = await mountKugou(t)
  assert.deepEqual([page.requests.names(), page.button('login_action')], [['public', 'rank'], undefined], 'the public part does not wait for the account')
  await page.accountIsKnown()
  await page.requests.answer('rank', failure('kugou_music_get_rank_recommendation'))
  await page.requests.answer('public', { playlists: playlists('kg', '1', '2'), ranks: [] })
  assert.deepEqual([page.titles(), page.states()], [['featured_title', 'rank_title', 'login_cta_title'], ['rank_errorretry']])
  assert.deepEqual([page.section('featured_title').cards().length, page.requests.names()], [2, []], 'nothing private for a guest')

  page.section('rank_title').button('retry').fire('click')
  await settle()
  assert.deepEqual([page.requests.names(), page.states()], [['rank'], []], 'only what failed loads again')
  await page.requests.answer('rank', { rank: { name: 'TOP500', description: '' }, songs: kugouSongs('rank', 20) })
  assert.equal(page.section('TOP500').items().length, 9)

  page.button('login_action').fire('click')
  await nextTick()
  assert.ok(page.find('dialog'))
  page.profile.value = { userId: '5', nickname: 'Lan' }
  await settle()
  assert.deepEqual([page.find('dialog'), page.button('login_action'), page.requests.names()], [null, undefined, ['daily', 'style', 'fm']])
})

test('the private sections of KuGou stand below the public ones, and each says itself what it lacks', async t => {
  const page = await mountKugou(t, { user: { userId: '5', nickname: 'Lan' } })
  await page.accountIsKnown()
  await page.requests.answer('public', { playlists: [], ranks: [] })
  await page.requests.answer('rank', { rank: null, songs: kugouSongs('rank', 3) })
  await page.requests.answer('daily', kugouSongs('daily', 30))
  await page.requests.answer('style', failure('kugou_music_get_style_recommendation'))
  await page.requests.answer('fm', kugouSongs('fm', 15))
  assert.deepEqual(page.titles(), ['featured_title', 'rank_title', 'daily_title', 'style_title', 'fm_title'])
  assert.ok(page.has('page_description_user(Lan)') && page.has('fm_queue(15)'))
  assert.deepEqual(['featured_title', 'daily_title', 'style_title'].map(title => page.section(title).states()), [['featured_empty'], [], ['style_errorretry']])

  page.section('daily_title').items()[8].fire('click')
  await settle()
  assert.deepEqual([page.player.calls, page.player.queue.length], [[['playList', 'kg__daily_recommend', 8]], 30], 'the player gets all of them, not only the ones on the page')
  page.button('play_section(fm_title)').fire('click')
  await settle()
  assert.ok(page.button('pause_section(fm_title)'))
  assert.equal(page.section('daily_title').items().some(item => item.hasClass('current')), false)
})
