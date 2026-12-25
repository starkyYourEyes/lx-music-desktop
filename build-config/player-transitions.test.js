const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const ts = require('typescript')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const load = (name, context) => {
  const file = path.join(__dirname, '../src/renderer/plugins/player/', name + '.ts')
  const source = fs.readFileSync(file, 'utf8').replaceAll('import.meta.url', "'file:///unused-worklet.js'")
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  })
  const exports = {}
  vm.runInNewContext(outputText, { ...context, exports })
  return exports
}

const createPlayer = (fade = 300, skip = false) => {
  const timers = new Map()
  let now = 0
  const setTimer = (fn, delay, repeat = false) => {
    const timer = { fn, at: now + delay, delay: repeat ? delay : 0 }
    timers.set(timer, timer)
    return timer
  }
  const advance = ms => {
    const end = now + ms
    while (timers.size) {
      const timer = [...timers.values()].sort((a, b) => a.at - b.at)[0]
      if (timer.at > end) break
      now = timer.at
      if (timer.delay) timer.at += timer.delay
      else timers.delete(timer)
      timer.fn()
    }
    now = end
  }

  const audios = []
  const sources = []
  const splitters = new Set()
  const levels = [0, 0]
  const devices = new Map()
  class Audio extends EventTarget {
    src = ''
    paused = true
    currentTime = 0
    duration = 100
    readyState = 4
    playbackRate = 1
    volume = 0.8
    constructor() { super(); audios.push(this) }
    emit(name) { this.dispatchEvent(new Event(name)) }
    pause() { this.paused = true; this.emit('pause') }
    async play() { this.paused = false; this.emit('playing') }
    removeAttribute() { this.src = '' }
    load() { this.emit('emptied') }
    async setSinkId(id) { this.output = id }
  }
  class AudioContext {
    destination = { channelCount: 2 }
    state = 'running'
    createMediaElementSource(audio) {
      sources.push(audio)
      return {
        context: this,
        connect(node) { if (node.channels) splitters.add(node) },
        disconnect(node) { if (node) splitters.delete(node) },
      }
    }

    createChannelSplitter() {
      return {
        channels: [],
        connect(meter, channel) { meter.channel = channel },
        disconnect() {},
      }
    }

    createGain() { return { connect() {} } }
    createAnalyser() { return { getFloatTimeDomainData(data) { data.fill(levels[this.channel]) } } }
  }
  const context = {
    window: { Audio, AudioContext, app_event: { on: (name, fn) => devices.set(name, fn) }, location: { href: 'https://test/' } },
    performance: { now: () => now },
    URL,
    Event,
    console,
    setTimeout: setTimer,
    clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => setTimer(fn, delay, true),
    clearInterval: id => timers.delete(id),
  }
  const player = load('index', context)
  const { createTransitions } = load('transitions', context)
  player.createAudio()
  const configure = (duration, skip) => player.configureTransitions(createTransitions, duration, skip)
  configure(fade, skip)
  const start = (url = 'https://test/song', preloadedAudio) => {
    player.setResource(url, { resource: { kind: 'direct', songIdentity: url, url }, preloadedAudio })
  }
  const audio = audios[0]
  const tick = position => {
    audio.currentTime = position
    audio.emit('timeupdate')
  }
  return { player, audio, Audio, timers, advance, start, configure, levels, splitters, sources, devices, tick }
}

test('fades settle on the latest user volume and reversing a pause leaves the track playing', () => {
  const { player, audio, timers, start, advance, sources } = createPlayer()
  start()
  assert.equal(audio.volume, 0)
  advance(150)
  assert.ok(audio.volume > 0 && audio.volume < 0.8)
  player.setVolume(0.6)
  advance(150)
  assert.equal(audio.volume, 0.6)
  player.setPause()
  advance(150)
  assert.equal(audio.paused, false)
  assert.ok(audio.volume > 0 && audio.volume < 0.6)
  player.setPlay()
  advance(300)
  assert.equal(audio.paused, false)
  assert.equal(audio.volume, 0.6)
  player.setPause()
  advance(300)
  assert.equal(audio.paused, true)
  assert.equal(timers.size, 0)
  assert.equal(sources.length, 0)
})

test('interactive seeks coalesce and cancelling a pending seek prevents it landing on the next track', () => {
  const { player, audio, start, advance, timers } = createPlayer()
  start()
  advance(300)
  player.setCurrentTime(5, true)
  player.setCurrentTime(9, true)
  assert.equal(audio.currentTime, 0)
  assert.equal(player.getCurrentTime(), 9)
  advance(100)
  assert.equal(audio.currentTime, 9)
  assert.equal(audio.volume, 0.8)
  player.setCurrentTime(12, true)
  player.setStop()
  start('https://test/new')
  advance(350)
  assert.equal(audio.currentTime, 9)
  assert.equal(audio.volume, 0.8)
  assert.equal(timers.size, 0)
})

test('a change invalidates resource events and adoption respects the device and pause while awaiting output', async() => {
  const { player, audio, Audio, start, advance, timers } = createPlayer()
  await player.setMediaDeviceId('dac')
  start()
  advance(300)
  const original = player.getResourceContext()
  const fading = player.playerResourceController.fadeOut()
  assert.equal(player.getResourceContext(), null)
  assert.equal(player.playerResourceController.isCurrentResourceEvent(original, original.url), false)
  advance(150)
  assert.ok(audio.volume > 0 && audio.volume < 0.8)
  advance(150)
  await fading.promise
  player.setStop()
  const buffered = new Audio()
  buffered.src = 'https://test/new'
  start(buffered.src, buffered)
  player.setPause()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(buffered.output, 'dac')
  assert.equal(buffered.paused, true)
  assert.equal(audio.src, '')
  player.setPlay()
  advance(300)
  assert.equal(buffered.volume, 0.8)
  assert.equal(buffered.paused, false)
  assert.equal(timers.size, 0)
})

test('tail detection allocates nothing before the last 15% or eight seconds and ignores one-channel sound', () => {
  const { player, audio, timers, start, advance, tick, sources, levels, splitters } = createPlayer(0, true)
  let ended = 0
  player.onEnded(() => { ended++ })
  start()
  tick(91)
  audio.duration = 20
  tick(16.9)
  assert.equal(sources.length, 0)
  assert.equal(timers.size, 0)
  levels[1] = 0.1
  tick(17)
  assert.equal(splitters.size, 1)
  tick(17.6)
  advance(600)
  assert.equal(ended, 0)
  levels[1] = 0
  tick(18)
  advance(50)
  tick(18.45)
  advance(450)
  assert.equal(ended, 0)
  tick(18.55)
  advance(100)
  assert.equal(ended, 1)
  assert.equal(audio.paused, true)
  audio.emit('ended')
  assert.equal(ended, 1)
  assert.equal(timers.size, 0)
  assert.equal(splitters.size, 0)
})

test('seeking, buffering, muting, disabling and device changes reset quiet time and release the meter', () => {
  const { player, audio, start, advance, tick, splitters, devices, configure, timers } = createPlayer(0, true)
  let ended = 0
  player.onEnded(() => { ended++ })
  start()
  tick(93)
  advance(50)
  assert.equal(splitters.size, 1)
  audio.emit('waiting')
  assert.equal(splitters.size, 0)
  tick(94)
  audio.emit('playing')
  advance(50)
  player.setMute(true)
  tick(95)
  assert.equal(splitters.size, 0)
  player.setMute(false)
  tick(96)
  advance(50)
  player.setCurrentTime(97)
  assert.equal(splitters.size, 0)
  tick(97.1)
  assert.equal(splitters.size, 1)
  devices.get('playerDeviceChanged')()
  assert.equal(splitters.size, 0)
  tick(98)
  advance(100)
  configure(0, false)
  assert.equal(splitters.size, 0)
  tick(99)
  assert.equal(ended, 0)
  assert.equal(timers.size, 0)
})

test('natural fade follows playback rate, resets on seek and leaves looping playback alone', () => {
  const { player, audio, start, advance, tick, timers } = createPlayer(300, true)
  player.setPlaybackRate(2)
  player.setLoopPlay(true)
  start()
  advance(300)
  tick(99.4)
  advance(200)
  assert.equal(audio.volume, 0.8)
  assert.equal(timers.size, 0)
  player.setLoopPlay(false)
  tick(99.5)
  advance(125)
  assert.ok(audio.volume > 0 && audio.volume < 0.8)
  player.setCurrentTime(5)
  advance(300)
  assert.equal(audio.volume, 0.8)
  assert.equal(timers.size, 0)
})

test('reversing a pause while buffering never stops playback after data returns', () => {
  const { player, audio, start, advance } = createPlayer()
  start()
  advance(300)
  player.setPause()
  advance(100)
  audio.emit('waiting')
  player.setPlay()
  advance(400)
  audio.emit('playing')
  advance(300)
  assert.equal(audio.paused, false)
  assert.equal(audio.volume, 0.8)
})

test('the output context needed by tail detection is only removable after disabling the feature', () => {
  const { player, start, tick, configure, splitters } = createPlayer(0, true)
  player.setAudioFeaturePolicy({ soundEffects: 'off', audioVisualization: 'off' })
  start()
  tick(93)
  assert.equal(player.getAudioFeatureState().restartRequired, false)
  configure(0, false)
  assert.equal(splitters.size, 0)
  assert.equal(player.getAudioFeatureState().restartRequired, true)
})

test('disabling fades during pause finishes the action and restores volume for subsequent plays', () => {
  const { player, start, audio, advance, configure, timers } = createPlayer()
  start()
  advance(300)
  player.setPause()
  advance(90)
  configure(0, false)
  assert.equal(audio.paused, true)
  assert.equal(audio.volume, 0.8)
  player.setPlay()
  advance(500)
  assert.equal(audio.paused, false)
  assert.equal(audio.volume, 0.8)
  assert.equal(timers.size, 0)
})

test('late events on outgoing audio never restart the incoming UI during a track change', () => {
  const { player, audio, start, advance } = createPlayer()
  let plays = 0
  let ended = 0
  player.onPlaying(() => { plays++ })
  player.onEnded(() => { ended++ })
  start()
  advance(300)
  player.playerResourceController.fadeOut()
  audio.emit('playing')
  audio.emit('ended')
  advance(300)
  assert.equal(plays, 1)
  assert.equal(ended, 0)
})

// Runs the real progress composable on top of the real player module.
const createProgress = (t, player) => {
  const events = new EventEmitter()
  const playProgress = { nowPlayTime: 0, maxPlayTime: 200 }
  const previousWindow = global.window
  t.after(() => { global.window = previousWindow })
  t.mock.method(console, 'log', () => {})
  global.window = { app_event: Object.assign(events, { playbackSeek() {} }) }
  loadTsModule(path.join(__dirname, '../src/renderer/core/useApp/usePlayer/usePlayProgress.ts'), {
    '@common/utils/vueTools': { onBeforeUnmount() {}, watch() {} },
    '@common/utils/common': { formatPlayTime2: String, getRandom: () => 3 },
    '@renderer/plugins/player': { ...player, onVisibilityChange: () => () => {} },
    '@renderer/store/player/playProgress': {
      playProgress,
      setNowPlayTime: time => { playProgress.nowPlayTime = time },
      setMaxplayTime: time => { playProgress.maxPlayTime = time },
    },
    '@renderer/store/player/state': { musicInfo: { id: 'song' }, playMusicInfo: {} },
    '@renderer/store/setting': { appSetting: {} },
    '@renderer/core/player': { playNext() {} },
    '@renderer/store/list/action': { updateListMusics() {} },
  }).default()
  return {
    seek: (time, origin) => events.emit('setProgress', time, origin),
    selectSong() {
      playProgress.nowPlayTime = 0
      events.emit('musicToggled')
    },
  }
}

test('a position set before any media is loaded does not carry over to the next song', t => {
  const { player, audio } = createPlayer(0)
  const { seek, selectSong } = createProgress(t, player)
  // An element without media keeps the position and applies it to whatever loads next.
  audio.duration = NaN
  for (const origin of ['restore', 'bar']) {
    seek(25, origin)
    assert.equal(audio.currentTime, 25)
    selectSong()
    assert.equal(audio.currentTime, 0)
  }
})

test('selecting the next song does not move the track that is still audible', t => {
  const { player, audio, start } = createPlayer(0)
  const { selectSong } = createProgress(t, player)
  start()
  audio.currentTime = 40
  selectSong()
  assert.equal(audio.currentTime, 40)
})

test('a new source cannot inherit silence, a pending pause or a tail meter from a retired element', async() => {
  const { player, start, audio, Audio, advance, tick, splitters, timers } = createPlayer(200, true)
  start()
  advance(200)
  tick(94)
  assert.equal(splitters.size, 1)
  player.setPause()
  advance(50)
  const buffered = new Audio()
  buffered.src = 'https://test/buffered'
  start(buffered.src, buffered)
  await new Promise(resolve => setImmediate(resolve))
  advance(250)
  audio.emit('playing')
  tick(97)
  assert.equal(buffered.paused, false)
  assert.equal(buffered.volume, 0.8)
  assert.equal(splitters.size, 0)
  assert.equal(timers.size, 0)
})

const startMix = async(fade = 0, skip = false) => {
  const h = createPlayer(fade, skip)
  h.start()
  h.advance(1000)
  h.tick(97)
  const next = new h.Audio()
  next.src = 'https://test/next'
  next.muted = true
  h.player.setResource(next.src, {
    resource: { kind: 'validated', songIdentity: 'next', url: next.src },
    preloadedAudio: next,
    crossfadeMs: 3000,
  })
  await Promise.resolve()
  await Promise.resolve()
  return { ...h, next }
}

test('crossfade reuses the ready element, fades both sides at equal power, then releases the old buffer', async() => {
  const { player, audio, next, advance, timers, sources } = await startMix(300)
  assert.equal(audio.paused, false)
  assert.equal(next.paused, false)
  assert.equal(next.muted, audio.muted)
  assert.equal(next.volume, 0)
  advance(1500)
  assert.ok(Math.abs(audio.volume - Math.SQRT1_2 * 0.8) < 0.01)
  assert.ok(Math.abs(next.volume - Math.SQRT1_2 * 0.8) < 0.01)
  player.setVolume(0.4)
  assert.ok(Math.abs(next.volume ** 2 + audio.volume ** 2 - 0.16) < 0.001)
  player.setMute(true)
  assert.ok(next.muted && audio.muted)
  advance(1500)
  assert.equal(next.volume, 0.4)
  assert.equal(audio.src, '')
  assert.equal(audio.paused, true)
  assert.equal(timers.size, 0)
  assert.equal(sources.length, 0)
  assert.equal(player.isCrossfading(), false)
})

test('interrupting overlap never leaves audible stale audio or a timer', async() => {
  for (const action of ['pause', 'seek', 'stop', 'replace', 'disable', 'error', 'ended']) {
    const { player, audio, next, advance, timers, start } = await startMix()
    advance(200)
    assert.equal(player.isCrossfading(), true)
    if (action == 'pause') player.setPause()
    if (action == 'seek') player.setCurrentTime(10, true)
    if (action == 'stop') player.setStop()
    if (action == 'replace') start('https://test/third')
    if (action == 'disable') player.cancelCrossfade()
    if (action == 'error') next.emit('error')
    if (action == 'ended') audio.emit('ended')
    assert.equal(player.isCrossfading(), false, action)
    assert.equal(audio.src, '', action)
    assert.equal(next.volume, 0.8, action)
    assert.equal(timers.size, 0, action)
  }
})

test('crossfade window follows playback speed and ignores seeks, loops, pauses and unknown lengths', () => {
  const { player, audio, start, tick } = createPlayer(0)
  start()
  tick(94)
  assert.equal(player.getCrossfadeMs(3), 0)
  audio.playbackRate = 2
  assert.equal(player.getCrossfadeMs(3), 3000)
  for (const key of ['loop', 'seeking', 'paused', 'ended']) {
    audio[key] = true
    assert.equal(player.getCrossfadeMs(3), 0)
    audio[key] = false
  }
  audio.duration = Infinity
  assert.equal(player.getCrossfadeMs(3), 0)
})

test('crossfade clears the old resource on play rejection, but ignores stale rejections', async() => {
  for (const replace of [false, true]) {
    const { player, start, audio, Audio, timers, tick } = createPlayer(0)
    start()
    tick(98)
    const next = new Audio()
    next.src = 'https://test/next'
    let reject
    next.play = () => new Promise((_resolve, _reject) => { reject = _reject })
    const errors = []
    player.playerResourceController.onError(event => errors.push(event.resource.songIdentity))
    player.setResource(next.src, {
      resource: { kind: 'validated', songIdentity: 'next', url: next.src },
      preloadedAudio: next,
      crossfadeMs: 2000,
    })
    await Promise.resolve()
    await Promise.resolve()
    assert.ok(player.isCrossfading())
    if (replace) {
      next.play = Audio.prototype.play
      start('https://test/other')
    }
    reject(new Error('decoder unavailable'))
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(audio.src, '')
    assert.equal(timers.size, 0)
    assert.deepEqual(errors, replace ? [] : ['next'])
  }
})

test('crossfade releases the tail analyser and keeps the existing audio context', async() => {
  const { player, audio, next, timers, advance, splitters, sources } = await startMix(300, true)
  assert.deepEqual(sources, [audio, next])
  assert.equal(splitters.size, 0)
  advance(3100)
  assert.equal(audio.src, '')
  assert.equal(player.isCrossfading(), false)
  assert.equal(timers.size, 0)
  assert.equal(sources.length, 2)
})

test('a stalled incoming decoder cannot retain the old audio beyond the handoff deadline', async() => {
  const { player, audio, start, tick, Audio, timers, advance } = createPlayer(0)
  start()
  tick(98)
  const next = new Audio()
  next.play = () => new Promise(() => {})
  next.src = 'https://test/next'
  player.setResource(next.src, {
    resource: { kind: 'validated', songIdentity: 'next', url: next.src },
    preloadedAudio: next,
    crossfadeMs: 2000,
  })
  await Promise.resolve()
  assert.ok(player.isCrossfading())
  advance(2300)
  assert.equal(player.isCrossfading(), false)
  assert.equal(audio.src, '')
  assert.equal(next.volume, 0.8)
  assert.equal(timers.size, 0)
})
