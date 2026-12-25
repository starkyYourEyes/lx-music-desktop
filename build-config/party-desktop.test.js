// 一起听接到桌面端播放器和同步连接上的部分。房间规则本身在 party.test.js 里
const assert = require('node:assert/strict')
const path = require('node:path')
const { describe, it } = require('node:test')
const vue = require('vue')
const load = require('../scripts/test-utils/load-ts-module')
const createPartyStore = require('./test-utils/party-store')

const src = file => path.join(__dirname, '../src', file)
const vueTools = { ...vue, markRawList: list => list, onBeforeUnmount() {} }
const constants = { LIST_IDS: { DOWNLOAD: 'download' } }
const common = load(src('common/utils/common.ts'))
const sourceError = load(src('common/utils/playbackSourceError.ts'))
const coordinatorModule = load(src('renderer/core/music/playback/coordinator.ts'))
const { AppEvent } = load(src('renderer/event/appEvent.ts'), { './Event': load(src('renderer/event/Event.ts')) })
const partyRoom = load(src('common/party/room.ts'))

const START = 1_700_000_000_000
const flush = async() => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)) }
const song = id => ({ id, source: 'wy', name: id, singer: '歌手', interval: '03:20', meta: { albumName: '', picUrl: null } })

const createRoom = ({ playback, ...room } = {}) => ({
  roomId: 'room',
  roomCode: 'ABCD',
  ownerClientId: 'self',
  members: ['self', 'other'].map(clientId => ({ clientId, isOnline: true })),
  settings: { controlMode: 'all', maxMembers: 8 },
  revision: 1,
  serverTime: START,
  playback: {
    currentMusic: song('x'),
    currentIndex: -1,
    queue: [],
    playing: true,
    progress: 30_000,
    progressAt: START,
    duration: 200_000,
    rate: 1,
    version: 1,
    songVersion: 1,
    waiting: false,
    nextIndex: -1,
    nextMusic: null,
    leaderClientId: 'other',
    operator: null,
    ...playback,
  },
  ...room,
})

/** 桌面端真正的播放队列、播放动作和一起听的代码，只换掉音频、网络和时钟 */
const openPlayer = async(t, { ids = ['a', 'b', 'c'], mode = 'listLoop', rate = 1 } = {}) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START })
  const previousWindow = global.window
  t.after(() => { global.window = previousWindow })
  const events = new AppEvent()
  global.window = { lx: { isPlayedStop: false }, lxData: {}, app_event: events, i18n: { t: key => key } }

  const list = ids.map(song)
  const appSetting = vue.reactive({
    'player.togglePlayMethod': mode,
    'player.preloadNext': false,
    'player.autoSkipOnError': true,
    'player.isAutoCleanPlayedList': false,
    'player.playbackRate': rate,
  })
  const audio = { src: '', position: 0, rate: 1 }
  const timeupdates = []
  const loaded = []
  const plugin = {
    playerResourceController: {
      setStop() { Object.assign(audio, { src: '', position: 0 }) },
      setResource(url, { startTime, shouldPlay }) {
        Object.assign(audio, { src: url, position: startTime })
        loaded.push([url, startTime, shouldPlay])
        if (shouldPlay) plugin.setPlay()
      },
    },
    isEmpty: () => !audio.src,
    pausing: () => false,
    setPlay() { events.playerPlaying(); events.play() },
    setPause() { events.playerPause(); events.pause() },
    getCurrentTime: () => audio.position,
    getDuration: () => audio.src ? 200 : 0,
    setCurrentTime(time) { audio.position = time },
    setPlaybackRate(value) { audio.rate = value },
    setPreservesPitch() {},
    onTimeupdate(callback) { timeupdates.push(callback); return () => {} },
    onVisibilityChange: () => () => {},
  }

  const state = load(src('renderer/store/player/state.ts'), { '@common/utils/vueTools': vueTools })
  const progress = load(src('renderer/store/player/playProgress.ts'), { '@common/utils/vueTools': vueTools, '@common/utils/common': common })
  const playbackRate = load(src('renderer/store/player/playbackRate.ts'), { '@common/utils/vueTools': vueTools })
  const saved = { rates: [] }
  const setting = { appSetting, savePlaybackRate: value => { saved.rates.push(value) } }
  const store = load(src('renderer/store/player/action.ts'), {
    './state': state,
    './playProgress': progress,
    '@renderer/store/list/action': { getListMusicsFromCache: () => list },
    '@renderer/store/download/state': { downloadList: [] },
    '@renderer/core/player': {},
    '@common/constants': constants,
    '@common/utils/vueTools': vueTools,
    '@common/utils/common': common,
  })
  events.on('play', () => { state.isPlay.value = true })
  events.on('pause', () => { state.isPlay.value = false })

  const partyStore = createPartyStore()
  const identity = coordinatorModule.getPlaybackSongIdentity
  const actions = load(src('renderer/core/player/action.ts'), {
    '@renderer/plugins/player': plugin,
    '@renderer/store/player/state': state,
    '@renderer/store/player/action': store,
    '@renderer/store/setting': setting,
    '@renderer/store/party': partyStore,
    '../music/index': { getPicPath: async() => '', getLyricInfo: async() => ({ rawlrcInfo: {} }) },
    './preloadState': load(src('renderer/core/player/preloadState.ts'), { '@renderer/core/music/playback/coordinator': coordinatorModule }),
    './utils': { filterList: async({ playerMusicInfo }) => ({ filteredList: list, playerIndex: list.indexOf(playerMusicInfo) }) },
    '@renderer/utils/index': { getRandom: () => 0 },
    '@renderer/store/list/action': {},
    '@renderer/store/list/state': {},
    '@renderer/core/dislikeList': {},
    '@renderer/core/music/playback': {
      getPlaybackSongIdentity: identity,
      playbackResolutionCoordinator: {
        setForegroundHandlers() {},
        cancelForeground() {},
        startForeground: async({ musicInfo }) => ({ kind: 'direct', songIdentity: identity(musicInfo), url: musicInfo.id }),
      },
    },
    '@common/utils/playbackSourceError': sourceError,
  })

  const playing = { room: null, isConnected: true, sent: [], reports: [], queued: [], error: null }
  let onState
  const getState = () => ({ room: playing.room && structuredClone(playing.room), selfClientId: 'self', isConnected: playing.isConnected })
  const partyActions = load(src('renderer/core/party.ts'), {
    '@common/utils/electron': {},
    '@renderer/store/party': partyStore,
    '@renderer/store/player/state': state,
    '@renderer/utils/errorMessage': load(src('renderer/utils/errorMessage.ts')),
    '@renderer/utils/ipc': {
      async sendPartyAction({ action, data }) {
        if (playing.error) throw new Error(playing.error)
        if (action == 'queue_append') playing.queued.push(...data)
        if (action == 'sync_playback') {
          playing.sent.push(data)
          for (const key of ['playing', 'rate']) if (data[key] != null && !data.start) playing.room.playback[key] = data[key]
        }
        if (action == 'ping') playing.reports.push(data)
        return { ...getState(), reason: action == 'leave_room' ? 'room_left' : undefined }
      },
    },
  })
  load(src('renderer/core/useApp/usePlayer/usePlayProgress.ts'), {
    '@common/utils/vueTools': vueTools,
    '@common/utils/common': common,
    '@renderer/plugins/player': plugin,
    '@renderer/store/player/playProgress': progress,
    '@renderer/store/player/state': state,
    '@renderer/store/setting': setting,
    '@renderer/core/player': actions,
    '@renderer/store/list/action': {},
  }).default()
  load(src('renderer/core/useApp/usePlayer/usePlaybackRate.ts'), {
    '@common/utils/vueTools': vueTools,
    '@renderer/plugins/player': plugin,
    '@common/utils': { debounce: callback => callback },
    '@renderer/store/player/playbackRate': playbackRate,
    '@renderer/store/setting': setting,
    '@renderer/store/party': partyStore,
  }).default()
  load(src('renderer/core/useApp/usePlayer/useWatchList.ts'), {
    '@common/utils/vueTools': vueTools,
    '@common/utils': { throttle: callback => callback },
    '@renderer/core/player': actions,
    '@renderer/store/player/action': store,
    '@renderer/store/player/state': state,
  }).default()
  const initParty = load(src('renderer/core/useApp/useParty.ts'), {
    '@common/utils/vueTools': vueTools,
    '@renderer/core/party': partyActions,
    '@renderer/core/player': actions,
    '@renderer/plugins/player': plugin,
    '@renderer/store/party': partyStore,
    '@renderer/store/player/playbackRate': playbackRate,
    '@renderer/store/player/playProgress': progress,
    '@renderer/store/player/state': state,
    '@renderer/store/setting': setting,
    '@renderer/utils/ipc': { onPartyAction(listener) { onState = listener; return () => {} } },
  }).default()

  t.mock.method(console, 'log', () => {})
  actions.initializePlaybackActionController()
  await initParty()
  const run = async(ms = 0) => {
    await flush()
    if (ms) t.mock.timers.tick(ms)
    await flush()
  }
  return Object.assign(playing, {
    actions,
    audio,
    events,
    list,
    loaded,
    party: partyActions,
    partyStore,
    progress: progress.playProgress,
    saved,
    state,
    store,
    run,
    /** 又放了 seconds 秒 */
    async playOn(seconds) {
      for (let i = 0; i < seconds; i++) {
        audio.position++
        await run(1000)
        for (const callback of timeupdates) callback()
      }
    },
    /** 发给房间的操作，去掉没有值的字段 */
    takeSent: () => JSON.parse(JSON.stringify(playing.sent.splice(0))),
    /** 房间换了歌，本机发出操作以后才从答复里知道 */
    change(playback) {
      const { room } = playing
      Object.assign(room.playback, { version: room.playback.version + 1, progress: 0, progressAt: Date.now(), ...playback })
      room.revision++
    },
    /** 收到房间的新状态 */
    async push(patch = {}, reason) {
      const { room } = playing
      playing.room = patch && {
        ...room, ...patch, revision: room.revision + 1, serverTime: Date.now(), playback: { ...room.playback, version: room.playback.version + 1, ...patch.playback },
      }
      onState({ params: { action: 'state', data: { ...getState(), reason } } })
      await run()
    },
    async join(room) {
      playing.room = room
      await partyActions.joinPartyRoom({ roomCode: 'ABCD' })
      await run()
      playing.sent.length = 0
    },
  })
}

describe('桌面端播放器', () => {
  it('加入后从房间的进度开始放，本机的播放列表和稍后播放都不变', async t => {
    const player = await openPlayer(t)
    player.actions.playList('list', 1)
    await player.run()
    player.store.addTempPlayList([{ listId: null, musicInfo: song('later') }])
    t.mock.timers.setTime(START + 10_000)
    await player.join(createRoom())
    assert.deepEqual(player.loaded.at(-1), ['x', 40, true])
    assert.deepEqual([player.progress.nowPlayTimeStr, player.progress.maxPlayTimeStr], ['00:40', '03:20'])
    assert.deepEqual([player.state.playInfo.playerListId, player.state.playInfo.playerPlayIndex, player.state.playMusicInfo.isTempPlay], ['list', 1, true])
    assert.deepEqual(player.state.tempPlayList.map(({ musicInfo }) => musicInfo.id), ['later'])
    assert.deepEqual(player.sent, [])

    // 房间暂停、跳转，本机跟着，不会当成用户的操作发回去
    await player.push({ playback: { playing: false, progress: 90_000 } })
    assert.deepEqual([player.state.isPlay.value, player.audio.position], [false, 90])
    await player.push({ playback: { playing: true, progress: 90_000, progressAt: Date.now() } })
    assert.equal(player.state.isPlay.value, true)
    await player.run(1000)
    assert.deepEqual(player.sent, [])
  })

  it('用户的操作告诉房间', async t => {
    const player = await openPlayer(t)
    await player.join(createRoom())
    player.actions.playList('list', 0)
    await player.run(300)
    assert.deepEqual(player.takeSent(), [{ start: true, currentMusic: song('a'), currentIndex: -1, playing: true, progress: 0 }])
    await player.push({ playback: { currentMusic: song('a'), songVersion: 2, progress: 0, progressAt: Date.now(), waiting: true, leaderClientId: 'self' } })
    assert.deepEqual(player.takeSent().map(({ started, nextMusic }) => started ?? nextMusic.id), [true, 'b'], '出声后开始计时，再说好下一首')
    await player.push({ playback: { waiting: false, nextMusic: song('b') } })

    player.actions.togglePlay()
    await player.run(300)
    assert.deepEqual(player.takeSent(), [{ playing: false }])
    await player.push({ playback: { playing: false, progress: 0 } })
    player.actions.togglePlay()
    await player.run(300)
    assert.deepEqual(player.takeSent(), [{ playing: true }])
    await player.push({ playback: { playing: true, progressAt: Date.now() } })

    for (const origin of ['bar', 'hotkey', 'media_session', 'lyric']) {
      player.events.setProgress(50, origin)
      await player.run(300)
      assert.deepEqual(player.takeSent(), [{ progress: 50_000, ifSongVersion: 2 }])
    }
  })

  it('缓冲、定时关闭、拔掉耳机不影响房间', async t => {
    const player = await openPlayer(t)
    await player.join(createRoom())
    player.events.setProgress(60, 'buffer_recovery')
    await player.run(300)
    assert.deepEqual(player.sent, [])

    window.lx.isPlayedStop = true
    player.actions.pause('device')
    await player.run(300)
    assert.deepEqual([player.sent, player.reports.at(-1), player.state.isPlay.value], [[], { isAway: true }, false])
    assert.match(player.state.playbackNotice.value, /按播放可以接着一起听/)
    player.actions.togglePlay()
    await player.run(300)
    assert.deepEqual([player.sent, player.reports.at(-1), player.state.isPlay.value, player.state.playbackNotice.value], [[], { isAway: false }, true, ''])

    // “接着一起听”和播放键一样，取消已经到点的定时关闭
    window.lx.isPlayedStop = true
    player.actions.pause('device')
    await player.run(300)
    player.partyStore.partyPlayer.resume()
    await player.run(300)
    assert.deepEqual([window.lx.isPlayedStop, player.reports.at(-1), player.state.isPlay.value], [false, { isAway: false }, true])
  })

  it('仅房主可控时，成员点自己的歌只有提示，列表、稍后播放和声音都不变', async t => {
    const player = await openPlayer(t)
    player.actions.playList('list', 1)
    await player.run()
    player.store.addTempPlayList(['l1', 'l2'].map(id => ({ listId: null, musicInfo: song(id) })))
    await player.join(createRoom({ ownerClientId: 'other', settings: { controlMode: 'host', maxMembers: 8 } }))
    const loaded = player.loaded.length
    for (const select of [
      ({ playList }) => { playList('list', 0) },
      ({ playListById }) => { playListById('list', 'c') },
      ({ playMusicByInfo }) => { playMusicByInfo(song('z')) },
      ({ playTempPlayListItem }) => { playTempPlayListItem(1) },
    ]) {
      player.state.playbackNotice.value = ''
      select(player.actions)
      await player.run(300)
      assert.equal(player.state.playbackNotice.value, '只有房主能控制播放')
    }
    assert.deepEqual([player.loaded.length, player.state.playInfo.playerPlayIndex, player.state.isPlay.value], [loaded, 1, true])
    assert.deepEqual(player.state.tempPlayList.map(({ musicInfo }) => musicInfo.id), ['l1', 'l2'])
  })

  it('仅房主可控时，点别的歌单、点一首搜索结果，正在放的临时列表和试听列表都不变', async t => {
    const player = await openPlayer(t)
    const listState = { tempListMeta: { id: 'mine' } }
    const written = []
    const { setTempList } = load(src('renderer/store/list/action.ts'), {
      '@renderer/store/setting': {},
      '@renderer/store/party': player.partyStore,
      '@renderer/store/player/state': player.state,
      './state': listState,
      '@renderer/store/list/listManage': { overwriteListMusics: async({ listId, musicInfos }) => { written.push([listId, musicInfos.length]) } },
      '@renderer/store/list/listManage/action': { stageMusicList() {} },
      '@common/utils/vueTools': vueTools,
      '@common/constants': { LIST_IDS: { TEMP: 'temp' } },
      '@renderer/utils/ipc': {},
      '@common/utils': {},
      '@common/listGroup': {},
      './group': {},
    })
    const { playSearchSong } = load(src('renderer/views/Search/MusicList/useList.ts'), {
      '@common/constants': { LIST_IDS: { DEFAULT: 'default' } },
      '@common/utils/vueTools': vueTools,
      '@renderer/core/player/action': player.actions,
      '@renderer/store/list/action': { getListMusics: async() => player.list, addListMusics: async(id, list) => { written.push([id, list.length]) } },
      '@renderer/store/party': player.partyStore,
      '@renderer/store/search/action': {},
      '@renderer/store/search/music': {},
      '@renderer/store/utils': { canStartPlayback: () => true },
      '@renderer/store/list/listManage/state': { retainMusicList: () => () => {} },
    })
    player.actions.playList('temp', 0)
    await player.run()
    const host = { ownerClientId: 'other', settings: { controlMode: 'host', maxMembers: 8 } }
    await player.join(createRoom(host))
    await setTempList('another', [song('y')])
    await playSearchSong(player.list[1])
    assert.deepEqual([written, listState.tempListMeta.id, player.state.playbackNotice.value], [[], 'mine', '只有房主能控制播放'])
    // 正在放的列表接着加载后面的歌，不受影响
    await setTempList('mine', [song('x'), song('y')])
    assert.deepEqual(written.splice(0), [['temp', 2]])

    await player.push({ settings: { controlMode: 'all', maxMembers: 8 } })
    await setTempList('another', [song('y')])
    await playSearchSong(player.list[1])
    assert.deepEqual([written, listState.tempListMeta.id], [[['temp', 1], ['default', 1]], 'another'])
  })

  it('连按“下一首”，房间说出再下一首以后接着换', async t => {
    const player = await openPlayer(t)
    await player.join(createRoom({ playback: { nextMusic: song('y') } }))
    player.actions.playNext()
    player.actions.playNext()
    // 服务端的答复里已经是新的歌，还不知道再下一首
    player.change({ currentMusic: song('y'), songVersion: 2, nextMusic: null })
    await player.run(1)
    const next = id => ({ start: true, currentMusic: song(id), currentIndex: -1, playing: true, progress: 0 })
    assert.deepEqual(player.takeSent(), [{ ...next('y'), ifSongVersion: 1 }])
    await player.push({ playback: { nextMusic: song('z') } })
    await player.run(1)
    assert.deepEqual(player.takeSent(), [{ ...next('z'), ifSongVersion: 2 }])
  })

  it('房间正在放的歌从自己的列表里删掉以后，再改列表也不会弄错下一首', async t => {
    const player = await openPlayer(t, { ids: ['a', 'b', 'c', 'd', 'e'] })
    await player.join(createRoom())
    player.actions.playList('list', 2)
    player.change({ currentMusic: song('c'), songVersion: 2, leaderClientId: 'self' })
    await player.run(300)
    const loaded = player.loaded.length
    player.list.splice(2, 1)
    player.events.myListUpdate(['list'])
    await player.run()
    for (const id of ['f', 'g']) {
      player.list.push(song(id))
      player.events.myListUpdate(['list'])
      await player.run()
    }
    assert.deepEqual([player.loaded.length, player.state.playMusicInfo.musicInfo.id], [loaded, 'c'])
    assert.equal((await player.actions.getNextPlayMusicInfo()).musicInfo.id, 'd')
  })

  it('放着放着和房间错开，自己追上', async t => {
    const player = await openPlayer(t)
    await player.join(createRoom())
    await player.playOn(5)
    assert.equal(player.audio.position, 35)
    player.audio.position = 33
    await player.playOn(5)
    assert.equal(player.audio.position, 40)
    assert.deepEqual(player.sent, [])
  })

  it('说明状态的提示留到本机再次出声，说明操作的过一会儿才消失', async t => {
    const player = await openPlayer(t)
    await player.join(createRoom({ ownerClientId: 'other', settings: { controlMode: 'host', maxMembers: 8 } }))
    player.events.playbackError({ stage: 'url', code: null, recoverable: false, attempt: 1 })
    await player.run(10_000)
    assert.match(player.state.playbackNotice.value, /这首歌在本机放不出来/)
    await player.push({ playback: { currentMusic: song('b'), songVersion: 2, progress: 0, progressAt: Date.now() } })
    assert.deepEqual([player.audio.src, player.state.isPlay.value, player.state.playbackNotice.value], ['b', true, ''])

    player.actions.playList('list', 0)
    await player.run(300)
    assert.deepEqual([player.audio.src, player.state.isPlay.value, player.state.playbackNotice.value], ['b', true, '只有房主能控制播放'])
    await player.run(6_000)
    assert.equal(player.state.playbackNotice.value, '')
  })

  it('房间停着的时候接着一起听，本机停下的提示就不留了', async t => {
    const player = await openPlayer(t)
    await player.join(createRoom())
    player.actions.pause('device')
    await player.run(300)
    await player.push({ playback: { playing: false } })
    assert.match(player.state.playbackNotice.value, /按播放可以接着一起听/)
    player.partyStore.partyPlayer.resume()
    await player.run(300)
    assert.deepEqual([player.reports.at(-1), player.state.isPlay.value, player.state.playbackNotice.value], [{ isAway: false }, false, ''])
  })

  it('断线再连上，这首歌在本机还是放不出来，提示不会消失', async t => {
    const player = await openPlayer(t)
    await player.join(createRoom())
    player.events.playbackError({ stage: 'url', code: null, recoverable: false, attempt: 1 })
    for (const isConnected of [false, true]) {
      player.isConnected = isConnected
      await player.push()
    }
    assert.deepEqual(player.reports.at(-1), { isAway: false, failedSongVersion: 1 })
    assert.match(player.state.playbackNotice.value, /这首歌在本机放不出来/)
  })

  it('房间没有了，说房间里情况的提示跟着消失，只说明原因', async t => {
    const player = await openPlayer(t)
    const { playbackNotice } = player.state
    await player.join(createRoom())
    player.actions.pause('device')
    await player.run(300)
    assert.match(playbackNotice.value, /房间里的其他人还在听/)
    player.room = null
    await player.party.leavePartyRoom()
    assert.equal(playbackNotice.value, '')

    for (const [reason, notice] of [['room_dismissed', '房主解散了一起听的房间'], [undefined, '你已经不在一起听的房间里了']]) {
      await player.join(createRoom({ ownerClientId: 'other' }))
      player.actions.pause('device')
      await player.run(300)
      await player.push(null, reason)
      assert.equal(playbackNotice.value, notice)
    }
  })

  it('进了房间，播放队列马上换成房间接下来的歌', async t => {
    const player = await openPlayer(t)
    const { party, partyPlayer } = player.partyStore
    let upcoming
    t.after(vue.watchEffect(() => { upcoming = party.room && partyPlayer.getUpcoming() }, { flush: 'sync' }))
    await player.join(createRoom({ playback: { nextMusic: song('n') } }))
    assert.equal(upcoming?.nextMusic.id, 'n')
  })

  it('放完以后：不是自己的列表就等着，是自己的就从列表里接着放', async t => {
    const player = await openPlayer(t)
    const ended = { automatic: true, reason: 'natural_end', startReason: 'auto' }
    await player.join(createRoom())
    player.audio.position = 200
    t.mock.timers.setTime(START + 170_000)
    await player.actions.playNext(ended)
    await player.run(300)
    assert.deepEqual([player.sent, player.state.playMusicInfo.musicInfo.id], [[], 'x'])

    player.actions.playList('list', 0)
    await player.run(300)
    await player.push({ playback: { currentMusic: song('a'), songVersion: 2, progress: 0, progressAt: Date.now(), leaderClientId: 'self', nextMusic: song('b') } })
    player.takeSent()
    // 别人按了下一首，换到本机列表里的 b，列表的位置也跟着走
    await player.push({ playback: { currentMusic: song('b'), songVersion: 3, progress: 0, progressAt: Date.now(), nextMusic: null } })
    assert.deepEqual([player.state.playMusicInfo.listId, player.state.playInfo.playerPlayIndex], ['list', 1])
    player.takeSent()
    player.audio.position = 200
    t.mock.timers.tick(200_000)
    await player.actions.playNext(ended)
    await player.run(1)
    assert.deepEqual(player.takeSent()[0], { start: true, currentMusic: song('c'), currentIndex: -1, playing: true, progress: 0, ifVersion: player.room.playback.version })
  })

  it('房间的倍速不存成自己的设置，退出后换回来', async t => {
    const player = await openPlayer(t, { rate: 1.25 })
    await player.join(createRoom({ playback: { rate: 2 } }))
    assert.deepEqual([player.audio.rate, player.sent], [2, []])
    player.events.setPlaybackRate(1.5)
    await player.run(300)
    assert.deepEqual([player.audio.rate, player.takeSent()], [1.5, [{ rate: 1.5 }]])
    assert.deepEqual(player.saved.rates, [])
    player.room = null
    await player.party.leavePartyRoom()
    await player.run()
    assert.equal(player.audio.rate, 1.25)
    assert.deepEqual([...new Set(player.saved.rates)], [1.25])
  })

  it('从歌曲菜单加入一起听队列，不成功时在播放栏说明，过一会儿消失', async t => {
    const player = await openPlayer(t)
    await player.join(createRoom())
    await player.party.addToPartyQueue([song('a'), { id: 'task', progress: 100, metadata: { musicInfo: song('b') } }])
    assert.deepEqual(player.queued, [{ musicInfo: song('a') }, { musicInfo: song('b') }])
    player.error = 'queue is full'
    await player.party.addToPartyQueue([song('c')])
    assert.equal(player.state.playbackNotice.value, '一起听队列最多 500 首，放不下这么多')
    await player.run(6_000)
    assert.equal(player.state.playbackNotice.value, '')
  })
})

describe('桌面端和服务端的连接', () => {
  it('同步连接上的房间状态交给窗口，窗口的操作交给服务端', async t => {
    const states = []
    const calls = []
    const handlers = {}
    t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: START })
    const party = load(src('main/modules/sync/party.ts'), {
      '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: { party_action: 'party_action' } },
      '@common/party/connection': load(src('common/party/connection.ts'), { './room': partyRoom }),
      '@main/modules/winMain/main': { sendEvent(name, { action, data }) { states.push([name, action, data.room?.revision ?? null, data.isConnected]) } },
      './log': { r_error() {} },
    })
    const handler = load(src('main/modules/sync/client/modules/party/handler.ts'), {
      '@main/modules/sync/log': { info() {} },
      '@main/modules/sync/party': party,
    }).default
    load(src('main/modules/winMain/rendererEvent/party.ts'), {
      '@common/mainIpc': { mainHandle(name, callback) { handlers[name] = async(action, data) => callback({ params: { action, data } }) } },
      '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: { party_action: 'party_action' } },
      '@main/modules/sync/party': party,
      '../main': {},
    }).default()
    let close
    const socket = {
      moduleReadys: {},
      data: { keyInfo: { clientId: 'self' } },
      onClose(callback) { close = callback },
      remoteQueueParty: new Proxy({}, {
        get: (_, name) => async input => {
          calls.push(input === undefined ? name : [name, input])
          return createRoom({ revision: 3 })
        },
      }),
    }
    await handler.party_sync_set_room_state(socket, createRoom())
    await handler.party_sync_finished(socket)
    await handler.onPartySyncAction(socket, { action: 'party_room_state', data: { reason: 'playback_updated', room: createRoom({ revision: 2 }) } })
    assert.equal(socket.moduleReadys.party, true)

    const invoke = handlers.party_action
    assert.equal((await invoke('queue_remove', ['x'])).room.revision, 3)
    t.mock.timers.tick(20_000)
    await new Promise(resolve => { setImmediate(resolve) })
    close()
    assert.equal((await invoke('get_state')).isConnected, false)
    assert.deepEqual(calls, [['party_queue_remove', ['x']], 'party_ping'])
    assert.deepEqual(states, [1, 2, 3, 3, 3].map((revision, index) => ['party_action', 'state', revision, index < 4]))
  })
})
