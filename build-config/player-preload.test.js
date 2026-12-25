const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const ts = require('typescript')
const { test } = require('node:test')
const { EventEmitter } = require('node:events')
const load = require('../scripts/test-utils/load-ts-module')
const { createFakeClock, createPreloadSchedulingHarness } = require('./test-utils/playback-fallback-harness')
const createPartyStore = require('./test-utils/party-store')

const root = path.resolve(__dirname, '..')
const coordinatorModule = load(path.join(root, 'src/renderer/core/music/playback/coordinator.ts'))
const stateModule = () => load(path.join(root, 'src/renderer/core/player/preloadState.ts'), {
  '@renderer/core/music/playback/coordinator': coordinatorModule,
})
const song = id => ({ id, source: 'wy', name: id, singer: 'Singer', meta: {} })
const flush = async() => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)) }

class Audio {
  src = ''
  muted = true
  listeners = new Map()
  addEventListener(name, handler) { this.listeners.set(name, handler) }
  removeEventListener(name, handler) { if (this.listeners.get(name) == handler) this.listeners.delete(name) }
  emit(name) { return this.listeners.get(name)?.() }
  pause() {}
  load() {}
  removeAttribute(name) { if (name == 'src') this.src = '' }
}

const directCoordinator = () => {
  const audios = []
  const clock = createFakeClock(0)
  const coordinator = coordinatorModule.createPlaybackResolutionCoordinator({
    clock,
    createRequest: async({ musicInfo }) => ({
      kind: 'direct', resource: { kind: 'direct', songIdentity: `wy:${musicInfo.id}`, url: `https://test/${musicInfo.id}` },
    }),
    createPreloadAudio() { const audio = new Audio(); audios.push(audio); return audio },
    detachForegroundResource() {},
  })
  coordinator.setForegroundHandlers({ resource() {}, failure() {} })
  return { coordinator, audios, clock }
}

test('completed preload retains its media element and transfers ownership exactly once', async() => {
  const { coordinator, audios } = directCoordinator()
  await coordinator.startPreload(song('next'))
  audios[0].emit('canplay')
  assert.equal(audios[0].src, 'https://test/next')
  const resource = await coordinator.startForeground({ musicInfo: song('next'), reason: 'initial' })
  assert.equal(resource.kind, 'validated')
  assert.equal(coordinator.takePreloadedAudio(resource), audios[0])
  assert.equal(coordinator.takePreloadedAudio(resource), null)
  coordinator.dispose()
  assert.equal(audios[0].src, 'https://test/next', 'the coordinator must not unload audio now owned by the player')
})

test('replacing or cancelling a completed preload releases its buffer', async() => {
  const { coordinator, audios } = directCoordinator()
  await coordinator.startPreload(song('old'))
  audios[0].emit('canplay')
  await coordinator.startPreload(song('new'))
  assert.equal(audios[0].src, '')
  audios[1].emit('canplay')
  coordinator.cancelPreload('preloadReplaced')
  assert.equal(audios[1].src, '')
})

test('a direct media error or timeout reports the failed identity only once', async() => {
  const { coordinator, audios, clock } = directCoordinator()
  const failed = []
  coordinator.onPreloadFailure(identity => failed.push(identity))
  await coordinator.startPreload(song('bad'))
  const oldError = audios[0].listeners.get('error')
  oldError()
  oldError()
  assert.deepEqual(failed, ['wy:bad'])
  await coordinator.startPreload(song('slow'))
  clock.advance(10_000)
  await flush()
  assert.deepEqual(failed, ['wy:bad', 'wy:slow'])
  assert.equal(audios[1].src, '')
})

test('buffer handoff waits for the output device, including a newer selection arriving during that wait', async() => {
  const source = fs.readFileSync(path.join(root, 'src/renderer/plugins/player/index.ts'), 'utf8')
  const { outputText } = ts.transpileModule(source.replaceAll('import.meta.url', "'file:///unused.js'"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  })
  const player = {}
  // eslint-disable-next-line no-new-func
  new Function('exports', outputText)(player)
  let ready
  const outputReady = new Promise(resolve => { ready = resolve })
  let plays = 0
  const buffered = new Audio()
  buffered.src = 'https://test/one'
  buffered.play = async() => { plays++ }
  buffered.readyState = 3
  const resource = player.createPlayerResourceController({
    audio: new Audio(), canonicalizeUrl: value => value, adoptAudio: async() => outputReady,
  })
  resource.setResource(buffered.src, {
    resource: { kind: 'validated', songIdentity: 'wy:one', url: buffered.src }, preloadedAudio: buffered,
  })
  assert.equal(buffered.autoplay, false)
  assert.equal(plays, 0)
  resource.setResource('https://test/two', { resource: { kind: 'direct', songIdentity: 'wy:two', url: 'https://test/two' } })
  assert.equal(buffered.autoplay, false)
  assert.equal(plays, 0)
  ready()
  await flush()
  assert.equal(buffered.autoplay, true)
  assert.equal(plays, 1)
  assert.equal(resource.getResourceContext().songIdentity, 'wy:two')
})

test('an unavailable output device during buffer handoff plays the valid media instead of reporting a media error', async() => {
  const source = fs.readFileSync(path.join(root, 'src/renderer/plugins/player/index.ts'), 'utf8')
  const { outputText } = ts.transpileModule(source.replaceAll('import.meta.url', "'file:///unused.js'"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  })
  const sinkRequests = []
  let deviceConnected = true
  class SinkAudio extends Audio {
    async setSinkId(id) {
      sinkRequests.push(id)
      if (!deviceConnected) throw new DOMException('Requested device not found', 'NotFoundError')
    }
  }
  const warnings = []
  const quietConsole = { ...console, warn: (...args) => { warnings.push(args) } }
  const player = {}
  // eslint-disable-next-line no-new-func
  new Function('exports', 'window', 'console', outputText)(player, {
    Audio: SinkAudio,
    location: { href: 'http://localhost/' },
  }, quietConsole)
  player.createAudio()
  player.setAudioFeaturePolicy({ soundEffects: 'off', audioVisualization: 'off' })
  await player.setMediaDeviceId('unplugged-dac')
  deviceConnected = false
  sinkRequests.length = 0
  const errors = []
  const canplays = []
  player.playerResourceController.onError(event => errors.push(event))
  player.playerResourceController.onCanplay(event => canplays.push(event))
  let plays = 0
  const buffered = new SinkAudio()
  buffered.src = 'https://test/one'
  buffered.readyState = 3
  buffered.play = async() => { plays++ }

  player.setResource(buffered.src, {
    resource: { kind: 'validated', songIdentity: 'wy:one', url: buffered.src, cacheKey: 'wy:one:320k' },
    preloadedAudio: buffered,
  })
  await flush()

  assert.deepEqual(sinkRequests, ['unplugged-dac'])
  assert.deepEqual(errors, [], 'a device failure must not reach the media error path that tombstones the URL')
  assert.equal(canplays.length, 1)
  assert.equal(buffered.autoplay, true)
  assert.equal(plays, 1)
  assert.equal(warnings.length, 1)
})

test('preloading starts at five seconds even without known track duration', async() => {
  const harness = createPreloadSchedulingHarness()
  harness.tick(4.9, 0)
  assert.equal(harness.selectorCallCount, 0)
  harness.tick(5, 0)
  await harness.waitForSelection(1)
  harness.resolveSelection(1, song('next'))
  await harness.flush()
  assert.deepEqual(harness.coordinatorStartIdentities, ['wy:next'])
  harness.dispose()
})

const createQueueHarness = (resource = {}) => {
  const state = stateModule()
  const requests = []
  let stops = 0
  const list = ['current', 'bad1', 'bad2', 'good'].map(song)
  const settings = { 'player.togglePlayMethod': 'listLoop', 'player.preloadNext': true, 'player.autoSkipOnError': true }
  const player = {
    playMusicInfo: { musicInfo: list[0], listId: 'list', isTempPlay: false },
    playInfo: { playerListId: 'list', playerPlayIndex: 0 },
    tempPlayList: [],
    playedList: [],
    musicInfo: {},
    currentPlaybackQuality: { value: null },
    isPlay: { value: true },
    playbackNotice: { value: '' },
  }
  const actions = load(path.join(root, 'src/renderer/core/player/action.ts'), {
    '@renderer/plugins/player': { playerResourceController: { setStop() { stops++ }, setResource() {}, ...resource }, setPause() {} },
    '@renderer/store/player/state': player,
    '@renderer/store/player/action': {
      getList: () => list,
      setPlayMusicInfo(listId, info, isTempPlay) { Object.assign(player.playMusicInfo, { listId, musicInfo: info, isTempPlay }) },
      setPlayListId(listId) { player.playInfo.playerListId = listId },
      setMusicInfo(info) { Object.assign(player.musicInfo, info) },
      removeTempPlayList(index) { player.tempPlayList.splice(index, 1) },
      clearPlayedList() { player.playedList.length = 0 },
      clearTempPlayeList() { player.tempPlayList.length = 0 },
      setAllStatus() {},
    },
    '@renderer/store/setting': { appSetting: settings },
    '@renderer/store/party': createPartyStore(),
    '../music/index': { getPicPath: async() => '', getLyricInfo: async() => ({ rawlrcInfo: {} }) },
    './preloadState': state,
    './utils': { filterList: async() => ({ filteredList: list.slice(), playerIndex: 0 }) },
    '@renderer/utils/index': { getRandom: () => 0 },
    '@renderer/store/list/action': {},
    '@renderer/store/list/state': {},
    '@renderer/core/dislikeList': {},
    '@renderer/core/music/playback': {
      ...coordinatorModule,
      playbackResolutionCoordinator: {
        setForegroundHandlers() {},
        cancelForeground() {},
        dispose() {},
        startForeground: async({ musicInfo }) => {
          requests.push(musicInfo.id)
          return { kind: 'direct', songIdentity: `wy:${musicInfo.id}`, url: `https://test/${musicInfo.id}` }
        },
      },
    },
    '@common/utils/playbackSourceError': {},
  })
  return { actions, player, list, state, settings, requests, get stops() { return stops } }
}

test('preview skips failed tracks in order without advancing the current song or mutating the playlist', async() => {
  const { actions, player, list } = createQueueHarness()
  const before = JSON.stringify({ player, list })
  const next = await actions.getNextPlayMusicInfo(new Set(['wy:bad1', 'wy:bad2']))
  assert.equal(next.musicInfo.id, 'good')
  assert.equal(JSON.stringify({ player, list }), before)
})

test('temporary queue has priority but failed entries are not consumed during preview', async() => {
  const { actions, player } = createQueueHarness()
  player.tempPlayList.push(...['queued-bad', 'queued-good'].map(id => ({ musicInfo: song(id), listId: null, isTempPlay: true })))
  const next = await actions.getNextPlayMusicInfo(new Set(['wy:queued-bad']))
  assert.equal(next.musicInfo.id, 'queued-good')
  assert.equal(player.tempPlayList.length, 2)
})

test('random selection stays fixed between preview and next, and excludes failed candidates', async() => {
  const { actions, settings } = createQueueHarness()
  settings['player.togglePlayMethod'] = 'random'
  const excluded = new Set(['wy:current', 'wy:bad1', 'wy:bad2'])
  const first = await actions.getNextPlayMusicInfo(excluded)
  const second = await actions.getNextPlayMusicInfo(excluded)
  assert.equal(first.musicInfo.id, 'good')
  assert.equal(second, first)
})

test('removing the reserved random song invalidates it before playback', async() => {
  const { actions, settings, list } = createQueueHarness()
  settings['player.togglePlayMethod'] = 'random'
  const excluded = new Set(['wy:current', 'wy:bad1'])
  assert.equal((await actions.getNextPlayMusicInfo(excluded)).musicInfo.id, 'bad2')
  list.splice(2, 1)
  assert.equal((await actions.getNextPlayMusicInfo(excluded)).musicInfo.id, 'good')
})

test('single repeat and explicit next keep their existing meanings', async() => {
  const { actions, settings } = createQueueHarness()
  settings['player.togglePlayMethod'] = 'singleLoop'
  assert.equal((await actions.getNextPlayMusicInfo()).musicInfo.id, 'current')
  assert.equal((await actions.getNextPlayMusicInfo(new Set(), false)).musicInfo.id, 'bad1')
})

test('exhausted lists terminate and five distinct failures stop a run until reset', async() => {
  const { actions, state, list } = createQueueHarness()
  assert.equal(await actions.getNextPlayMusicInfo(new Set(list.map(info => `wy:${info.id}`))), null)
  for (let i = 0; i < 5; i++) state.preloadFailureState.add(song(`bad${i}`))
  assert.equal(state.preloadFailureState.stopped, true)
  assert.equal(state.preloadFailureState.add(song('bad0')), false)
  state.preloadFailureState.reset()
  assert.equal(state.preloadFailureState.stopped, false)
  assert.equal(state.preloadFailureState.failed.size, 0)
})

const withPlaybackWindow = async work => {
  const previous = global.window
  const events = new EventEmitter()
  global.window = {
    lx: { isPlayedStop: false },
    app_event: new Proxy({}, { get: (_, event) => (...args) => events.emit(event, ...args) }),
    i18n: { t: key => key },
  }
  try { await work(events); await flush() } finally { global.window = previous }
}

test('successive selections during fade only load the final resource and respect a pause request', async() => withPlaybackWindow(async() => {
  const fading = Promise.withResolvers()
  const loads = []
  const h = createQueueHarness({
    fadeOut: () => fading,
    setResource(url, options) { loads.push([url, options.shouldPlay]) },
  })
  h.actions.initializePlaybackActionController()
  h.actions.playListById('list', 'bad1')
  h.actions.playListById('list', 'good')
  h.actions.pause()
  await flush()
  assert.deepEqual(loads, [])
  fading.resolve()
  await flush()
  assert.deepEqual(h.requests, ['good'])
  assert.deepEqual(loads, [['https://test/good', false]])
}))

test('automatic next consumes the successful preview while skipping failed temporary entries', async() => withPlaybackWindow(async() => {
  const h = createQueueHarness()
  h.actions.initializePlaybackActionController()
  h.player.tempPlayList.push({ musicInfo: song('queued-bad'), listId: null, isTempPlay: true })
  for (const id of ['queued-bad', 'bad1', 'bad2']) h.state.preloadFailureState.add(song(id))
  await h.actions.playNext({ automatic: true, reason: 'natural_end', startReason: 'auto' })
  await flush()
  assert.deepEqual(h.requests, ['good'])
  assert.equal(h.player.playMusicInfo.musicInfo.id, 'good')
  assert.equal(h.player.tempPlayList.length, 0)
  assert.deepEqual(h.list.map(info => info.id), ['current', 'bad1', 'bad2', 'good'])
}))

test('playing a song of 稍后播放 from the queue takes only that song and keeps the playing list', async() => withPlaybackWindow(async() => {
  const h = createQueueHarness()
  h.actions.initializePlaybackActionController()
  h.player.tempPlayList.push(...['later-1', 'later-2', 'later-3'].map(id => ({ musicInfo: song(id), listId: 'other-list', isTempPlay: true })))
  h.actions.playTempPlayListItem(1)
  await flush()
  assert.deepEqual(h.requests, ['later-2'])
  assert.deepEqual(h.player.tempPlayList.map(item => item.musicInfo.id), ['later-1', 'later-3'])
  assert.equal(h.player.playMusicInfo.isTempPlay, true)
  assert.equal(h.player.playInfo.playerListId, 'list')
  h.actions.playTempPlayListItem(7)
  await flush()
  assert.deepEqual(h.requests, ['later-2'])
}))

test('five failures stop actual automatic continuation; manually selecting a failed song starts a fresh attempt', async() => withPlaybackWindow(async events => {
  const h = createQueueHarness()
  h.actions.initializePlaybackActionController()
  for (let i = 0; i < 5; i++) h.state.preloadFailureState.add(song(`bad${i}`))
  const stopped = new Promise(resolve => events.once('stop', resolve))
  await h.actions.playNext({ automatic: true, reason: 'natural_end', startReason: 'auto' })
  await stopped
  assert.deepEqual(h.requests, [])
  assert.equal(h.stops, 1)
  assert.equal(h.player.playMusicInfo.musicInfo.id, 'current')
  assert.match(h.player.playbackNotice.value, /player__preload_stopped/)
  h.actions.playListById('list', 'bad1')
  await flush()
  assert.deepEqual(h.requests, ['bad1'])
  assert.equal(h.state.preloadFailureState.stopped, false)
  assert.equal(h.player.playbackNotice.value, '')
}))

const createLivePreloadHarness = () => {
  const previousWindow = global.window
  const previousPerformance = global.performance
  const emitter = new EventEmitter()
  const state = stateModule()
  const player = { musicInfo: { id: 'current' }, playMusicInfo: { musicInfo: song('current') }, playbackNotice: { value: '' } }
  const settings = {
    'player.preloadNext': true,
    'player.autoSkipOnError': true,
    'common.apiFallbackSources': [],
    'player.togglePlayMethod': 'listLoop',
  }
  const list = Array.from({ length: 7 }, (_, i) => song(`next${i}`))
  const starts = []
  const cancels = []
  let elapsed = 0
  let position = 0
  let tick
  const mixes = []
  let mixing = false
  let settingsChanged
  let queueChanged
  let selectionCalls = 0
  let dispose
  let failed
  const partyStore = createPartyStore()
  global.window = { app_event: emitter, i18n: { t: (key, vars) => `${key}:${vars?.name ?? ''}` } }
  global.performance = { now: () => elapsed }
  const hook = load(path.join(root, 'src/renderer/core/useApp/usePlayer/usePreloadNextMusic.ts'), {
    '@common/utils': { log: { debug() {} } },
    '@common/utils/playbackSourceError': load(path.join(root, 'src/common/utils/playbackSourceError.ts')),
    '@common/utils/vueTools': { onBeforeUnmount: fn => { dispose = fn }, watch: (_, fn, opts) => { if (opts?.deep) settingsChanged = fn; else queueChanged = fn; return () => {} } },
    '@renderer/plugins/player': {
      getCurrentTime: () => position,
      onTimeupdate: fn => { tick = fn; return () => {} },
      getCrossfadeMs: seconds => 200 - position <= seconds ? (200 - position) * 1000 : 0,
      isCrossfading: () => mixing,
      cancelCrossfade() { mixing = false },
    },
    '@renderer/store/player/playProgress': { playProgress: { nowPlayTime: 0, maxPlayTime: 200 } },
    '@renderer/store/player/state': player,
    '@renderer/store/party': partyStore,
    '@renderer/core/player/preloadState': state,
    '@renderer/store/setting': { appSetting: settings },
    '@renderer/core/player': {
      resetRandomNextMusicInfo() {},
      playNext: async(options, guard) => {
        const ms = guard('wy:next0')
        if (ms) {
          mixes.push([options.reason, ms])
          mixing = true
        }
      },
      getNextPlayMusicInfo: async excluded => {
        selectionCalls++
        const info = list.find(item => !excluded.has(`wy:${item.id}`))
        return info ? { musicInfo: info, listId: 'list', isTempPlay: false } : null
      },
    },
    '@renderer/core/music/playback': {
      getPlaybackSongIdentity: coordinatorModule.getPlaybackSongIdentity,
      playbackResolutionCoordinator: {
        canCrossfade: id => id == 'wy:' + starts.at(-1),
        startPreload: async info => { starts.push(info.id) },
        cancelPreload: reason => cancels.push(reason),
        onPreloadFailure: handler => { failed = handler; return () => {} },
      },
    },
  }).default
  hook()
  return {
    starts,
    cancels,
    mixes,
    emitter,
    settings,
    player,
    partyStore,
    state,
    get selectionCalls() { return selectionCalls },
    queueChanged() { queueChanged() },
    tick(ms, time) { elapsed = ms; position = time; tick() },
    fail(id) { failed(`wy:${id}`, new Error('Unavailable')) },
    settingsChanged() { settingsChanged() },
    dispose() { dispose(); global.window = previousWindow; global.performance = previousPerformance },
  }
}

test('five seconds means stable wall time; pauses restart the delay and slow playback still preloads', async() => {
  const h = createLivePreloadHarness()
  try {
    h.emitter.emit('playerPlaying')
    h.tick(4000, 2)
    assert.equal(h.starts.length, 0)
    h.emitter.emit('playerPause')
    h.tick(20_000, 2)
    assert.equal(h.starts.length, 0)
    h.emitter.emit('playerPlaying')
    h.tick(24_900, 4.45)
    assert.equal(h.starts.length, 0)
    h.tick(25_000, 4.5)
    await flush()
    assert.deepEqual(h.starts, ['next0'])
  } finally { h.dispose() }
})

test('background failures advance the lookahead, show bar notices, and stop after five without changing the playing song', async() => {
  const h = createLivePreloadHarness()
  try {
    h.emitter.emit('playerPlaying')
    h.tick(5000, 5)
    await flush()
    for (let i = 0; i < 5; i++) {
      h.fail(`next${i}`)
      await flush()
    }
    assert.deepEqual(h.starts, ['next0', 'next1', 'next2', 'next3', 'next4'])
    assert.equal(h.state.preloadFailureState.stopped, true)
    assert.match(h.player.playbackNotice.value, /player__preload_stopped/)
    assert.equal(h.player.playMusicInfo.musicInfo.id, 'current')
    h.tick(9000, 9)
    await flush()
    assert.equal(h.starts.length, 5)
  } finally { h.dispose() }
})

test('disabled automatic skipping reports a preload failure without bypassing the track; disabling preload cancels it', async() => {
  const h = createLivePreloadHarness()
  try {
    h.settings['player.autoSkipOnError'] = false
    h.emitter.emit('playerPlaying')
    h.tick(5000, 5)
    await flush()
    h.fail('next0')
    await flush()
    assert.match(h.player.playbackNotice.value, /player__preload_failed:next0/)
    assert.equal(h.state.preloadFailureState.failed.size, 0)
    h.settings['player.preloadNext'] = false
    h.settingsChanged()
    h.tick(10_000, 10)
    await flush()
    assert.deepEqual(h.starts, ['next0'])
    assert.ok(h.cancels.length)
    assert.equal(h.player.playbackNotice.value, '')
  } finally { h.dispose() }
})

test('a song of the room that can not be preloaded is not called skipped, because the room will still play it', async() => {
  const h = createLivePreloadHarness()
  try {
    h.partyStore.partyPlayer.getNext = () => ({ musicInfo: song('next0'), listId: null, isTempPlay: true })
    h.emitter.emit('playerPlaying')
    h.tick(5000, 5)
    await flush()
    h.fail('next0')
    await flush()
    assert.match(h.player.playbackNotice.value, /player__preload_failed:next0/)
    assert.deepEqual([h.starts, h.state.preloadFailureState.failed.size], [['next0'], 0])
  } finally { h.dispose() }
})

test('steady playback reuses the queue preview, while queue edits recheck it without discarding the same buffer', async() => {
  const h = createLivePreloadHarness()
  try {
    h.emitter.emit('playerPlaying')
    for (let time = 5; time < 60; time += 4) {
      h.tick(time * 1000, time)
      await flush()
    }
    assert.equal(h.selectionCalls, 1)
    h.queueChanged()
    h.tick(60_000, 60)
    await flush()
    assert.equal(h.selectionCalls, 2)
    assert.deepEqual(h.starts, ['next0'])
  } finally { h.dispose() }
})

test('crossfade accepts only the validated, still playable preview of the selected track', async() => {
  const { coordinator, audios } = directCoordinator()
  await coordinator.startPreload(song('next'))
  const audio = audios[0]
  Object.assign(audio, { readyState: 4, duration: 180, paused: true })
  assert.equal(coordinator.canCrossfade('wy:next'), false)
  audio.emit('canplay')
  assert.equal(coordinator.canCrossfade('wy:next'), true)
  assert.equal(coordinator.canCrossfade('wy:other'), false)
  audio.error = new Error('broken')
  assert.equal(coordinator.canCrossfade('wy:next'), false)
  coordinator.cancelPreload('preloadReplaced')
  assert.equal(coordinator.canCrossfade('wy:next'), false)
})

test('a stale overlap never consumes the queue, a confirmed overlap bypasses normal fade and stop', async() => withPlaybackWindow(async() => {
  const mix = []
  const h = createQueueHarness({
    fadeOut() { throw new Error('unexpected fade') },
    setResource(url, options) { mix.push(options.crossfadeMs) },
  })
  h.actions.initializePlaybackActionController()
  const options = { automatic: true, reason: 'natural_end', startReason: 'auto' }
  h.player.tempPlayList.push({ musicInfo: song('queued'), listId: null, isTempPlay: true })
  await h.actions.playNext(options, () => 0)
  assert.equal(h.player.tempPlayList.length, 1)
  assert.equal(h.player.playMusicInfo.musicInfo.id, 'current')
  await h.actions.playNext(options, id => id == 'wy:queued' ? 2400 : 0)
  await flush()
  assert.equal(h.stops, 0)
  assert.deepEqual(mix, [2400])
  assert.equal(h.player.tempPlayList.length, 0)
}))

test('only a stable enabled lookahead starts overlapping once, never loading a third track', async() => {
  const h = createLivePreloadHarness()
  try {
    global.window.lx = { isPlayedStop: false }
    h.settings['player.crossfadeDuration'] = 3
    h.emitter.emit('playerPlaying')
    h.tick(5000, 5)
    await flush()
    h.tick(197000, 197)
    assert.equal(h.mixes.length, 0)
    h.settings['player.crossfadeEnabled'] = true
    global.window.lx.isPlayedStop = true
    h.tick(197500, 197.5)
    assert.equal(h.mixes.length, 0)
    global.window.lx.isPlayedStop = false
    h.tick(198000, 198)
    await flush()
    h.tick(199000, 199)
    assert.deepEqual(h.mixes, [['natural_end', 2000]])
    h.emitter.emit('musicToggled')
    h.emitter.emit('playerPlaying')
    h.tick(204500, 5.5)
    await flush()
    assert.equal(h.starts.length, 1)
  } finally { h.dispose() }
})
