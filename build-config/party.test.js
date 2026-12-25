// 桌面端 build-config/party.test.js 和手机端 test/shared/party.test.cjs 除了加载方式都一样，改动时两边一起改
const assert = require('node:assert/strict')
const path = require('node:path')
const { afterEach, beforeEach, describe, it, mock } = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const dir = path.resolve(__dirname, '../src/common/party')
const room = loadTsModule(path.join(dir, 'room.ts'))
const { createPartyPlayer } = loadTsModule(path.join(dir, 'player.ts'), { './room': room })
const { createPartyConnection } = loadTsModule(path.join(dir, 'connection.ts'), { './room': room })

const START = 1_700_000_000_000
const DURATION = 240

const song = (id, interval = '04:00') => ({ id, source: 'kw', name: `歌 ${id}`, singer: '歌手', interval })
const track = (id, listId = 'love') => ({ musicInfo: song(id), listId, isTempPlay: false })

/** 等已经发出的请求返回 */
const settle = async() => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}
const tick = async seconds => {
  for (let i = 0; i < Math.round(seconds * 10); i++) {
    mock.timers.tick(100)
    await settle()
  }
}

/** 按服务端的规则处理操作，把结果发给所有设备 */
const createServer = ({ controlMode = 'all' } = {}) => {
  const devices = []
  const state = {
    roomId: 'room',
    ownerClientId: 'a',
    members: [],
    settings: { controlMode, maxMembers: 8 },
    playback: {
      currentMusic: null,
      currentIndex: -1,
      queue: [],
      playing: false,
      progress: 0,
      progressAt: Date.now(),
      duration: null,
      rate: 1,
      version: 0,
      operator: null,
      songVersion: 0,
      waiting: false,
      nextIndex: -1,
      nextMusic: null,
      leaderClientId: null,
    },
    revision: 1,
    serverTime: 0,
  }
  const snapshot = () => structuredClone({ ...state, serverTime: Date.now() })
  const stateFor = device => ({ room: device.isIn ? snapshot() : null, selfClientId: device.id, isConnected: device.isConnected })
  const commit = () => {
    state.revision++
    for (const device of devices) if (device.isConnected && device.isIn) device.party.update(stateFor(device))
  }
  const setClock = patch => {
    const { playback } = state
    const progress = playback.playing && !playback.waiting ? playback.progress + (Date.now() - playback.progressAt) * playback.rate : playback.progress
    Object.assign(playback, { progress, progressAt: Date.now(), version: playback.version + 1 }, patch)
  }
  const server = {
    state,
    stateFor,
    commit,
    setQueue(ids, nextIndex = 0) {
      Object.assign(state.playback, { queue: ids.map(id => ({ id, musicInfo: song(id) })), nextIndex })
      commit()
    },
    /** 某个成员的操作 */
    apply(id, input) {
      const { playback } = state
      if (input.ifSongVersion != null && input.ifSongVersion != playback.songVersion) return
      if (input.ifVersion != null && input.ifVersion != playback.version) return
      if (input.started) {
        if (!playback.waiting) return
        setClock({ progress: input.progress, duration: input.duration, waiting: false })
        commit()
        return
      }
      if (input.nextMusic !== undefined) {
        if (playback.leaderClientId != id) return
        playback.nextMusic = input.nextMusic
        commit()
        return
      }
      if (state.settings.controlMode != 'all' && state.ownerClientId != id) throw new Error('only host can do this operation')
      if (input.start) {
        const index = input.currentIndex ?? -1
        if (index < 0 && !room.isSameMusic(input.currentMusic, playback.nextMusic)) playback.leaderClientId = id
        if (index > -1) playback.nextIndex = index + 1 < playback.queue.length ? index + 1 : -1
        Object.assign(playback, {
          currentMusic: input.currentMusic, currentIndex: index, duration: input.duration ?? null, nextMusic: null, songVersion: playback.songVersion + 1,
        })
      }
      const patch = {}
      for (const key of ['progress', 'playing', 'rate']) if (input[key] != null) patch[key] = input[key]
      if (input.start) patch.waiting = input.playing
      if (Object.keys(patch).length) {
        setClock(patch)
        playback.operator = { clientId: id }
      }
      commit()
    },
    async addDevice(id, options) {
      const device = createDevice(server, id, options)
      devices.push(device)
      state.members.push({ clientId: id, isOnline: true })
      if (options?.isRestarted) {
        device.isIn = true
        commit()
      } else {
        await device.party.enter(async() => {
          device.isIn = true
          commit()
        })
      }
      await settle()
      return device
    },
  }
  return server
}

/**
 * 一台设备：播放器按真实时间走，按顺序放 list 里的歌，加载要花 loadTime 秒，跳转后再过 seekTime 秒才出声，每次出声 stallAfter 秒后都卡 stallTime 秒。
 * farSeekTime 是跳得远、要重新加载时花的秒数。
 * latency 是操作送到服务端的秒数，isResetAtEnd 是放完以后进度和时长归零，estimate 是播放器把时长多算了几秒，endLag 是放完以后过几秒消息才到，
 * chooseTime 是从 list 里选出下一首要花的秒数，比如电台要先上网取歌
 */
const createDevice = (server, id, { loadTime = 0.5, seekTime = 0.1, farSeekTime = seekTime, stallTime = 0, stallAfter = 1.5, list = [], duration = DURATION, estimate = 0, latency = 0, isResetAtEnd = false, endLag = 0, isStopped = false, chooseTime = 0 } = {}) => {
  const party = createPartyPlayer()
  let music = null
  let position = 0
  let since = 0
  let timer = null
  /** 已经放完了，消息还没有到 */
  let ending = null
  /** 停着的时候跳过，再播放要花这么多秒才出声 */
  let playDelay = 0.1
  /** 正在上网取接下来的歌 */
  let isFetching = false
  const failing = new Set()
  const getTime = () => device.isPlaying ? position + Math.max(0, Date.now() - since) / 1000 * device.rate : position
  const stop = () => {
    clearTimeout(timer)
    position = getTime()
    device.isPlaying = device.isSeeking = false
  }
  const reportProgress = () => {
    if (device.isPlaying) party.onProgress()
    setTimeout(reportProgress, 1000)
  }
  setTimeout(reportProgress, 1000)
  /** 换成别的歌以后，上一首的消息就不管了 */
  const unload = () => {
    clearTimeout(ending)
    ending = null
    stop()
  }
  const finish = () => {
    ending = null
    stop()
    if (isResetAtEnd) position = 0
    device.next('ended')
  }
  const jump = time => {
    if (ending) {
      position = time
      since = Date.now()
      return
    }
    const wasPlaying = device.isPlaying || device.isSeeking
    stop()
    const delay = Math.abs(time - position) > 30 ? farSeekTime : seekTime
    position = Math.min(time, device.duration)
    if (!wasPlaying) {
      playDelay = delay
      // 停着的时候跳过去，桌面端的播放器也会报告进度
      setTimeout(() => { party.onProgress() }, delay * 1000)
      return
    }
    device.isSeeking = true
    start(delay)
  }
  /** 加载完成或跳转后出声 */
  const start = delay => {
    clearTimeout(timer)
    playDelay = 0.1
    timer = setTimeout(() => {
      device.isSeeking = false
      if (failing.has(music.id)) {
        device.next('failed')
        return
      }
      // 从末尾开始放，不会出声就放完了
      if (position >= device.duration) {
        finish()
        return
      }
      device.isPlaying = true
      since = Date.now()
      if (stallTime) {
        const { length } = device.seeks
        setTimeout(() => { if (device.seeks.length == length) device.stall(stallTime) }, stallAfter * 1000)
      }
      timer = setTimeout(() => {
        if (endLag) ending = setTimeout(finish, endLag * 1000)
        else finish()
      }, Math.max(0, device.duration - position) / device.rate * 1000)
      party.onPlaying()
    }, delay * 1000)
  }
  const device = {
    id,
    party,
    list,
    /** 放到自己列表的第几首，插播的歌不影响它 */
    at: -1,
    isIn: false,
    isConnected: true,
    isStopped,
    isPlaying: false,
    /** 放着的时候跳了，还没有出声 */
    isSeeking: false,
    /** 报告的进度比实际慢几秒 */
    lag: 0,
    duration,
    rate: 1,
    ownRate: 1,
    failing,
    loads: [],
    seeks: [],
    sends: [],
    notices: [],
    getTime,
    get music() { return music },
    /** 用户点了一首歌 */
    select(item, reason = 'select') {
      if (reason == 'select' && party.handleSelect()) return
      unload()
      music = item.musicInfo
      if (!item.isTempPlay) device.at = device.list.includes(item) ? device.list.indexOf(item) : device.list.findIndex(({ musicInfo }) => musicInfo.id == music.id)
      position = 0
      party.onSelect(reason)
      start(loadTime)
    },
    /** 播放器自己要换到下一首 */
    next(reason) {
      if (party.handleNext(reason)) return
      const current = music
      const known = party.getNext()
      const isWaiting = isFetching
      const choose = () => {
        if (!isWaiting) isFetching = false
        // 选的时候已经换了歌，选出来的就不要了
        if (music != current) return
        const item = known ?? device.list[isWaiting ? 0 : device.at + 1]
        if (item) device.select(item, reason == 'user' ? 'next' : 'auto')
        else party.handleNoNext(reason == 'user')
      }
      // 新的歌还没有取回来又要选，就只有放过的那些
      if (chooseTime && !isWaiting) {
        isFetching = true
        setTimeout(choose, chooseTime * 1000)
      } else choose()
    },
    pressPlay() {
      if (party.onPlay()) return
      start(0.1)
    },
    pressPause() {
      stop()
      party.onPause(true)
    },
    drag(time) {
      jump(time)
      party.onSeek(time)
    },
    /** 播放器里没有歌了 */
    clear() {
      stop()
      music = null
      party.onPause(true)
    },
    /** 声音停了一会儿，但是播放器自己没有发现。进度停在那里，过后接着往前走 */
    stall(seconds) {
      position = getTime()
      since = Date.now() + seconds * 1000
    },
    /** 系统停掉了播放，比如拔掉耳机 */
    interrupt() {
      stop()
      party.onPause(false)
    },
    disconnect() {
      device.isConnected = false
      const member = server.state.members.find(member => member.clientId == id)
      member.isOnline = false
      server.commit()
      party.update({ ...server.stateFor(device), isConnected: false })
    },
    connect() {
      device.isConnected = true
      server.state.members.find(member => member.clientId == id).isOnline = true
      server.commit()
    },
  }
  party.bind({
    getMusic: () => music,
    getTime: () => getTime() - device.lag,
    getDuration: () => music && !(isResetAtEnd && !position) ? device.duration + estimate : 0,
    getRate: () => device.rate,
    isPlaying: () => device.isPlaying || device.isSeeking,
    isStopped: () => device.isStopped,
    clearStop() { device.isStopped = false },
    load(nextMusic, options) {
      unload()
      device.loads.push([nextMusic.id, Math.round(options.time * 10) / 10, options.isPlaying, options.track?.listId ?? null])
      music = nextMusic
      if (options.track) device.at = device.list.indexOf(options.track)
      position = options.time
      if (options.isPlaying) start(loadTime)
    },
    play() { start(playDelay) },
    pause: stop,
    seek(time) {
      device.seeks.push(Math.round(time * 10) / 10)
      jump(time)
    },
    setRate(rate) { device.rate = rate ?? device.ownRate },
    playNext: reason => { device.next(reason) },
    async getNext() { return device.list[device.at + 1] ?? null },
    async send(input) {
      if (!device.isConnected) throw new Error('Sync service is not connected')
      device.sends.push(input)
      if (latency) await new Promise(resolve => setTimeout(resolve, latency * 1000))
      else await null
      if (!device.isConnected) throw new Error('disconnected')
      server.apply(id, input)
    },
    async report(input) {
      if (!device.isConnected) return
      await null
      Object.assign(server.state.members.find(member => member.clientId == id), input)
      server.commit()
    },
    notify(notice) { device.notices.push(notice) },
    delay(callback, ms) {
      const timer = setTimeout(callback, ms)
      return () => { clearTimeout(timer) }
    },
  })
  return device
}

const assertTogether = (devices, id) => {
  assert.deepEqual(devices.map(device => [device.music?.id, device.isPlaying]), devices.map(() => [id, true]))
  const times = devices.map(device => device.getTime())
  assert.ok(Math.max(...times) - Math.min(...times) < 1, `进度相差太多：${times}`)
}

describe('一起听', () => {
  beforeEach(() => { mock.timers.enable({ apis: ['Date', 'setTimeout'], now: START }) })
  afterEach(() => { mock.timers.reset() })

  /** a 建房间并放一首歌，b 随后加入 */
  const createParty = async({ options, a = {}, b = {} } = {}) => {
    const server = createServer(options)
    const deviceA = await server.addDevice('a', { list: ['1', '2', '3'].map(id => track(id)), ...a })
    deviceA.select(track('1'))
    await tick(2)
    const deviceB = await server.addDevice('b', { list: ['x', 'y'].map(id => track(id, 'own')), ...b })
    await tick(2)
    return { server, a: deviceA, b: deviceB }
  }

  describe('跟着房间放', () => {
    it('加入后从房间的进度开始放，差得不多就不去打断', async() => {
      const { a, b } = await createParty()
      assert.deepEqual(b.loads, [['1', 1.5, true, null]])
      assertTogether([a, b], '1')
      assert.deepEqual(b.seeks, [])
      await tick(60)
      assert.deepEqual([a.sends.length, b.sends.length, a.seeks, b.seeks], [3, 0, [], []])
    })

    it('加载慢的设备出声后追上来，会越跳越准', async() => {
      for (const [seekTime, seekCount] of [[0.1, 1], [1.5, 2]]) {
        const { a, b } = await createParty({ b: { loadTime: 4, seekTime } })
        await tick(8)
        assertTogether([a, b], '1')
        assert.equal(b.seeks.length, seekCount)
      }
    })

    it('放着放着和房间错开，会自己追上，不影响别人', async() => {
      const { a, b } = await createParty()
      for (const seekCount of [1, 2]) {
        b.stall(1.6)
        await tick(5)
        assertTogether([a, b], '1')
        assert.equal(b.seeks.length, seekCount)
        await tick(40)
      }
      assert.deepEqual([a.seeks, b.seeks.length], [[], 2])
    })

    it('每次出声后都会卡一下的设备，先多跳一点', async() => {
      for (const [stallTime, stallAfter] of [[1.6, 1.5], [2.8, 1.5], [1.6, 3.5]]) {
        const { server, a, b } = await createParty({ b: { stallTime, stallAfter } })
        await tick(24)
        assertTogether([a, b], '1')
        assert.equal(b.seeks.length, 2)
        server.setQueue(['2', '3'])
        a.next('user')
        await tick(14)
        assertTogether([a, b], '2')
        assert.equal(b.seeks.length, 3)
      }
    })

    it('放着放着才卡住的，每次追上就好，不会提前跳', async() => {
      const { a, b } = await createParty({ b: { stallTime: 2, stallAfter: 12 } })
      let late = 0
      for (let i = 0; i < 90; i++) {
        await tick(1)
        const behind = a.getTime() - b.getTime()
        assert.ok(behind > -1, `跳过头了 ${behind}`)
        late = behind < 1 ? 0 : late + 1
        assert.ok(late <= 4, '一直没有追上')
      }
    })

    it('每首歌刚开始时慢一次的设备，追上就好，不会跳过头', async() => {
      const { server, a, b } = await createParty()
      server.setQueue(['2', '3'])
      for (const id of ['1', '2', '3']) {
        if (id != '1') a.next('user')
        await tick(7)
        b.stall(1.4)
        await tick(5)
        assertTogether([a, b], id)
      }
      assert.equal(b.seeks.length, 3)
    })

    it('跳转慢的设备在快放完的时候跟过去，不会提早换歌', async() => {
      const { a, b } = await createParty({ a: { seekTime: 1.5 } })
      a.stall(2)
      await tick(12)
      assert.equal(a.seeks.length, 2)
      b.drag(DURATION - 4)
      await tick(3)
      assertTogether([a, b], '1')
      await tick(3)
      assertTogether([a, b], '2')
    })

    it('跳转慢的设备停下以后再接着听，一次就跟上', async() => {
      const { a, b } = await createParty({ b: { loadTime: 4, seekTime: 1.5 } })
      await tick(10)
      const { length } = b.seeks
      for (const count of [1, 2]) {
        b.interrupt()
        await tick(20)
        b.pressPlay()
        await tick(5)
        assertTogether([a, b], '1')
        assert.equal(b.seeks.length, length + count)
      }
    })

    it('跳得远要重新加载，花的时间不算在平时的跳转上', async() => {
      const { a, b } = await createParty({ b: { farSeekTime: 1.5 } })
      for (const time of [60, 120, 30]) {
        a.drag(time)
        for (let i = 0; i < 10; i++) {
          await tick(1)
          assert.ok(b.getTime() - a.getTime() < 1, '跳过头了')
        }
        assertTogether([a, b], '1')
      }
      assert.equal(b.seeks.length, 6)
    })

    it('跳过去还没有出声的时候，房间又有别的消息，不会再跳一次', async() => {
      const { server, a, b } = await createParty({ b: { seekTime: 2.8 } })
      a.drag(100)
      for (let i = 0; i < 6; i++) {
        await tick(0.5)
        server.commit()
      }
      assert.equal(b.seeks.length, 1)
      await tick(8)
      assertTogether([a, b], '1')
    })

    it('一直没有出声的，过一会儿再跳一次', async() => {
      const { server, a, b } = await createParty({ b: { seekTime: 60 } })
      a.drag(100)
      for (let i = 0; i < 12; i++) {
        await tick(1)
        server.commit()
      }
      assert.equal(b.seeks.length, 2)
    })

    it('接连卡过几次，恢复以后再卡还是很快就追上', async() => {
      const { a, b } = await createParty()
      for (const seekCount of [1, 2, 3, 4]) {
        await tick(2.5)
        // 太久了，提前跳也补不上
        b.stall(5)
        for (let i = 0; i < 60 && b.seeks.length < seekCount; i++) await tick(0.5)
        assert.equal(b.seeks.length, seekCount)
      }
      await tick(25)
      assertTogether([a, b], '1')
      b.stall(1.6)
      await tick(5)
      assertTogether([a, b], '1')
    })

    it('退出以后又回到这个房间，加载花的时间不算在跳转上', async() => {
      const { server, a, b } = await createParty({ b: { loadTime: 2.5 } })
      await tick(3)
      b.stall(1.6)
      await tick(5)
      b.isIn = false
      b.party.update(server.stateFor(b))
      b.select(track('x', 'own'))
      await tick(10)
      const { length } = b.seeks
      await b.party.enter(async() => {
        b.isIn = true
        b.party.update(server.stateFor(b))
      })
      for (let i = 0; i < 8; i++) {
        await tick(1)
        assert.ok(b.music.id != '1' || b.getTime() - a.getTime() < 1, '跳过头了')
      }
      assertTogether([a, b], '1')
      assert.equal(b.seeks.length, length + 1)
    })

    it('接连偶然卡了两次，不会跳过头', async() => {
      const { a, b } = await createParty()
      await tick(10)
      for (const seconds of [2, 1.3]) {
        b.stall(seconds)
        await tick(5)
        assertTogether([a, b], '1')
        await tick(4)
      }
      assert.equal(b.seeks.length, 2)
    })

    it('别人接连拖动进度，每次都正好跟过去', async() => {
      const { a, b } = await createParty()
      for (const time of [60, 120, 180, 30]) {
        a.drag(time)
        await tick(5)
        assertTogether([a, b], '1')
      }
      assert.equal(b.seeks.length, 4)
    })

    it('偶尔拿到过时的进度，不去打断', async() => {
      const { b } = await createParty()
      for (let i = 0; i < 3; i++) {
        b.lag = 4
        await tick(1.5)
        b.lag = 0
        await tick(2)
      }
      assert.deepEqual(b.seeks, [])
    })

    it('暂停、继续、拖动和倍速，所有设备一致', async() => {
      const { a, b } = await createParty()
      b.pressPause()
      await tick(1)
      assert.deepEqual([a.isPlaying, b.isPlaying], [false, false])
      assert.ok(Math.abs(a.getTime() - b.getTime()) < 1)
      a.pressPlay()
      await tick(1)
      assertTogether([a, b], '1')
      a.drag(100)
      await tick(1)
      assertTogether([a, b], '1')
      assert.ok(b.getTime() > 100)
      assert.equal(b.party.onRate(1.5), true)
      b.rate = 1.5
      await tick(1)
      assert.equal(a.rate, 1.5)
    })

    it('房间停在只有一段的设备没有的地方，它不会一直跳', async() => {
      const { server, a, b } = await createParty({ b: { duration: 30 } })
      a.pressPause()
      a.drag(100)
      await tick(5)
      server.commit()
      await tick(10)
      assert.deepEqual([b.isPlaying, b.getTime(), b.seeks], [false, 30, [100, 100]])
      a.drag(10)
      a.pressPlay()
      await tick(2)
      assertTogether([a, b], '1')
    })

    it('按了暂停马上又按播放，以最后一次为准', async() => {
      const { a, b } = await createParty()
      a.pressPause()
      await tick(0.1)
      a.pressPlay()
      await tick(1)
      assertTogether([a, b], '1')
      assert.equal(a.sends.filter(input => input.playing === false).length, 0)
    })

    it('连续点几首歌只发最后一首，期间收到的旧状态不会把歌换回去', async() => {
      const { server, a, b } = await createParty()
      a.select(track('2'))
      await tick(0.1)
      server.commit()
      a.select(track('3'))
      server.commit()
      assert.equal(a.music.id, '3')
      await tick(2)
      assertTogether([a, b], '3')
      assert.equal(a.sends.filter(input => input.start).length, 2)
      assert.deepEqual(a.loads, [])
    })

    it('两个人同时点歌，最后听的是同一首', async() => {
      const { a, b } = await createParty()
      a.select(track('2'))
      b.select(track('x', 'own'))
      await tick(3)
      assertTogether([a, b], a.music.id)
    })

    it('房间还没有歌时，谁先放就从谁开始', async() => {
      const server = createServer()
      const a = await server.addDevice('a')
      const b = await server.addDevice('b', { list: [track('x', 'own')] })
      b.select(track('x', 'own'))
      await tick(3)
      assertTogether([a, b], 'x')
      assert.equal(server.state.playback.leaderClientId, 'b')
    })

    it('有人从头重放同一首歌，正在放的设备也从头开始', async() => {
      const { a, b } = await createParty()
      await tick(30)
      a.select(track('1'))
      await tick(3)
      assertTogether([a, b], '1')
      assert.ok(a.getTime() < 4, `停在 ${a.getTime()}`)
    })

    it('单曲循环时，还没放完的设备不会把房间带回歌尾', async() => {
      const { server, a, b } = await createParty({ a: { list: ['1', '1'].map(id => track(id)) }, b: { duration: DURATION + 1 } })
      await tick(DURATION)
      assertTogether([a, b], '1')
      assert.equal(server.state.playback.songVersion, 2, '只重新开始一次')
    })

    it('“放完了”的消息在房间又从头开始以后才到，照样跟着从头放', async() => {
      for (const list of [['1', '1'], ['1']]) {
        const { a, b } = await createParty({ a: { list: list.map(id => track(id)) }, b: { duration: DURATION - 1, endLag: 0.7 } })
        await tick(DURATION + 3)
        // 没有下一首时，房间停在开头
        if (list.length == 1) a.pressPlay()
        await tick(3)
        assertTogether([a, b], '1')
        assert.deepEqual(b.notices, [])
      }
    })

    it('跳转慢的设备先从头放时，不会跳过开头', async() => {
      const { server, a, b } = await createParty({
        a: { list: ['1', '1'].map(id => track(id)), loadTime: 3 },
        b: { loadTime: 4, seekTime: 1.5, duration: DURATION - 1 },
      })
      await tick(DURATION + 5)
      assertTogether([a, b], '1')
      assert.deepEqual(b.sends.filter(({ started }) => started).map(({ progress }) => progress), [0])
      assert.equal(server.state.playback.songVersion, 2)
    })

    it('退出后倍速换回自己的设置', async() => {
      const { server, a, b } = await createParty()
      b.ownRate = 1.25
      a.party.onRate(2)
      await tick(1)
      assert.equal(b.rate, 2)
      // 跟着房间改的倍速不用再告诉房间
      assert.deepEqual([b.party.onRate(2), b.sends], [true, []])
      b.party.update({ room: null, selfClientId: 'b', isConnected: true, reason: 'room_left' })
      assert.deepEqual([b.rate, b.notices, server.state.playback.rate], [1.25, [], 2])
    })
  })

  describe('换到下一首', () => {
    it('放完后由列表的主人接着放，其他人跟上', async() => {
      const { server, a, b } = await createParty()
      await tick(DURATION)
      assertTogether([a, b], '2')
      assert.equal(server.state.playback.leaderClientId, 'a')
      assert.equal(b.sends.filter(input => input.start).length, 0)
    })

    it('先放一起听队列里的歌，再回到原来的列表', async() => {
      const { server, a, b } = await createParty()
      server.setQueue(['q1', 'q2'])
      await tick(DURATION)
      assertTogether([a, b], 'q1')
      b.next('user')
      await tick(2)
      assertTogether([a, b], 'q2')
      assert.equal(server.state.playback.leaderClientId, 'a')
    })

    it('别人按下一首，换到列表主人的下一首，主人从自己的列表里放', async() => {
      const { server, a, b } = await createParty()
      b.next('user')
      await tick(2)
      assertTogether([a, b], '2')
      assert.deepEqual(a.loads, [['2', 0, true, 'love']])
      assert.equal(server.state.playback.leaderClientId, 'a')
      b.next('user')
      await tick(2)
      assertTogether([a, b], '3')
    })

    it('连按“下一首”，在列表主人的播放列表里接着往后换', async() => {
      // 隔得近时上一次还没有返回，远一点时主人还没来得及说下一首是什么
      for (const gap of [0, 0.1, 0.3, 0.5, 1]) {
        const { server, a, b } = await createParty({ a: { list: ['1', '2', '3', '4'].map(id => track(id)), latency: 0.2 }, b: { latency: 0.2 } })
        b.next('user')
        await tick(gap)
        b.next('user')
        await tick(gap)
        b.next('user')
        await tick(4)
        assertTogether([a, b], '4')
        assert.equal(server.state.playback.leaderClientId, 'a')
      }
    })

    it('连按“下一首”以后又点了别的歌，以点的为准', async() => {
      const { a, b } = await createParty({ b: { latency: 0.2, list: ['x', 'y', 'z'].map(id => track(id, 'own')) } })
      b.next('user')
      b.next('user')
      b.select(track('y', 'own'))
      await tick(5)
      assertTogether([a, b], 'y')
    })

    it('列表的主人没有下一首时，放自己列表里的', async() => {
      const { server, a, b } = await createParty({ a: { list: [track('1')] } })
      a.select(track('1'))
      await tick(0.5)
      b.next('user')
      await tick(4)
      assertTogether([a, b], 'x')
      assert.equal(server.state.playback.leaderClientId, 'b')
    })

    it('点了一首歌马上按“下一首”，放这首歌后面的', async() => {
      for (const gap of [0.1, 0.4]) {
        const { server, a, b } = await createParty({ b: { latency: 0.3, list: ['x', 'y'].map(id => track(id, 'own')) } })
        b.select(track('x', 'own'))
        await tick(gap)
        b.next('user')
        await tick(3)
        assertTogether([a, b], 'y')
        assert.equal(server.state.playback.leaderClientId, 'b')
      }
    })

    it('播放队列里点列表主人的下一首，一起听队列里的还留着', async() => {
      const { server, a, b } = await createParty()
      server.setQueue(['q1'])
      b.party.playQueueItem(-1)
      await tick(2)
      assertTogether([a, b], '2')
      assert.deepEqual([server.state.playback.nextIndex, server.state.playback.leaderClientId], [0, 'a'])
    })

    it('播放队列显示一起听队列剩下的歌，之后是列表主人的下一首', async() => {
      const { server, a, b } = await createParty()
      const upcoming = device => {
        const { queue, nextMusic, isListOwner } = device.party.getUpcoming()
        return [queue.map(item => [item.index, item.id]), nextMusic?.id, isListOwner]
      }
      assert.deepEqual([upcoming(a), upcoming(b)], [[[], undefined, true], [[], '2', false]])
      server.setQueue(['q1', 'q2'])
      assert.deepEqual(upcoming(b)[0], [[0, 'q1'], [1, 'q2']])
      a.next('user')
      await tick(2)
      assert.deepEqual([upcoming(a), upcoming(b)], [[[[1, 'q2']], undefined, true], [[[1, 'q2']], undefined, false]])

      b.disconnect()
      b.next('user')
      await tick(2)
      assert.deepEqual([b.music.id, upcoming(b)[0]], ['q2', []], '断线后自己往后放了一首')
      const restarted = await server.addDevice('c', { isRestarted: true })
      assert.equal(restarted.party.getUpcoming(), null, '没有跟着房间放')
    })

    it('有人刚暂停或拖回去，放完的设备不会把歌切走', async() => {
      const { server, a, b } = await createParty()
      await tick(DURATION - a.getTime() - 1)
      a.next('ended')
      server.apply('b', { progress: 10_000 })
      await tick(2)
      assertTogether([a, b], '1')
      assert.ok(a.getTime() < 20)
    })

    it('只有试听片段的设备先放完，会等其他人听完再一起换', async() => {
      for (const id of ['a', 'b']) {
        const { server, ...devices } = await createParty({ [id]: { duration: 30 } })
        const other = devices[id == 'a' ? 'b' : 'a']
        await tick(60)
        assert.deepEqual([devices[id].notices, devices[id].isPlaying, other.isPlaying, other.music.id], [['song_failed'], false, true, '1'])
        // 有人拖回片段以内，又能一起听
        other.drag(5)
        await tick(2)
        assertTogether([devices.a, devices.b], '1')
        await tick(DURATION)
        assertTogether([devices.a, devices.b], '2')
        assert.equal(server.state.playback.leaderClientId, 'a')
      }
    })

    it('只有试听片段的设备拖到片段后面，别人又拖回来：放完片段就等着，不会反复再放', async() => {
      for (const isResetAtEnd of [true, false]) {
        const { server, a, b } = await createParty({ b: { duration: 30, isResetAtEnd } })
        b.drag(200)
        await tick(5)
        a.drag(10)
        await tick(5)
        assertTogether([a, b], '1')
        await tick(30)
        const { length } = b.seeks
        for (let i = 0; i < 5; i++) {
          server.commit()
          await tick(1)
        }
        assert.deepEqual([a.isPlaying, b.isPlaying, b.seeks.length, server.state.members[1].failedSongVersion], [true, false, length, 1])
      }
    })

    it('上一首放完了，这一首在本机只有前面一小段：不会反复再放，等大家一起换', async() => {
      for (const isResetAtEnd of [true, false]) {
        for (const isOwnPick of [true, false]) {
          const { server, a, b } = await createParty({ b: { isResetAtEnd } })
          await tick(DURATION - 10)
          b.duration = 0
          if (isOwnPick) b.select(track('x', 'own'))
          else a.next('user')
          await tick(3)
          const { length } = b.seeks
          await tick(10)
          const { songVersion } = server.state.playback
          assert.deepEqual([a.isPlaying, b.isPlaying, b.seeks.length, songVersion, server.state.members[1].failedSongVersion], [true, false, length, 2, 2])
        }
      }
    })

    it('所有人都只有试听片段时，放完片段就换', async() => {
      const { a, b } = await createParty({ a: { duration: 30 }, b: { duration: 30 } })
      await tick(33)
      assertTogether([a, b], '2')
      await tick(33)
      assertTogether([a, b], '3')
    })

    it('列表的主人掉线后，由别人换到他之前说好的下一首', async() => {
      const { server, a, b } = await createParty()
      a.disconnect()
      await tick(DURATION)
      assert.deepEqual([b.music.id, b.isPlaying], ['2', true])
      assert.equal(server.state.playback.songVersion, 2)
    })

    it('放完以后播放器的进度归零，不会当成只有一段', async() => {
      const { server, a, b } = await createParty({ b: { isResetAtEnd: true } })
      // 列表主人的网络不通，服务端还不知道
      a.isConnected = false
      await tick(DURATION + 2)
      assert.deepEqual([b.music.id, b.isPlaying, b.notices, server.state.members[1].failedSongVersion], ['2', true, [], undefined])
    })

    it('播放器把时长多算了几秒，放完以后不会又重新放', async() => {
      const { a, b } = await createParty({ b: { estimate: 8, latency: 0.3 }, a: { latency: 0.3 } })
      b.select(track('x', 'own'))
      await tick(DURATION + 0.4)
      const loads = b.loads.length + b.seeks.length
      await tick(3)
      assertTogether([a, b], 'y')
      assert.deepEqual([b.loads.length + b.seeks.length, b.notices], [loads, []])
    })

    it('放完以后列表的主人还在上网取下一首，这时别人换了歌或者拖回去，以别人的为准', async() => {
      for (const chooseTime of [3, 8]) {
        for (const [act, id] of [[b => { b.select(track('x', 'own')) }, 'x'], [b => { b.drag(100) }, '1']]) {
          const { server, a, b } = await createParty({ a: { list: [track('1')], chooseTime } })
          await tick(DURATION - 3)
          assert.deepEqual([a.isPlaying, server.state.playback.playing], [false, true])
          a.list.push(track('2'))
          act(b)
          await tick(2)
          assertTogether([a, b], id)
          await tick(10)
          assertTogether([a, b], id)
        }
      }
    })

    it('列表的主人上网取下一首花了很久，也等它取回来，不会从头放', async() => {
      const { a, b } = await createParty({ options: { controlMode: 'host' }, a: { list: [track('1')], chooseTime: 12 } })
      await tick(DURATION - 3)
      a.list.push(track('2'))
      await tick(8)
      assert.equal(a.isPlaying, false)
      await tick(8)
      assertTogether([a, b], '2')
    })

    it('列表放完就停下，按播放从头放', async() => {
      const { server, a, b } = await createParty({ a: { list: [track('1')] } })
      await tick(DURATION)
      const { playing, progress } = server.state.playback
      assert.deepEqual([playing, progress, a.isPlaying, b.isPlaying], [false, 0, false, false])
      b.pressPlay()
      await tick(1)
      assertTogether([a, b], '1')
    })

    it('上一首：队列里有就换过去，没有就从头放这一首', async() => {
      const { server, a, b } = await createParty()
      server.setQueue(['q1', 'q2'])
      a.next('user')
      await tick(1)
      a.next('user')
      await tick(10)
      assert.equal(b.party.handlePrevious(), true)
      await tick(1)
      assertTogether([a, b], 'q1')
      await tick(10)
      b.party.handlePrevious()
      await tick(1)
      assertTogether([a, b], 'q1')
      assert.ok(a.getTime() < 2)
      assert.equal(a.party.handlePrevious(), false)
    })

    it('直接拖到最末尾，马上换到下一首，不会当成放不出来', async() => {
      for (const isResetAtEnd of [true, false]) {
        for (const getDragger of [({ a }) => a, ({ b }) => b]) {
          const party = await createParty({ a: { isResetAtEnd }, b: { isResetAtEnd } })
          await tick(20)
          getDragger(party).drag(DURATION)
          await tick(2)
          assertTogether([party.a, party.b], '2')
          assert.deepEqual([party.a.notices, party.b.notices], [[], []])
        }
      }
    })

    it('刚换歌就拖到快结束，又按“上一首”，房间还没有答复就放完了，也会从头放', async() => {
      const { a, b } = await createParty({ a: { loadTime: 5 }, b: { isResetAtEnd: true, latency: 4 } })
      await tick(5)
      a.next('user')
      await tick(1)
      b.drag(DURATION - 2)
      await tick(0.1)
      b.party.handlePrevious()
      await tick(8)
      assertTogether([a, b], '2')
      assert.deepEqual([a.getTime() < 8, b.notices], [true, []])
    })
  })

  describe('放不出来', () => {
    it('只有自己放不出来时等下一首，不影响别人', async() => {
      const { a, b } = await createParty({ b: { list: [] } })
      b.failing.add('2')
      a.next('user')
      await tick(10)
      assert.deepEqual([a.music.id, a.isPlaying, b.isPlaying], ['2', true, false])
      assert.deepEqual(b.notices, ['song_failed'])
      await tick(DURATION)
      assertTogether([a, b], '3')
    })

    it('分得清是等其他人听完，还是马上就换', async() => {
      const { a, b } = await createParty()
      const isWaiting = () => [a, b].map(({ party }) => party.isWaitingForOthers())
      assert.deepEqual(isWaiting(), [false, false])
      b.party.onFailed()
      assert.deepEqual(isWaiting(), [false, true])
      await tick(1)
      a.party.onFailed()
      assert.deepEqual(isWaiting(), [false, true], '没有人在听了，马上就换。这时还没有告诉 b')
      await tick(0.1)
      assert.deepEqual(isWaiting(), [false, false])
      assert.equal(createPartyPlayer().isWaitingForOthers(), false, '不在房间里')
    })

    it('所有人都放不出来就换下一首', async() => {
      const { a, b } = await createParty()
      a.failing.add('2')
      b.failing.add('2')
      a.next('user')
      await tick(3)
      assertTogether([a, b], '3')
    })

    it('按播放再试一次', async() => {
      const { a, b } = await createParty()
      b.failing.add('2')
      a.next('user')
      await tick(5)
      assert.equal(b.isPlaying, false)
      b.failing.clear()
      b.pressPlay()
      await tick(2)
      assertTogether([a, b], '2')
    })

    it('只有一个人在听时，他断开或被打断一会儿，先不换歌', async() => {
      for (const id of ['a', 'b']) {
        for (const isOffline of [true, false]) {
          const { server, ...devices } = await createParty({ [id]: { duration: 30 } })
          const silent = devices[id]
          const listener = devices[id == 'a' ? 'b' : 'a']
          const leave = () => { isOffline ? listener.disconnect() : listener.interrupt() }
          const back = () => { isOffline ? listener.connect() : listener.pressPlay() }
          await tick(40)
          leave()
          await tick(4)
          back()
          await tick(2)
          assert.deepEqual([listener.music.id, listener.isPlaying, silent.isPlaying, server.state.playback.songVersion], ['1', true, false, 1])
          leave()
          await tick(12)
          assert.deepEqual([silent.isPlaying, server.state.playback.songVersion], [true, 2], '等不到他回来')
        }
      }
    })

    it('接连几首都放不出来就停下', async() => {
      const { server, a, b } = await createParty()
      server.setQueue(['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7'])
      for (const { failing } of [a, b]) for (const { id } of server.state.playback.queue) failing.add(id)
      a.next('user')
      await tick(20)
      assert.deepEqual([server.state.playback.currentMusic.id, server.state.playback.playing], ['q5', false])
      assert.ok(a.notices.includes('too_many_failed'))
    })
  })

  describe('本机先不放', () => {
    it('拔掉耳机、定时关闭只停本机，按播放接着跟', async() => {
      const { server, a, b } = await createParty()
      b.interrupt()
      await tick(30)
      assert.deepEqual([a.isPlaying, b.notices, server.state.members[1].isAway], [true, ['away'], true])
      a.next('user')
      await tick(5)
      assert.equal(b.music.id, '1')
      b.pressPlay()
      await tick(2)
      assertTogether([a, b], '2')
      assert.equal(server.state.members[1].isAway, false)
    })

    it('只有自己一个人时，房间也停下', async() => {
      const { server, a, b } = await createParty()
      b.disconnect()
      a.interrupt()
      await tick(1)
      assert.equal(server.state.playback.playing, false)
      assert.deepEqual(a.notices, [])
    })

    it('只有自己一个人时停下，不会反复告诉服务端', async() => {
      const { a, b } = await createParty()
      b.disconnect()
      a.isStopped = true
      a.interrupt()
      await tick(1)
      const { length } = a.sends
      await tick(10)
      assert.equal(a.sends.length, length)
    })

    it('定时关闭以后再加入、接着听、按下一首或点队列里的歌，都会出声', async() => {
      const joined = await createParty({ b: { isStopped: true } })
      assertTogether([joined.a, joined.b], '1')
      for (const [act, id] of [
        [b => { b.party.resume() }, '1'],
        [b => { b.next('user') }, 'q1'],
        [b => { b.party.playQueueItem(1) }, 'q2'],
      ]) {
        const { server, a, b } = await createParty()
        server.setQueue(['q1', 'q2'])
        b.isStopped = true
        b.interrupt()
        await tick(3)
        assert.equal(b.isPlaying, false)
        act(b)
        await tick(2)
        assertTogether([a, b], id)
      }
    })

    it('歌还在加载时停下的，接着听会重新出声', async() => {
      for (const act of [b => { b.party.resume() }, b => { b.pressPlay() }]) {
        const { a, b } = await createParty({ options: { controlMode: 'host' }, b: { loadTime: 3 } })
        await tick(5)
        a.next('user')
        await tick(1)
        b.pressPause()
        await tick(5)
        assert.deepEqual([a.isPlaying, b.isPlaying], [true, false])
        act(b)
        await tick(5)
        assertTogether([a, b], '2')
      }
    })

    it('列表的主人停下以后，其他人接着听他的播放列表', async() => {
      const { server, a, b } = await createParty({ a: { list: ['1', '2', '3', '4', '5'].map(id => track(id)), latency: 0.3 } })
      a.interrupt()
      for (const id of ['2', '3']) {
        await tick(DURATION + 2)
        assert.deepEqual([b.music.id, b.isPlaying, a.isPlaying, a.notices], [id, true, false, ['away']])
      }
      // 还没有来得及说再下一首是什么，也会等一等
      b.next('user')
      b.next('user')
      await tick(3)
      assert.deepEqual([b.music.id, server.state.playback.leaderClientId], ['5', 'a'])
      a.pressPlay()
      await tick(2)
      assertTogether([a, b], '5')
    })

    it('定时关闭到点后，不再放房间换的新歌', async() => {
      const { a, b } = await createParty()
      b.isStopped = true
      a.next('user')
      await tick(3)
      assert.deepEqual([b.isPlaying, b.loads.length, b.notices], [false, 1, ['away']])
    })

    it('房间停着时不能出声，什么也不用说；别人接着放了才算停下，之后再跟上', async() => {
      const { server, a, b } = await createParty()
      a.pressPause()
      await tick(2)
      b.isStopped = true
      server.setQueue(['q1'])
      await tick(2)
      assert.deepEqual([b.notices, !!server.state.members[1].isAway, b.party.willFollow()], [[], false, true])
      a.pressPlay()
      await tick(2)
      assert.deepEqual([a.isPlaying, b.isPlaying, b.notices, server.state.members[1].isAway, b.party.willFollow()], [true, false, ['away'], true, false])
      b.isStopped = false
      b.party.resume()
      await tick(2)
      assertTogether([a, b], '1')
    })

    it('歌还没有加载好，定时关闭就到点了：不再出声，再接着一起听时跟上', async() => {
      const { a, b } = await createParty({ b: { loadTime: 3 } })
      a.next('user')
      await tick(0.4)
      assert.deepEqual([b.loads.at(-1)[0], a.isPlaying], ['2', false])
      b.isStopped = true
      await tick(5)
      assert.deepEqual([b.isPlaying, b.notices], [false, ['away']])
      b.party.resume()
      await tick(5)
      assertTogether([a, b], '2')
    })
  })

  describe('仅房主可控', () => {
    const options = { controlMode: 'host' }

    it('成员不能切歌、拖动，会回到房间的进度', async() => {
      const { server, a, b } = await createParty({ options })
      const { version } = server.state.playback
      b.select(track('x', 'own'))
      await tick(2)
      b.drag(200)
      await tick(2)
      b.next('user')
      await tick(2)
      assertTogether([a, b], '1')
      assert.equal(server.state.playback.version, version)
      assert.deepEqual(b.notices, ['host_only', 'host_only', 'host_only'])
    })

    it('成员点歌之前先问一下，不能控制就什么都不动', async() => {
      const { b } = await createParty({ options })
      assert.deepEqual([b.party.handleSelect(), b.notices, b.loads.length], [true, ['host_only'], 1])
      const { a, b: member } = await createParty()
      assert.deepEqual([a.party.handleSelect(), member.party.handleSelect(), member.notices], [false, false, []])
    })

    it('成员点的歌放到一半改成仅房主可控，照常接着放他的播放列表', async() => {
      const { server, a, b } = await createParty({ b: { list: ['x', 'y', 'z'].map(id => track(id, 'own')) } })
      b.select(b.list[0])
      await tick(2)
      server.state.settings.controlMode = 'host'
      server.commit()
      a.next('user')
      await tick(2)
      assertTogether([a, b], 'y')
      await tick(DURATION)
      assertTogether([a, b], 'z')
      assert.deepEqual([server.state.playback.leaderClientId, b.notices], ['b', []])
    })

    it('房主停下以后，其他人接着听他的播放列表', async() => {
      const { server, a, b } = await createParty({ options })
      a.interrupt()
      for (const id of ['2', '3']) {
        await tick(DURATION + 3)
        assert.deepEqual([b.music.id, b.isPlaying, a.isPlaying, a.notices], [id, true, false, ['away']])
      }
      assert.deepEqual(a.loads, [['2', 0, false, 'love'], ['3', 0, false, 'love']])
      a.pressPlay()
      await tick(2)
      assertTogether([a, b], '3')
      a.interrupt()
      await tick(DURATION)
      assert.deepEqual([server.state.playback.playing, server.state.playback.progress, b.isPlaying], [false, 0, false], '列表放完了')
    })

    it('房主停下以后，其他人放不出来的歌会跳过', async() => {
      const { server, a, b } = await createParty({ options })
      a.interrupt()
      b.failing.add('2')
      await tick(DURATION + 5)
      assert.deepEqual([b.music.id, b.isPlaying, a.isPlaying], ['3', true, false])
      for (let i = 0; i < 9; i++) a.list.push(track(`f${i}`))
      for (const { musicInfo } of a.list) b.failing.add(musicInfo.id)
      await tick(DURATION + 20)
      assert.deepEqual([server.state.playback.playing, server.state.playback.currentMusic.id], [false, 'f4'], '接连几首都放不出来')
    })

    it('没有人在听时，停下的房主不用接着换歌', async() => {
      const { server, a, b } = await createParty({ options })
      a.interrupt()
      b.pressPause()
      await tick(DURATION + 20)
      assert.equal(server.state.playback.songVersion, 1)
      b.pressPlay()
      await tick(3)
      assert.deepEqual([b.music.id, b.isPlaying, a.isPlaying], ['2', true, false])
    })

    it('房主的应用重启后，先放完知道的歌再停下，不动他自己的播放器', async() => {
      const { server, a, b } = await createParty({ options })
      const c = await server.addDevice('c', { isRestarted: true, list: [track('x', 'own')] })
      a.disconnect()
      server.state.ownerClientId = 'c'
      server.setQueue(['q1'])
      c.select(track('x', 'own'))
      await tick(DURATION + 3)
      assert.deepEqual([b.music.id, b.isPlaying, c.music.id, c.loads], ['q1', true, 'x', []])
      await tick(DURATION + 3)
      assert.deepEqual([server.state.playback.playing, b.isPlaying, c.music.id], [false, false, 'x'])
      c.party.resume()
      c.pressPlay()
      await tick(2)
      assertTogether([b, c], 'q1')
    })

    it('房主的应用重启后接着听，照常把下一首告诉大家', async() => {
      const { server, a, b } = await createParty({ options })
      const c = await server.addDevice('c', { isRestarted: true, list: ['1', 'x'].map(id => track(id, 'own')) })
      c.at = 0
      server.state.ownerClientId = 'c'
      Object.assign(server.state.playback, { leaderClientId: 'c', nextMusic: null })
      server.commit()
      await tick(1)
      c.party.resume()
      await tick(2)
      assertTogether([a, b, c], '1')
      assert.equal(server.state.playback.nextMusic.id, 'x')
    })

    it('放到一半才改的，列表的主人下一首还是这一首时，照样从他的列表里放', async() => {
      // 单曲循环，或者随机播放正好又选到它
      const { server, a, b } = await createParty({ b: { list: ['x', 'x', 'y'].map(id => track(id, 'own')) } })
      b.select(b.list[0])
      await tick(3)
      server.state.settings.controlMode = 'host'
      server.commit()
      for (const id of ['x', 'y']) {
        await tick(DURATION)
        assertTogether([a, b], id)
        assert.ok(a.getTime() < 10, '从头放的')
        assert.equal(server.state.playback.leaderClientId, 'b')
      }
    })

    it('列表的主人下一首正好是队列里刚放完的，也接着往后放，不会一直重复', async() => {
      const { server, a, b } = await createParty({ b: { list: ['x', 'y', 'z'].map(id => track(id, 'own')) } })
      server.setQueue(['y'])
      b.select(b.list[0])
      await tick(3)
      server.state.settings.controlMode = 'host'
      server.commit()
      for (const id of ['y', 'y', 'z']) {
        await tick(DURATION)
        assertTogether([a, b], id)
      }
      assert.equal(server.state.playback.leaderClientId, 'b')
    })

    it('列表的主人下一首还是这一首时，房主按“下一首”会换成别的', async() => {
      const { server, a, b } = await createParty({ b: { list: ['x', 'x'].map(id => track(id, 'own')) } })
      b.select(b.list[0])
      await tick(3)
      server.state.settings.controlMode = 'host'
      server.commit()
      a.next('user')
      await tick(3)
      assertTogether([a, b], '2')
    })

    it('列表的主人下一首还是这一首时，断线的人按“下一首”也会换成别的', async() => {
      const { a, b } = await createParty({ b: { list: ['x', 'x'].map(id => track(id, 'own')) } })
      b.select(b.list[0])
      await tick(3)
      a.disconnect()
      assert.equal(a.party.getUpcoming().nextMusic, null)
      a.next('user')
      await tick(3)
      assert.deepEqual([a.music.id, a.isPlaying], ['2', true])
    })

    it('列表的主人刚换歌就断线，重新连上以后再说一次下一首', async() => {
      const { server, a, b } = await createParty({ b: { latency: 0.5, list: ['x', 'y', 'z'].map(id => track(id, 'own')) } })
      b.select(b.list[0])
      await tick(5)
      server.state.settings.controlMode = 'host'
      server.commit()
      a.next('user')
      await tick(0.3)
      b.disconnect()
      await tick(3)
      assert.deepEqual([server.state.playback.currentMusic.id, server.state.playback.nextMusic], ['y', null])
      b.connect()
      await tick(2)
      assert.equal(server.state.playback.nextMusic.id, 'z')
      await tick(DURATION)
      assertTogether([a, b], 'z')
    })

    it('放到一半列表的主人改了播放列表，快放完时再告诉大家新的下一首', async() => {
      const { server, a, b } = await createParty({ b: { list: ['x', 'y', 'z'].map(id => track(id, 'own')) } })
      const getAnnounced = () => b.sends.flatMap(({ nextMusic }) => nextMusic?.id ?? [])
      b.select(b.list[0])
      await tick(3)
      server.state.settings.controlMode = 'host'
      server.commit()
      b.list.splice(1, 0, track('new', 'own'))
      await tick(DURATION)
      assertTogether([a, b], 'new')
      assert.deepEqual(getAnnounced(), ['y', 'new', 'y'])
      await tick(DURATION)
      assertTogether([a, b], 'y')
      assert.deepEqual(getAnnounced(), ['y', 'new', 'y', 'z'], '没有变就不用再说')
    })

    it('能不能换歌：没有控制权而且正跟着房间放的不能', async() => {
      const { server, a, b } = await createParty({ options })
      const isLocked = () => [a, b].map(device => device.party.isLocked())
      assert.deepEqual(isLocked(), [false, true])
      b.disconnect()
      assert.deepEqual(isLocked(), [false, false])
      b.connect()
      assert.deepEqual(isLocked(), [false, true])
      server.state.settings.controlMode = 'all'
      server.commit()
      assert.deepEqual(isLocked(), [false, false])
    })

    it('成员按暂停只停自己', async() => {
      const { server, a, b } = await createParty({ options })
      b.pressPause()
      await tick(3)
      assert.deepEqual([a.isPlaying, b.isPlaying, server.state.playback.playing], [true, false, true])
      b.pressPlay()
      await tick(1)
      assertTogether([a, b], '1')
    })
  })

  describe('断线和重启', () => {
    it('断线后自己接着放，房间没有动过就让房间跟上来', async() => {
      const { server, a, b } = await createParty()
      b.disconnect()
      a.disconnect()
      server.state.playback.queue = ['q1', 'q2'].map(id => ({ id, musicInfo: song(id) }))
      await tick(10)
      a.next('user')
      await tick(2)
      assert.equal(a.music.id, '2')
      a.connect()
      await tick(1)
      assert.equal(server.state.playback.currentMusic.id, '2')
      b.connect()
      await tick(2)
      assertTogether([a, b], '2')
    })

    it('断线期间拖动过进度，重新连上后大家跟上，接下来还是放列表主人的歌', async() => {
      const { server, a, b } = await createParty()
      b.disconnect()
      b.drag(100)
      await tick(2)
      b.connect()
      await tick(2)
      assertTogether([a, b], '1')
      assert.ok(a.getTime() > 100)
      assert.deepEqual([a.loads, server.state.playback.nextMusic.id], [[], '2'])
      b.next('user')
      await tick(2)
      assertTogether([a, b], '2')
    })

    it('房间里还没有放过歌，断线再连上的人不会显示成放不出来', async() => {
      const server = createServer()
      await server.addDevice('a')
      const b = await server.addDevice('b')
      b.disconnect()
      await tick(1)
      b.connect()
      await tick(1)
      assert.deepEqual(server.state.members.map(member => room.isListening(server.state, member)), [true, true])
    })

    it('放不出来的设备断线再连上，不影响其他人', async() => {
      for (const option of [{ duration: 30 }, { list: [] }]) {
        for (const time of [3, 20]) {
          const { server, a, b } = await createParty({ b: { list: ['x', 'y'].map(id => track(id, 'own')), ...option } })
          if (!option.duration) {
            b.failing.add('2')
            a.next('user')
          }
          await tick(40)
          const { songVersion } = server.state.playback
          b.disconnect()
          await tick(time)
          assert.equal(b.isPlaying, time > 8, '马上就连上的话不用自己放别的')
          b.connect()
          await tick(3)
          assert.deepEqual([a.isPlaying, b.isPlaying, server.state.playback.songVersion], [true, false, songVersion])
        }
      }
    })

    it('断线时停下的，重新连上后也不出声，其他人照常听', async() => {
      for (const act of ['pressPause', 'interrupt']) {
        for (const controlMode of ['all', 'host']) {
          const { server, a, b } = await createParty({ options: { controlMode } })
          b.disconnect()
          await tick(1)
          b[act]()
          await tick(1)
          b.connect()
          await tick(3)
          assert.deepEqual([a.isPlaying, b.isPlaying, server.state.members[1].isAway, b.notices], [true, false, true, ['away']])
          b.pressPlay()
          await tick(2)
          assertTogether([a, b], '1')
          assert.equal(server.state.playback.songVersion, 1)
        }
      }
    })

    it('断线时被打断又恢复，重新连上后跟上房间，不把别人带回去', async() => {
      const { server, a, b } = await createParty()
      b.disconnect()
      b.interrupt()
      await tick(10)
      b.pressPlay()
      await tick(2)
      b.connect()
      await tick(3)
      assertTogether([a, b], '1')
      assert.deepEqual([a.seeks, server.state.playback.songVersion], [[], 1])
    })

    it('只有自己一个人时，断线期间停下或跳过的都带给房间', async() => {
      const { server, a, b } = await createParty()
      b.disconnect()
      a.disconnect()
      a.pressPause()
      await tick(5)
      a.connect()
      await tick(1)
      const { playing, currentMusic } = server.state.playback
      assert.deepEqual([playing, currentMusic.id, server.state.members[0].isAway ?? false, a.notices], [false, '1', false, []])
      a.pressPlay()
      await tick(1)
      a.disconnect()
      a.next('ended')
      await tick(2)
      a.connect()
      await tick(1)
      assert.deepEqual([server.state.playback.currentMusic.id, a.isPlaying], ['2', true])
    })

    it('列表的主人断线时正好放到下一首，重新连上后其他人跟上', async() => {
      const { server, a, b } = await createParty({ options: { controlMode: 'host' } })
      await tick(DURATION - a.getTime() - 1)
      a.disconnect()
      await tick(5)
      assert.deepEqual([a.music.id, b.isPlaying], ['2', false])
      a.connect()
      await tick(2)
      assertTogether([a, b], '2')
      assert.equal(server.state.playback.leaderClientId, 'a')
    })

    it('房间停着的时候断线，不会自己响起来', async() => {
      const { server, a, b } = await createParty({ b: { duration: 30 } })
      await tick(40)
      a.pressPause()
      await tick(5)
      b.disconnect()
      await tick(20)
      assert.equal(b.isPlaying, false)
      b.connect()
      await tick(5)
      assert.deepEqual([a.isPlaying, b.isPlaying, server.state.playback.songVersion], [false, false, 1])
      // 用户按的就算数
      b.disconnect()
      b.select(track('x', 'own'))
      await tick(2)
      b.connect()
      await tick(2)
      assertTogether([a, b], 'x')
    })

    it('房间停着的时候断线，这期间拔掉耳机或者自己听过一会儿，重新连上后还是跟着房间', async() => {
      for (const act of [
        b => { b.interrupt() },
        async b => {
          b.pressPlay()
          await tick(5)
          b.pressPause()
        },
      ]) {
        const { server, a, b } = await createParty()
        a.pressPause()
        await tick(1)
        b.disconnect()
        await act(b)
        await tick(1)
        b.connect()
        await tick(1)
        assert.deepEqual([b.notices, server.state.members[1].isAway], [[], false])
        a.pressPlay()
        await tick(2)
        assertTogether([a, b], '1')
      }
    })

    it('操作还没有得到答复就断线，重新连上后接着算', async() => {
      for (const [act, check] of [
        [b => { b.select(track('x', 'own')) }, (a, b) => { assertTogether([a, b], 'x') }],
        [b => { b.drag(100) }, (a, b) => {
          assertTogether([a, b], '1')
          assert.ok(a.getTime() > 100)
        }],
        [b => { b.pressPause() }, (a, b) => { assert.deepEqual([a.isPlaying, b.isPlaying], [true, false]) }],
        [b => {
          b.select(track('x', 'own'))
          b.pressPause()
        }, (a, b) => { assert.deepEqual([a.music.id, a.isPlaying, b.isPlaying], ['1', true, false]) }],
      ]) {
        for (const time of [0.1, 0.5]) {
          const { a, b } = await createParty({ b: { latency: 0.5 } })
          act(b)
          await tick(time)
          b.disconnect()
          await tick(2)
          b.connect()
          await tick(3)
          check(a, b)
        }
      }
    })

    it('断线时点的歌放不出来，不带给房间', async() => {
      const { a, b } = await createParty()
      b.disconnect()
      b.failing.add('y')
      b.select(track('y', 'own'))
      await tick(2)
      b.connect()
      await tick(2)
      assertTogether([a, b], '1')
    })

    it('断线时停下过，又点了歌，还没有出声就重新连上，大家照样跟上', async() => {
      const { a, b } = await createParty({ b: { loadTime: 3 } })
      await tick(3)
      b.disconnect()
      b.pressPause()
      await tick(1)
      b.select(track('x', 'own'))
      await tick(1)
      b.connect()
      await tick(5)
      assertTogether([a, b], 'x')
      assert.deepEqual(b.notices, [])
    })

    it('断线期间本机的列表放完了，重连后从房间的进度接着放', async() => {
      const { a, b } = await createParty()
      a.disconnect()
      a.clear()
      a.connect()
      await tick(2)
      assertTogether([a, b], '1')
    })

    it('断线期间房间换过歌，重连后跟房间', async() => {
      const { a, b } = await createParty()
      b.disconnect()
      b.next('user')
      a.select(track('3'))
      await tick(3)
      b.connect()
      await tick(2)
      assertTogether([a, b], '3')
    })

    it('队列放到一半断线，本机按队列往后放', async() => {
      const { server, a } = await createParty()
      server.setQueue(['q1', 'q2', 'q3'])
      a.next('user')
      await tick(2)
      a.disconnect()
      for (const id of ['q2', 'q3']) {
        a.next('ended')
        await tick(1)
        assert.equal(a.music.id, id)
      }
      a.next('ended')
      await tick(1)
      assert.equal(a.party.getNext(), undefined)
    })

    it('正等着别人换歌时断线，自己接着放', async() => {
      const { a, b } = await createParty({ b: { duration: 30 } })
      await tick(40)
      assert.equal(b.isPlaying, false)
      b.disconnect()
      await tick(10)
      assert.deepEqual([b.music.id, b.isPlaying, a.music.id], ['2', true, '1'])
    })

    it('重启后还在房间里，等用户决定要不要接着听', async() => {
      const { server, a } = await createParty()
      const c = await server.addDevice('c', { isRestarted: true, list: [track('x', 'own')] })
      assert.deepEqual([c.notices, c.loads, server.state.members[2].isAway], [['still_in_room'], [], true])
      c.select(track('x', 'own'))
      await tick(2)
      assert.deepEqual([c.sends, a.music.id], [[], '1'])
      c.party.resume()
      await tick(2)
      assertTogether([a, c], '1')
    })

    it('重启后房间已经放到自己列表的下一首，接着听时从那里往后放，不会再放一遍', async() => {
      const { server, a, b } = await createParty()
      a.disconnect()
      await tick(DURATION + 2)
      const c = await server.addDevice('c', { isRestarted: true, list: a.list })
      c.at = 0
      server.state.playback.leaderClientId = 'c'
      server.commit()
      c.party.resume()
      await tick(2)
      assertTogether([b, c], '2')
      assert.deepEqual([c.loads.length, server.state.playback.nextMusic.id], [1, '3'])
    })

    it('没能发出去的操作会提示，并回到房间的状态', async() => {
      const { server, a, b } = await createParty()
      const { apply } = server
      server.apply = () => { throw new Error('Sync RPC timeout') }
      b.select(track('x', 'own'))
      await tick(1)
      server.apply = apply
      await tick(2)
      assertTogether([a, b], '1')
      assert.deepEqual(b.notices, ['sync_failed'])
    })

    it('房间没有了会说明原因', async() => {
      for (const [reason, notice] of [['member_removed', 'removed'], ['room_dismissed', 'dismissed'], [undefined, 'closed']]) {
        const { b } = await createParty()
        b.party.update({ room: null, selfClientId: 'b', isConnected: true, reason })
        assert.deepEqual(b.notices, [notice])
        assert.equal(b.party.handleNext('user'), false)
      }
    })
  })
})

describe('收到的房间状态', () => {
  beforeEach(() => { mock.timers.enable({ apis: ['Date'], now: START }) })
  afterEach(() => { mock.timers.reset() })

  const snapshot = (revision, { roomId = 'room', serverTime = START, progressAt = serverTime } = {}) => ({
    roomId, revision, serverTime, playback: { progressAt, currentMusic: null },
  })

  it('不理会迟到的旧状态，离开的房间要重新进入才算', () => {
    const receiver = room.createRoomReceiver()
    receiver.enter(snapshot(3))
    assert.equal(receiver.receive(snapshot(2)).revision, 3)
    assert.equal(receiver.leave('other').revision, 3)
    assert.equal(receiver.leave('room'), null)
    assert.equal(receiver.receive(snapshot(4)), null)
    assert.equal(receiver.enter(snapshot(5)).revision, 5)
    assert.equal(receiver.receive(snapshot(1, { roomId: 'other' })).roomId, 'other')
  })

  const HOUR = 3600_000
  /** 返回的方法：过 seconds 秒后，收到 delay 毫秒之前发出的状态，返回算出来的时间差了多少。gap 是本机比服务端快多少 */
  const createClock = () => {
    const receiver = room.createRoomReceiver()
    let revision = 0
    return (seconds, delay, gap = HOUR) => {
      mock.timers.tick(seconds * 1000)
      const sentAt = Date.now() - delay
      return receiver.receive(snapshot(++revision, { serverTime: sentAt - gap })).playback.progressAt - sentAt
    }
  }

  it('把服务端的时间换成本机的时间，不受网络延迟影响', () => {
    const receive = createClock()
    // 最后一次是网络卡住了一会儿
    assert.deepEqual([receive(0, 300), receive(20, 20), receive(20, 400), receive(10, 15_000)], [300, 20, 20, 20])
  })

  it('本机或者服务端的时间被改过，一分钟内恢复', () => {
    for (const change of [4_000, -4_000, HOUR, -HOUR]) {
      for (const isLocal of [true, false]) {
        const receive = createClock()
        receive(0, 20)
        if (isLocal) mock.timers.setTime(Date.now() + change)
        const gap = HOUR + (isLocal ? change : -change)
        for (let i = 0; i < 2; i++) receive(20, 50, gap)
        assert.equal(receive(20, 50, gap), 50)
      }
    }
  })

  it('旧版服务端不支持现在的同步方式', () => {
    assert.throws(() => room.createRoomReceiver().enter(snapshot(undefined)), /outdated/)
  })

  it('歌曲时长取报告的时长和歌曲信息里较长的', () => {
    const duration = (duration, interval) => room.getRoomDuration({ playback: { duration, currentMusic: { interval } } })
    assert.deepEqual([duration(30_000, '04:00'), duration(250_000, '04:00'), duration(null, '--/--'), duration(null, '1:00:01')], [240, 250, 0, 3601])
  })

  it('放完后先由列表的主人换歌，再是房主，没在放的人排在后面', () => {
    const leader = (members, controlMode = 'all') => room.getLeaderId(
      { ownerClientId: 'host', settings: { controlMode }, playback: { leaderClientId: 'owner', songVersion: 2 } },
      members.map(([clientId, rest]) => ({ clientId, isOnline: true, ...rest })),
    )
    assert.equal(leader([['x'], ['host'], ['owner']]), 'owner')
    assert.equal(leader([['x'], ['host'], ['owner', { isOnline: false }]]), 'host')
    assert.equal(leader([['x'], ['host', { failedSongVersion: 2 }], ['owner', { isAway: true }]]), 'x')
    assert.equal(leader([['host', { failedSongVersion: 1 }], ['owner', { isAway: true }]]), 'host')
    assert.equal(leader([['host', { isAway: true }], ['owner', { isAway: true }]]), 'owner')
    // 停下的人不会换歌，放不出来的人会
    assert.equal(leader([['x', { failedSongVersion: 2 }], ['owner', { isAway: true }]]), 'x')
    assert.equal(leader([['x'], ['owner']], 'host'), undefined)
  })
})

describe('一起听和服务端的连接', () => {
  const createRoom = (revision = 1, rest) => ({ roomId: 'room', revision, serverTime: START, playback: { progressAt: START }, ...rest })

  const open = () => {
    const states = []
    const calls = []
    const connection = createPartyConnection({
      onState(state) { states.push(state) },
      onError() {},
      repeat(callback, ms) {
        const timer = setInterval(callback, ms)
        return () => { clearInterval(timer) }
      },
    })
    return {
      connection,
      calls,
      last: () => {
        const { room, isConnected, reason } = states.at(-1)
        return [room?.revision ?? null, isConnected, reason]
      },
      /** 连上同步服务，返回断开的方法 */
      connect: (room, results = {}, onRoomState = () => {}) => {
        const closeHandlers = []
        connection.handleRoomState(room)
        onRoomState()
        connection.handleReady({
          data: { keyInfo: { clientId: 'self' } },
          onClose(callback) { closeHandlers.push(callback) },
          remoteQueueParty: new Proxy({}, {
            get: (_, name) => async input => {
              calls.push(input === undefined ? name : [name, input])
              return results[name]?.() ?? null
            },
          }),
        })
        return () => { for (const callback of closeHandlers) callback() }
      },
    }
  }

  beforeEach(() => { mock.timers.enable({ apis: ['setInterval', 'Date'], now: START }) })
  afterEach(() => { mock.timers.reset() })

  it('断线时留着房间，旧连接晚到的关闭不影响新连接', () => {
    const { connect, last } = open()
    const close = connect(createRoom())
    assert.deepEqual(last(), [1, true, undefined])
    close()
    assert.deepEqual(last(), [1, false, undefined])
    connect(createRoom(3))
    close()
    assert.deepEqual(last(), [3, true, undefined])
  })

  it('断线时也能离开，重新连接后再告诉服务端', async() => {
    const { connection, connect, calls, last } = open()
    connect(createRoom())()
    await connection.leave()
    assert.deepEqual([last(), calls], [[null, false, 'room_left'], []])
    await assert.rejects(connection.leave(), /not connected/)
    connect(createRoom(2))
    await settle()
    assert.deepEqual([last(), calls], [[null, true, 'room_left'], ['party_room_leave']])
  })

  it('刚要连上时离开，也会告诉服务端', async() => {
    const { connection, connect, calls, last } = open()
    connect(createRoom())()
    connect(createRoom(2), {}, () => { connection.leave() })
    await settle()
    assert.deepEqual([last(), calls], [[null, true, 'room_left'], ['party_room_leave']])
  })

  it('离开后不理会迟到的状态，被移出时说明原因', async() => {
    const { connection, connect, last } = open()
    connect(createRoom())
    await connection.leave()
    connection.handleAction({ reason: 'playback_updated', room: createRoom(5) })
    assert.equal(last()[0], null)
    connection.handleAction({ reason: 'room_joined', room: createRoom(2, { roomId: 'next' }) })
    connection.handleAction({ reason: 'room_dismissed', room: null, roomId: 'room' })
    assert.equal(last()[0], 2, '说的是之前的房间')
    connection.handleAction({ reason: 'member_removed', room: null, roomId: 'next' })
    assert.deepEqual(last(), [null, true, 'member_removed'])
  })

  it('退出后马上又加入同一个房间，迟到的退出通知不会把本机移出去', async() => {
    const { connection, connect, last } = open()
    connect(createRoom(), { party_room_join: () => createRoom(3) })
    await connection.leave()
    await connection.join({})
    connection.handleAction({ reason: 'room_left', room: null, roomId: 'room' })
    connection.handleAction({ reason: 'playback_updated', room: createRoom(4) })
    assert.deepEqual(last(), [4, true, 'playback_updated'])
  })

  it('旧版服务端：不会停在用不了的房间里', async() => {
    const { connection, connect, calls, last } = open()
    const legacy = createRoom(undefined, { revision: undefined })
    connect(legacy, { party_room_create: () => legacy })
    assert.equal(last()[0], null)
    await assert.rejects(connection.create({}), /outdated/)
    assert.deepEqual([last()[0], calls.at(-1)], [null, 'party_room_leave'])
  })

  it('每 20 秒报一次平安，断线后停下', () => {
    const { connect, calls } = open()
    const close = connect(createRoom())
    mock.timers.tick(40_000)
    assert.deepEqual(calls, ['party_ping', 'party_ping'])
    close()
    mock.timers.tick(40_000)
    assert.equal(calls.length, 2)
  })
})
