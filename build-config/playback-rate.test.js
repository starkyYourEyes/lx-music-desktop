const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const vue = require('vue')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const load = (file, mocks) => loadTsModule(path.join(__dirname, '../src/renderer', file), {
  '@common/utils/vueTools': { ...vue, onBeforeUnmount() {}, markRawList: value => value },
  ...mocks,
})
// 一起听时用的是房间的倍速，自己保存的设置不变
const setting = { appSetting: { 'player.playbackRate': 1 } }

test('桌面歌词按播放器现在的倍速走，打开歌词窗口时和倍速变化时都会告诉它', async t => {
  const playbackRate = vue.ref(1.5)
  let connect
  const sent = []
  const lyric = load('core/lyric.ts', {
    '@common/performance/featurePolicy': { isFeatureEnabled: () => false },
    '@common/utils/lyric-font-player': class { setPlaybackRate() {} play() {} },
    '@renderer/plugins/player': { getCurrentTime: () => 12 },
    '@renderer/store/player/lyric': { lyric: { line: 0 } },
    '@renderer/store/player/state': { isPlay: vue.ref(true), musicInfo: { id: 'song' } },
    '@renderer/store/player/action': {},
    '@renderer/store/player/playbackRate': { playbackRate },
    '@renderer/store/setting': setting,
    '@renderer/utils/ipc': { onNewDesktopLyricProcess(callback) { connect = callback } },
  })
  const scope = vue.effectScope()
  t.after(() => { scope.stop() })
  scope.run(lyric.init)
  const port = { postMessage: data => sent.push(data), close() {} }
  connect({ event: { ports: [port] } })
  port.onmessage({ data: { action: 'get_info' } })
  assert.deepEqual(sent.map(({ action, data }) => action == 'set_playbackRate' ? [action, data] : [action]), [['set_playbackRate', 1.5], ['set_info']])

  sent.length = 0
  playbackRate.value = 0.8
  lyric.setPlaybackRate(0.8)
  await new Promise(resolve => setTimeout(resolve, 5))
  // 歌词窗口按新的倍速换算已经过去的时间会算错，所以还要告诉它现在的进度
  assert.deepEqual(sent, [{ action: 'set_playbackRate', data: 0.8 }, { action: 'set_play', data: 12_000 }])
})

test('提供给其他程序的播放状态里是播放器现在的倍速', async() => {
  const playbackRate = vue.ref(1.5)
  const previousWindow = global.window
  global.window = { app_event: { on() {}, off() {} } }
  const sent = []
  try {
    const sendStatus = load('core/useApp/usePlayer/usePlayStatus.ts', {
      '@renderer/utils/ipc': { sendPlayerStatus: status => sent.push(status), onPlayerAction: () => () => {} },
      '@renderer/store/list/state': { loveList: { id: 'love' } },
      '@renderer/store/list/action': { checkListExistMusic: async() => false },
      '@renderer/store/player/state': { playMusicInfo: { musicInfo: { id: 'song' } }, musicInfo: { id: 'song' } },
      '@common/utils': { throttle: callback => callback },
      '@renderer/core/player': {},
      '@renderer/store/player/playProgress': { playProgress: {} },
      '@renderer/store/player/playbackRate': { playbackRate },
      '@renderer/store/setting': setting,
      '@renderer/store/player/lyric': { lyric: { lines: [] } },
    }).default()
    await sendStatus()
    assert.equal(sent.at(-1).playbackRate, 1.5)
    playbackRate.value = 0.8
    await vue.nextTick()
    assert.deepEqual(sent.at(-1), { playbackRate: 0.8 })
  } finally {
    global.window = previousWindow
  }
})
