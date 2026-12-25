const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const vue = require('vue')
const load = require('../scripts/test-utils/load-ts-module')
const createPartyStore = require('./test-utils/party-store')

const src = file => path.join(__dirname, '../src', file)
const vueTools = { ...vue, markRawList: list => list }
const constants = { SPLIT_CHAR: { DISLIKE_NAME: '@', DISLIKE_NAME_ALIAS: '#' }, LIST_IDS: { DOWNLOAD: 'download' } }
const common = load(src('common/utils/common.ts'))
const sourceError = load(src('common/utils/playbackSourceError.ts'))
const coordinatorModule = load(src('renderer/core/music/playback/coordinator.ts'))
const { AppEvent } = load(src('renderer/event/appEvent.ts'), { './Event': load(src('renderer/event/Event.ts')) })
const { filterMusicList } = load(src('renderer/worker/main/list.ts'), {
  '@common/constants': constants,
  '@common/utils/common': common,
  '@common/utils/nodejs': {},
  '@renderer/utils/music': {},
  '@common/backupFormats': {},
})
const flush = async() => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)) }

// A listening session on the real queue, look-ahead and played-songs code. Only the audio element,
// the network and the clock are replaced. fails(id, stage) decides which requests go wrong.
const listen = async(t, { ids, mode = 'listLoop', fails = () => false }) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const previous = { window: global.window, performance: global.performance }
  t.after(() => { Object.assign(global, previous) })
  let now = 0
  const events = new AppEvent()
  global.performance = { now: () => now }
  global.window = {
    lx: { isPlayedStop: false, worker: { main: { filterMusicList } } },
    lxData: {},
    app_event: events,
    i18n: { t: key => key },
  }

  const list = ids.map(id => ({ id, source: 'wy', name: id, singer: 'Singer', interval: '03:20', meta: { albumName: '', picUrl: null } }))
  const appSetting = vue.reactive({
    'player.togglePlayMethod': mode,
    'player.preloadNext': true,
    'player.autoSkipOnError': true,
    'player.isAutoCleanPlayedList': false,
    'player.crossfadeEnabled': false,
    'common.apiFallbackSources': [],
    'common.apiSourceByPlatform': {},
  })
  const session = { started: [], attempts: [], stops: 0, statuses: [] }
  events.on('stop', () => { session.stops++ })
  let preloadFailed
  const identity = coordinatorModule.getPlaybackSongIdentity
  const playback = {
    getPlaybackSongIdentity: identity,
    playbackResolutionCoordinator: {
      setForegroundHandlers() {},
      cancelForeground() {},
      cancelPreload() {},
      canCrossfade: () => false,
      onPreloadFailure(handler) { preloadFailed = handler; return () => {} },
      async startPreload(info) { if (fails(info.id, 'preload')) preloadFailed(identity(info)) },
      async startForeground({ musicInfo }) {
        session.attempts.push(musicInfo.id)
        if (fails(musicInfo.id, 'play')) throw new Error(`${musicInfo.id} is unavailable`)
        return { kind: 'direct', songIdentity: identity(musicInfo), url: `https://test/${musicInfo.id}` }
      },
    },
  }

  const state = load(src('renderer/store/player/state.ts'), { '@common/utils/vueTools': vueTools })
  const store = load(src('renderer/store/player/action.ts'), {
    './state': state,
    './playProgress': { setProgress() {} },
    '@renderer/store/list/action': { getListMusicsFromCache: () => list },
    '@renderer/store/download/state': { downloadList: [] },
    '@renderer/core/player': {},
    '@common/constants': constants,
    '@common/utils/vueTools': vueTools,
    '@common/utils/common': common,
  })
  store.setAllStatus = text => { session.statuses.push(text) }
  const preloadState = load(src('renderer/core/player/preloadState.ts'), {
    '@renderer/core/music/playback/coordinator': coordinatorModule,
  })
  let seed = 7
  const actions = load(src('renderer/core/player/action.ts'), {
    '@renderer/plugins/player': {
      playerResourceController: { setStop() {}, setResource(url) { session.started.push(url.split('/').at(-1)) } },
    },
    '@renderer/store/player/state': state,
    '@renderer/store/player/action': store,
    '@renderer/store/setting': { appSetting },
    '@renderer/store/party': createPartyStore(),
    '../music/index': { getPicPath: async() => '', getLyricInfo: async() => ({ rawlrcInfo: {} }) },
    './preloadState': preloadState,
    './utils': load(src('renderer/core/player/utils.ts'), {
      '@common/utils/vueTools': vueTools,
      '@renderer/store/player/action': store,
      '@renderer/store/setting': { appSetting },
      '@renderer/store/dislikeList': { dislikeInfo: { names: new Set(), musicNames: new Set(), singerNames: new Set() } },
      '@renderer/utils/ipc': {},
    }),
    '@renderer/utils/index': { getRandom: (min, max) => { seed = seed * 16807 % 2147483647; return min + seed % (max - min) } },
    '@renderer/store/list/action': {},
    '@renderer/store/list/state': {},
    '@renderer/core/dislikeList': {},
    '@renderer/core/music/playback': playback,
    '@common/utils/playbackSourceError': sourceError,
  })
  let timeupdate
  load(src('renderer/core/useApp/usePlayer/usePreloadNextMusic.ts'), {
    '@common/utils': { log: { debug() {} } },
    '@common/utils/playbackSourceError': sourceError,
    '@common/utils/vueTools': { ...vueTools, onBeforeUnmount() {} },
    '@renderer/plugins/player': {
      getCurrentTime: () => 5,
      getCrossfadeMs: () => 0,
      isCrossfading: () => false,
      cancelCrossfade() {},
      onTimeupdate(handler) { timeupdate = handler; return () => {} },
    },
    '@renderer/store/player/playProgress': { playProgress: { nowPlayTime: 5, maxPlayTime: 200 } },
    '@renderer/store/player/state': state,
    '@renderer/store/party': createPartyStore(),
    '@renderer/core/player/preloadState': preloadState,
    '@renderer/core/player': actions,
    '@renderer/core/music/playback': playback,
    '@renderer/store/setting': { appSetting },
  }).default()

  // Long enough for a whole list of unavailable songs, each skipped five seconds after its error.
  const settle = async() => {
    for (let i = 0; i < 12; i++) {
      await flush()
      t.mock.timers.tick(5000)
    }
    await flush()
  }
  const lookAhead = async() => {
    events.playerPlaying()
    now += 5000
    timeupdate()
    await flush()
  }
  const advance = async options => {
    await lookAhead()
    await actions.playNext(options)
    await settle()
  }
  actions.initializePlaybackActionController()
  actions.playList('list', 0)
  await settle()
  return Object.assign(session, {
    actions,
    playedList: state.playedList,
    lookAhead,
    finishSong: async() => advance({ automatic: true, reason: 'natural_end', startReason: 'auto' }),
    pressNext: async() => advance(),
  })
}

test('shuffle plays every song once per round, also after the first round', async t => {
  const session = await listen(t, { ids: ['a', 'b', 'c', 'd', 'e'], mode: 'random' })
  while (session.started.length < 20) await session.finishSong()
  const rounds = [0, 5, 10, 15].map(start => session.started.slice(start, start + 5).sort().join(''))
  assert.deepEqual(rounds, ['abcde', 'abcde', 'abcde', 'abcde'], session.started.join(' '))
})

test('an overlap that is called off keeps the songs played so far, so going back still works', async t => {
  const session = await listen(t, { ids: ['a', 'b', 'c'], mode: 'random' })
  while (session.started.length < 3) await session.finishSong()
  await session.lookAhead()
  await session.actions.playNext({ automatic: true, reason: 'natural_end', startReason: 'auto' }, () => 0)
  assert.deepEqual(session.playedList.map(({ musicInfo }) => musicInfo.id), session.started)
  assert.equal(session.started.length, 3)
})

test('a failed look-ahead does not end single loop or a list with one song', async t => {
  const onlyPreloads = (_, stage) => stage == 'preload'
  for (const options of [{ ids: ['a', 'b'], mode: 'singleLoop' }, { ids: ['a'] }, { ids: ['a'], mode: 'random' }]) {
    await t.test(`${options.mode ?? 'listLoop'}, ${options.ids.length} song(s)`, async t => {
      const session = await listen(t, { ...options, fails: onlyPreloads })
      await session.finishSong()
      await session.finishSong()
      assert.deepEqual(session.started, ['a', 'a', 'a'])
      assert.equal(session.stops, 0)
    })
  }
})

test('two songs keep looping when one of them is unavailable', async t => {
  for (const mode of ['listLoop', 'random']) {
    await t.test(mode, async t => {
      const session = await listen(t, { ids: ['a', 'b'], mode, fails: id => id == 'b' })
      await session.finishSong()
      await session.finishSong()
      assert.deepEqual(session.started, ['a', 'a', 'a'])
      assert.equal(session.stops, 0)
    })
  }
})

test('Next still reaches the only other song after its look-ahead failed once', async t => {
  const session = await listen(t, { ids: ['a', 'b'], fails: (_, stage) => stage == 'preload' })
  await session.pressNext()
  assert.deepEqual(session.started, ['a', 'b'])
  assert.equal(session.stops, 0)
})

test('shuffle goes on with the next round when only unavailable songs are left in this one', async t => {
  const session = await listen(t, { ids: ['a', 'b', 'c', 'd', 'e'], mode: 'random', fails: id => ['d', 'e'].includes(id) })
  while (session.started.length < 9 && !session.stops) await session.finishSong()
  assert.equal(session.stops, 0, `stopped after ${session.started.join(' ')}`)
  const rounds = [0, 3, 6].map(start => session.started.slice(start, start + 3).sort().join(''))
  assert.deepEqual(rounds, ['abc', 'abc', 'abc'])
})

test('playback stops after one pass once nothing in the list can be played', async t => {
  // The other songs already failed during the look-ahead, so only one of them is tried again.
  const attempts = { listLoop: /^aba$/, random: /^a[bc]a$/, singleLoop: /^aa$/ }
  for (const mode of ['listLoop', 'random', 'singleLoop']) {
    await t.test(mode, async t => {
      let offline = false
      const session = await listen(t, { ids: ['a', 'b', 'c'], mode, fails: () => offline })
      offline = true
      await session.finishSong()
      assert.deepEqual(session.started, ['a'])
      assert.equal(session.stops, 1)
      assert.match(session.attempts.join(''), attempts[mode])
      assert.deepEqual([...new Set(session.statuses)], ['player__failed'], 'the text of the error is for the log')
    })
  }
})
