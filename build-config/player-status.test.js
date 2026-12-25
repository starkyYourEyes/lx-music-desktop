const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const test = require('node:test')
const vue = require('vue')
const load = require('../scripts/test-utils/load-ts-module')

const nothing = {
  status: 'stoped',
  collect: false,
  name: '',
  singer: '',
  albumName: '',
  picUrl: '',
  lyric: '',
  tlyric: '',
  rlyric: '',
  lxlyric: '',
  lyricLineText: '',
  lyricLineAllText: '',
  progress: 0,
  duration: 0,
}
const song = { id: 'song', source: 'wy', name: 'Song', singer: 'Singer', meta: { albumName: 'Album', picUrl: 'https://test/cover' } }

/** The player with its real store. `outside` is what tray, taskbar and open API know about it. */
const openPlayer = async t => {
  const previous = global.window
  t.after(() => { global.window = previous })
  const { AppEvent } = load('src/renderer/event/appEvent.ts', { './Event': load('src/renderer/event/Event.ts') })
  const events = new AppEvent()
  global.window = { app_event: events, lxData: {} }

  const vueTools = { ...vue, markRawList: list => list, onBeforeUnmount() {} }
  const state = load('src/renderer/store/player/state.ts', { '@common/utils/vueTools': vueTools })
  const progress = load('src/renderer/store/player/playProgress.ts', { '@common/utils/vueTools': vueTools, '@common/utils/common': { formatPlayTime2: String } })
  const store = load('src/renderer/store/player/action.ts', {
    './state': state,
    './playProgress': progress,
    '@common/utils/vueTools': vueTools,
    '@common/utils/common': {},
    '@common/constants': { LIST_IDS: { DOWNLOAD: 'download' } },
    '@renderer/store/list/action': { getListMusicsFromCache: () => [song] },
    '@renderer/store/download/state': { downloadList: [] },
    '@renderer/core/player': {},
  })
  const lyric = { lines: [{ extendedLyrics: ['translation'] }] }
  const outside = { ...nothing }
  const loved = { check: async() => true }
  load('src/renderer/core/useApp/usePlayer/usePlayStatus.ts', {
    '@common/utils/vueTools': vueTools,
    '@common/utils': { throttle: callback => callback },
    '@renderer/utils/ipc': { sendPlayerStatus(status) { Object.assign(outside, status) }, onPlayerAction: () => () => {} },
    '@renderer/store/list/state': { loveList: { id: 'love' } },
    '@renderer/store/list/action': { checkListExistMusic: async() => loved.check() },
    '@renderer/store/player/state': state,
    '@renderer/store/player/playProgress': progress,
    '@renderer/store/player/lyric': { lyric },
    '@renderer/store/player/playbackRate': { playbackRate: vue.ref(1) },
    '@renderer/store/setting': { appSetting: vue.reactive({ 'player.playbackRate': 1 }) },
    '@renderer/core/player': {},
  }).default()

  const settle = () => new Promise(setImmediate)
  const choose = () => { store.setPlayMusicInfo('list', song, false, { startReason: 'select', startPositionMs: 0 }) }
  const player = {
    outside,
    events,
    loved,
    settle,
    choose,
    async play() {
      choose()
      await settle()
      store.setMusicInfo({ lrc: '[00:00]line', tlrc: '[00:00]translation', rlrc: '[00:00]roma', lxlrc: '[00:00]<0,1>line' })
      events.lyricUpdated()
      events.play()
      events.lyricLinePlay('line', 0)
      progress.setProgress(3, 200)
      await settle()
    },
    /** As when the list of the song is cleared: the player stops first and lets go of the song after that. */
    async empty() {
      events.stop()
      store.setPlayMusicInfo(null, null)
      await settle()
    },
  }
  return player
}

const playing = {
  status: 'playing',
  collect: true,
  name: 'Song',
  singer: 'Singer',
  albumName: 'Album',
  picUrl: 'https://test/cover',
  lyric: '[00:00]line',
  tlyric: '[00:00]translation',
  rlyric: '[00:00]roma',
  lxlyric: '[00:00]<0,1>line',
  lyricLineText: 'line',
  lyricLineAllText: 'line\ntranslation',
  progress: 3,
  duration: 200,
}

test('nothing of the last song is reported once the player is empty', async t => {
  const { outside, play, empty } = await openPlayer(t)
  await play()
  assert.deepEqual(outside, playing)
  await empty()
  assert.deepEqual(outside, nothing)
  await play()
  assert.deepEqual(outside, playing)
})

test('a stopped song is reported as paused, because it can be played again', async t => {
  const { outside, events, play } = await openPlayer(t)
  await play()
  events.stop()
  assert.deepEqual(outside, { ...playing, status: 'paused' })
  events.play()
  assert.equal(outside.status, 'playing')
})

test('a song that could not be played stays reported as such when the player gives up', async t => {
  const { outside, events, play } = await openPlayer(t)
  await play()
  events.error()
  events.stop()
  assert.equal(outside.status, 'error')
})

test('a late answer about the last song does not mark the empty player as a favourite', async t => {
  const { outside, loved, choose, empty, settle } = await openPlayer(t)
  let answer
  loved.check = () => new Promise(resolve => { answer = resolve })
  choose()
  await empty()
  answer(true)
  await settle()
  assert.deepEqual(outside, nothing)
})

/** Tray and taskbar as they follow the reported status. `usable` lists the player buttons that can be clicked. */
const openShell = t => {
  const previous = { lx: global.lx, staticPath: global.staticPath }
  t.after(() => { Object.assign(global, previous) })
  const events = new EventEmitter()
  global.staticPath = '.'
  global.lx = { appSetting: { 'tray.enable': true, 'tray.themeId': 0, 'common.langId': 'zh-cn' }, player_status: {}, event_app: events }

  let menu
  class Tray extends EventEmitter {
    setIgnoreDoubleClickEvents() {}
    setImage() {}
    setTitle() {}
    setToolTip() {}
    setContextMenu(items) { menu = items }
  }
  load('src/main/modules/tray.ts', {
    electron: { Tray, Menu: { buildFromTemplate: items => items }, nativeImage: { createFromPath() {} } },
    '@common/utils': {},
    './winMain': { isExistWindow: () => false },
    '@main/app': {},
    '@common/constants': {},
    '@common/ipcNames': {},
    '@common/performance/featurePolicy': { getFeatureMode: () => 'onDemand', isFeatureEnabled: () => false },
    '@main/services/optionalResources': { registerOptionalResourcePreparation() {} },
  }).default()

  let buttons
  const { createTaskBarButtons } = load('src/main/modules/winMain/utils.ts', { electron: { nativeImage: { createFromPath() {} } }, '@common/config': {} })
  load('src/main/modules/winMain/index.ts', {
    './rendererEvent': { __esModule: true, default() {} },
    './main': { createWindow: async() => {}, setThumbarButtons(flags) { buttons = createTaskBarButtons(flags, () => {}) } },
    '@common/constants': {},
    '@common/hotKey': {},
    '@main/app': {},
  }).default()

  events.emit('app_inited')
  return {
    report(status) { events.emit('player_status', status) },
    usable: () => ({
      tray: menu.slice(0, 4).filter(item => item.enabled !== false).map(item => item.label),
      taskbar: buttons.filter(button => !button.flags.includes('disabled')).map(button => button.tooltip),
    }),
  }
}

test('tray and taskbar keep the next button for an empty player, because songs can still wait to be played later', t => {
  const { report, usable } = openShell(t)
  report({ status: 'playing', collect: false })
  assert.deepEqual(usable(), { tray: ['暂停', '上一曲', '下一曲', '收藏'], taskbar: ['收藏', '上一曲', '暂停', '下一曲'] })
  report({ status: 'stoped' })
  assert.deepEqual(usable(), { tray: ['下一曲'], taskbar: ['下一曲'] })
})
