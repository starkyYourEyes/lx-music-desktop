const assert = require('node:assert/strict')
const { test } = require('node:test')
const path = require('node:path')
const load = require('../scripts/test-utils/load-ts-module')

const root = path.join(__dirname, '../src/renderer')

test('mouse shortcuts seek from playback time, including translations, offsets and repeated timestamps', t => {
  const appSetting = {}
  const lyric = {
    offset: 300,
    tempOffset: -100,
    line: 0,
    lines: [
      { time: 0, text: 'a' }, { time: 3200, text: 'b' }, { time: 3200, text: 'c' },
      { time: 4000, text: ' ' }, { time: 6200, text: 'd' }, { time: 13000, text: 'e' },
    ],
  }
  let time = 4
  const seeks = []
  const previousWindow = global.window
  t.after(() => { global.window = previousWindow })
  global.window = { app_event: { setProgress: (...args) => seeks.push(args) } }
  const { playButtonEvents: { prev, next } } = load(path.join(root, 'core/player/playButtonEvents.ts'), {
    '@renderer/store/setting': { appSetting },
    '@renderer/plugins/player': { getCurrentTime: () => time, getDuration: () => 10 },
    '@renderer/store/player/lyric': { lyric },
  })
  const middle = { button: 1, preventDefault() {}, stopPropagation() {} }
  const right = { ...middle, button: 2 }
  next.auxclick(middle)
  prev.contextmenu(right)
  assert.deepEqual(seeks, [])
  appSetting['player.playButtonSeek'] = true
  prev.auxclick(middle)
  next.auxclick(middle)
  prev.contextmenu(right)
  time = 6
  prev.auxclick(middle)
  next.auxclick(middle)
  next.contextmenu(right)
  next.auxclick(right)
  assert.deepEqual(seeks, [[0, 'lyric'], [6, 'lyric'], [0, 'bar'], [3, 'lyric'], [10, 'bar']])
})

test('lyric taps respect offsets, setting and press target, without seeking on a drag or long press', t => {
  const previousWindow = global.window
  const previousDocument = global.document
  const appSetting = { 'player.clickLyricSeek': false }
  const events = new Map()
  const seeks = []
  let mount, unmount
  const row = { time: 3000, textContent: 'translated' }
  const text = { closest: selector => selector == '.font-lrc' ? text : row }
  const point = { button: 0, target: text, clientX: 15, clientY: 40, timeStamp: 0 }
  global.window = { app_event: { setProgress: (...args) => seeks.push(args) } }
  global.document = {
    elementFromPoint: () => text,
    addEventListener: (name, callback) => events.set(name, callback),
    removeEventListener: name => events.delete(name),
    createDocumentFragment: () => ({ appendChild() {} }),
  }
  t.after(() => {
    unmount?.()
    global.window = previousWindow
    global.document = previousDocument
  })
  const useLyric = load(path.join(root, 'utils/compositions/useLyric.js'), {
    '@common/utils/vueTools': {
      ref: value => ({ value }),
      watch() {},
      nextTick: callback => callback(),
      onMounted: callback => { mount = callback },
      onBeforeUnmount: callback => { unmount = callback },
    },
    '@common/utils/common': { throttle: callback => callback, formatPlayTime2: String },
    '@common/utils/renderer': { scrollTo: () => () => {} },
    '@renderer/core/player/action': { play() {} },
    '@renderer/store/setting': { appSetting },
  }).default
  const controls = useLyric({
    isPlay: { value: true },
    lyric: { lines: [], line: 0, offset: 100, tempOffset: 50 },
    playProgress: { maxPlayTime: 10 },
    isShowLyricProgressSetting: { value: false },
  })
  controls.dom_lyric.value = { scrollTop: 0, querySelectorAll: () => [] }
  controls.dom_lyric_text.value = { appendChild() {} }
  mount()
  const release = extra => events.get('mouseup')({ ...point, timeStamp: 80, ...extra })
  controls.handleLyricMouseDown(point)
  release()
  appSetting['player.clickLyricSeek'] = true
  controls.handleLyricMouseDown(point)
  events.get('mousemove')({ ...point, clientX: 40 })
  release()
  controls.handleLyricMouseDown(point)
  release({ timeStamp: 500 })
  controls.handleLyricMouseDown({ ...point, button: 2 })
  release({ button: 2 })
  controls.handleLyricMouseDown(point)
  release()
  assert.deepEqual(seeks, [[2.85, 'lyric']])
})
