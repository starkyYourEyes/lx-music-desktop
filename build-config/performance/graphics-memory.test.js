const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const less = require('less')
const postcss = require('postcss')
const vue = require('vue')
const load = require('../../scripts/test-utils/load-ts-module')
const { loadVueSfc } = require('../../scripts/test-utils/load-vue-sfc')
const { mountNodes } = require('../../scripts/test-utils/mount-nodes')
const startApp = require('../test-utils/start-app')

const { h, nextTick, reactive, ref } = vue
const root = path.resolve(__dirname, '../..')
const renderer = path.join(root, 'src/renderer')
const pagePath = 'components/layout/PlayDetail/index.vue'
const stub = name => ({ __esModule: true, default: { inheritAttrs: false, render: () => h(name) } })

/** Anything the module under test imports and does not use in the test. */
const anything = new Proxy(() => anything, { get: (_, key) => key == '__esModule' ? false : anything })
const mocksOf = mocks => new Proxy(mocks, {
  getOwnPropertyDescriptor: (target, request) => Object.getOwnPropertyDescriptor(target, request) ??
    (request.startsWith('node:') ? undefined : { value: anything, configurable: true, enumerable: true }),
  get: (target, request) => target[request] ?? anything,
})

/** What the style of a component sets for exactly this selector, or in the block of an `@` rule. */
const readStyle = async(file, selector) => {
  const [, style] = /<style lang="less"(?: module)?>([\s\S]*?)<\/style>/.exec(fs.readFileSync(path.join(renderer, file), 'utf8'))
  const { css } = await less.render(style.replaceAll('@renderer/', `${renderer}/`), { filename: path.join(renderer, file) })
  const values = {}
  postcss.parse(css).walkDecls(({ parent, prop, value }) => {
    if (parent.type == 'atrule' ? `@${parent.name} ${parent.params}` == selector : parent.selectors.includes(selector)) values[prop] = value
  })
  return values
}

const readSwitches = (t, platform, given) => startApp(t, { platform, given }).switches

test('on Linux pages are drawn without the extra samples, and the empty layer below them is small', t => {
  const switches = readSwitches(t, 'linux')
  assert.equal(switches['gpu-rasterization-msaa-sample-count'], '0')
  assert.ok('ui-enable-rgba-4444-textures' in switches)
  assert.equal(switches['enable-features'], 'UiGpuRasterization')
})

test('on Linux a part of a page does not get a texture that is up to twice too large', t => {
  assert.ok('disallow-non-exact-resource-reuse' in readSwitches(t, 'linux'))
})

test('features somebody turned on when starting the app stay on', t => {
  assert.equal(readSwitches(t, 'linux', { 'enable-features': 'Vulkan' })['enable-features'], 'UiGpuRasterization,Vulkan')
})

test('on Linux the script engine of the pages saves memory, and keeps little space for new objects', t => {
  assert.equal(readSwitches(t, 'linux')['js-flags'], '--memory-saver-mode,--max-semi-space-size=4')
})

test('flags somebody gave the script engine when starting the app stay, after ours: the last one counts', t => {
  assert.equal(readSwitches(t, 'linux', { 'js-flags': '--max-semi-space-size=16,--trace-gc' })['js-flags'],
    '--memory-saver-mode,--max-semi-space-size=4,--max-semi-space-size=16,--trace-gc')
})

for (const platform of ['win32', 'darwin']) {
  test(`the switches for less memory are left alone on ${platform}, where nobody measured them`, t => {
    const switches = readSwitches(t, platform)
    for (const name of ['gpu-rasterization-msaa-sample-count', 'ui-enable-rgba-4444-textures', 'enable-features', 'disallow-non-exact-resource-reuse', 'js-flags']) {
      assert.ok(!(name in switches), name)
    }
  })
}

test('the hidden window of a custom source is small: the driver keeps a picture of its size', async t => {
  const { NODE_ENV } = process.env
  t.after(() => { process.env.NODE_ENV = NODE_ENV })
  process.env.NODE_ENV = 'production'
  const { createRuntimeWindow } = load(path.join(root, 'src/main/modules/userApi/runtimeWindow.ts'), mocksOf({
    '@common/projectIdentity': { PROJECT_IDENTITY: { userApiPartition: 'user-api' } },
  }))
  let options
  await createRuntimeWindow({
    apiInfo: { id: 'user_api/a' },
    generation: 1,
    hooks: { onClosed() {}, onRenderProcessGone() {} },
    deps: {
      sessionRegistry: { register: () => ({ ready: Promise.resolve(), unregister() {} }) },
      fromPartition: () => ({ setPermissionRequestHandler() {} }),
      readRuntimeHtml: async() => '',
      createWindow(value) {
        options = value
        return { on() {}, loadURL: async() => {}, webContents: { id: 1, on() {}, setWindowOpenHandler() {} } }
      },
    },
  })
  assert.equal(options.show, false)
  assert.ok(options.width * options.height <= 100 * 100, `${options.width}x${options.height}`)
})

const barPath = 'components/layout/PlayBar'
const clockPath = 'components/common/PlayTime.vue'
/** Loads the clock of the play bar, which goes with the time in `playProgress`, on a screen of the given scale. */
const loadClock = (t, { time = 83.4, ratio = 2 } = {}) => {
  const { window } = global
  const listeners = []
  const mounted = []
  t.after(() => {
    for (const { unmount } of mounted) unmount()
    global.window = window
    assert.deepEqual(listeners, [])
  })
  const mount = (...args) => {
    mounted.push(mountNodes(...args))
    return mounted.at(-1).root
  }
  global.window = {
    devicePixelRatio: ratio,
    app_event: { on() {}, off() {} },
    addEventListener(name, listener) { listeners.push([name, listener]) },
    removeEventListener(name, listener) { listeners.splice(listeners.findIndex(item => item[0] == name && item[1] == listener), 1) },
  }
  const playProgress = reactive({ nowPlayTime: time, maxPlayTime: 200, progress: 0.4, nowPlayTimeStr: '', maxPlayTimeStr: '03:20' })
  const { formatPlayTime2 } = load(path.join(root, 'src/common/utils/common.ts'))
  const setTime = time => {
    Object.assign(playProgress, { nowPlayTime: time, nowPlayTimeStr: formatPlayTime2(time) })
    return nextTick()
  }
  setTime(time)
  const { default: clock } = loadVueSfc(path.join(renderer, clockPath), {
    '@common/utils/vueTools': vue,
    '@common/utils/common': { formatPlayTime2 },
    '@renderer/store/player/playProgress': { playProgress },
  })
  const setRatio = ratio => {
    global.window.devicePixelRatio = ratio
    for (const [name, listener] of listeners) if (name == 'resize') listener()
    return nextTick()
  }
  return { clock, playProgress, mount, setTime, setRatio }
}
/**
 * What the clock shows: the row of its strip that lies in its place. As in a browser, lengths have single precision and
 * are cut down to 1/64 of a pixel of the screen.
 */
const readClock = node => {
  const strip = node.find(node => node.hasClass('strip'))
  const { devicePixelRatio: ratio } = global.window
  const moved = +/^translateY\((-?[\d.e-]+)px\)$/.exec(strip.props.style.transform)[1] * ratio
  let top = 0
  const rows = strip.children.filter(node => node.type == 'span').map(node => {
    const row = { node, text: node.textContent, top }
    top += Math.floor(Math.fround(Math.fround(parseFloat(node.props.style.height)) * Math.fround(ratio)) * 64) / 64
    return row
  })
  return { rows, shown: rows.filter(row => Math.abs(row.top + moved) < 1e-6) }
}

test('the clock of the play bar shows the time of the song', async t => {
  const { clock, mount, setTime } = loadClock(t, { time: 0 })
  const clocks = mount({ render: () => [h(clock), h(clock, { withTotal: true })] }).children.filter(node => node.type == 'span')
  for (const time of [0, 0.9, 1, 9.99, 10, 59, 60, 83.4, 84.1, 90, 199.9, 5999, 6000, 83]) {
    await setTime(time)
    const text = `${String(Math.trunc(time / 60)).padStart(2, '0')}:${String(Math.trunc(time % 60)).padStart(2, '0')}`
    assert.deepEqual(clocks.map(node => readClock(node).shown.map(row => row.text)), [[text], [`${text} / 03:20`]])
    // The text that gives the clock its size has as many digits.
    assert.deepEqual(clocks.map(node => node.find(node => node.hasClass('size')).textContent.length), [text.length, text.length + 8])
  }
})

test('the digits of the clock are at whole pixels of the screen, on another screen as well: in between they would be blurred', async t => {
  const { clock, mount, setTime, setRatio } = loadClock(t, { ratio: 1.59375 })
  const root = mount(clock)
  const check = () => {
    const { rows, shown } = readClock(root)
    assert.equal(shown.length, 1)
    assert.deepEqual(rows.map(row => row.top % 1), rows.map(() => 0))
    // High enough that the next row does not show below this one.
    assert.ok((rows[1].top - rows[0].top) / global.window.devicePixelRatio >= 20)
  }
  check()
  // 1.9: a row that is meant to be 46 pixels high would be cut down to 45.98.
  for (const ratio of [1.25, 1.9]) {
    await setRatio(ratio)
    check()
  }
  await setTime(89.5)
  check()
})

test('of the times on the strip a screen reader finds only the one that shows', async t => {
  const { clock, mount, setTime } = loadClock(t)
  const root = mount(clock)
  for (const time of [83.4, 84]) {
    await setTime(time)
    const { rows, shown } = readClock(root)
    assert.deepEqual(rows.filter(({ node }) => String(node.props['aria-hidden']) != 'true').map(row => row.text), shown.map(row => row.text))
  }
})

test('the strip of the clock is a layer that shows through a window of one line', async() => {
  assert.equal((await readStyle(clockPath, ':global(.transparent) .strip'))['will-change'], 'transform')
  const { overflow, 'overflow-y': vertical = overflow } = await readStyle(clockPath, '.clock')
  assert.equal(vertical, 'clip')
  assert.equal((await readStyle(clockPath, '.size')).visibility, 'hidden')
})

// Each time a page is drawn again counts: after about 120 times Chromium doubles the memory it shares with the graphics
// process for that, up to 16 MiB, and gives it back only when nothing was drawn for a second.
for (const style of ['full', 'middle', 'mini']) {
  test(`a second that passes changes no text of the play bar (${style}), so nothing is drawn or laid out again`, async t => {
    const { clock, playProgress, mount, setTime } = loadClock(t)
    const usePlayProgress = {
      __esModule: true,
      default: () => ({ ...vue.toRefs(playProgress), isActiveTransition: ref(false), handleTransitionEnd() {} }),
    }
    const loadBar = (file, mocks) => loadVueSfc(path.join(renderer, barPath, file), mocksOf({
      vue,
      '@common/utils/vueTools': vue,
      '@renderer/utils/compositions/usePlayProgress': usePlayProgress,
      '@renderer/store/player/state': { ...createPlayerState(), status: ref(''), playbackNotice: ref('') },
      '@renderer/store/privateFm/state': { isPrivateFmMode: ref(false) },
      '@renderer/store/setting': { appSetting: {} },
      '@renderer/utils/compositions/useLocatePlaying': { __esModule: true, default: () => ({}) },
      '@common/utils/playBarLayout': { getPlayBarLayout: () => ({}) },
      ...mocks,
    }))
    const { default: bar } = loadBar('ModernBar.vue', {
      './ControlBtns.vue': stub('buttons'),
      './PartyBtn.vue': stub('party'),
      './SeekLine.vue': stub('seek-line'),
      './PlayProgress.vue': loadBar('PlayProgress.vue', {}),
      './TransportControls.vue': { __esModule: true, default: (_, { slots }) => [slots.before(), slots.after()] },
    })
    const root = mount(bar, { progressStyle: style }, app => {
      app.component('CommonPlayTime', clock)
      app.component('SvgIcon', stub('svg-icon').default)
      app.component('BasePopup', stub('popup').default)
      app.component('CommonProgressBar', stub('progress-bar').default)
    })
    const shown = () => root.findAll(node => node.hasClass('clock')).map(node => readClock(node).shown[0].text)
    assert.deepEqual(shown(), style == 'middle' ? ['01:23 / 03:20', '01:23'] : ['01:23 / 03:20'])
    const before = root.textContent
    await setTime(84.2)
    assert.deepEqual(shown(), style == 'middle' ? ['01:24 / 03:20', '01:24'] : ['01:24 / 03:20'])
    assert.equal(root.textContent, before)
  })
}

// The background picture is as large as the window and is decoded again for that: 28 MiB, and 14 in the graphics memory.
test('a change of songs does not draw the layer with the background picture again', async() => {
  for (const [file, selector] of [
    [`${barPath}/ModernBar.vue`, ':global(.transparent) .player'],
    // The marker in the row above the lists, which do have a layer of their own.
    ['views/List/MyList/index.vue', '.favorites .playing'],
  ]) assert.equal((await readStyle(file, selector))['will-change'], 'transform', selector)
})

test('in a window that is not transparent the text of the play bar keeps the smoothing with colours, which no layer of its own can have', async() => {
  for (const [file, selector] of [[`${barPath}/ModernBar.vue`, '.player'], [clockPath, '.strip']]) {
    const style = await readStyle(file, selector)
    assert.ok(style.position, `${selector} is still there`)
    assert.equal(style['will-change'], undefined, selector)
  }
})

for (const [what, file, selector] of [
  ['the dot on the line of the play bar', 'SeekLine.vue', '.rail'],
  ['the line under the time (mini)', 'PlayProgress.vue', '.progressBar'],
]) {
  test(`${what} is moved, not drawn again, as the song goes on`, async() => {
    assert.equal((await readStyle(`components/layout/PlayBar/${file}`, selector))['will-change'], 'transform')
  })
}

test('the line under the time is a little thicker than what it fills, which cuts it: a layer is at whole pixels, and at a scale like 1.59 one pixel stayed empty', async() => {
  const file = `${barPath}/PlayProgress.vue`
  const { position, top, height } = await readStyle(file, '.progressBar')
  assert.deepEqual({ position, top, height }, { position: 'relative', top: '-1px', height: 'calc(100% + 2px)' })
  assert.equal((await readStyle(file, '.progress')).overflow, 'hidden')
})

const createPlayerState = () => ({
  isShowPlayerDetail: ref(true),
  isPlayerDetailCovering: ref(false),
  isShowPlayComment: ref(false),
  isShowPlayQueue: ref(false),
  currentPlaybackQuality: ref(null),
  musicInfo: reactive({ name: 'Song', singer: '', album: '', pic: null }),
  playMusicInfo: reactive({ musicInfo: null }),
})
/** The now playing page, and what its transition tells it when it slides in and out. */
const mountPage = t => {
  const state = createPlayerState()
  let slide
  const Transition = (_, { attrs, slots }) => {
    if (attrs.onAfterLeave) slide = attrs
    return slots.default?.()
  }
  const { root, unmount } = mountNodes(loadVueSfc(path.join(renderer, pagePath), {
    vue: { ...vue, Transition },
    '@common/utils/vueTools': vue,
    '@common/performance/featurePolicy': { isFeatureEnabled: () => false },
    '@renderer/store': { isFullscreen: ref(false), sourceNames: ref({}) },
    '@renderer/store/player/state': state,
    '@renderer/store/player/action': {
      setShowPlayerDetail() {},
      setShowPlayComment() {},
      setShowPlayLrcSelectContentLrc() {},
      setPlayerDetailCovering: load(path.join(renderer, 'store/player/action.ts'), mocksOf({ './state': state })).setPlayerDetailCovering,
    },
    '@renderer/store/setting': { appSetting: { 'performance.simplifyVisuals': false } },
    '@renderer/utils/coverColor': { getCoverPalette: async() => null },
    './autoHideMounse': { registerAutoHideMounse() {}, unregisterAutoHideMounse() {} },
    './LyricPlayer.vue': stub('lyrics'),
    './PlayBar.vue': stub('bar'),
    '../PlayQueue.vue': stub('queue'),
    './Turntable.vue': stub('turntable'),
    './components/MusicComment/index.vue': stub('comments'),
    './Header.vue': { __esModule: true, default: { emits: ['about-to-hide'], render() { return h('header', { onAboutToHide: value => this.$emit('about-to-hide', value) }) } } },
  }).default, {}, app => { app.component('CommonAudioVisualizer', stub('visualizer').default) })
  t.after(unmount)
  return { state, slide: name => { slide[name](); return nextTick() }, page: () => root.find(node => node.type == 'div'), unmount }
}

test('the now playing page covers the window from the end of its way in to the start of its way out', async t => {
  const { state, slide } = mountPage(t)
  assert.equal(state.isPlayerDetailCovering.value, false)
  await slide('onAfterEnter')
  assert.equal(state.isPlayerDetailCovering.value, true)
  await slide('onBeforeLeave')
  assert.equal(state.isPlayerDetailCovering.value, false)
})

test('the pages below are drawn again while the pointer is on the button that hides the now playing page', async t => {
  const { state, slide, page } = mountPage(t)
  const pointAtButton = isOn => { page().find(node => node.type == 'header').props.onAboutToHide(isOn) }
  await slide('onAfterEnter')
  pointAtButton(true)
  assert.equal(state.isPlayerDetailCovering.value, false)
  pointAtButton(false)
  assert.equal(state.isPlayerDetailCovering.value, true)

  pointAtButton(true)
  await slide('onBeforeLeave')
  pointAtButton(false) // the page slides away from the pointer
  assert.equal(state.isPlayerDetailCovering.value, false)

  // A button that is gone does not say that the pointer left it.
  await slide('onAfterEnter')
  pointAtButton(true)
  await slide('onBeforeLeave')
  await slide('onAfterEnter')
  assert.equal(state.isPlayerDetailCovering.value, true)
})

test('the first of the two right clicks that hide the now playing page has the pages below drawn again, for as long as the second one counts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { window } = global
  t.after(() => { global.window = window })
  global.window = { performance: { now: () => 1000 } }
  const { state, slide, page } = mountPage(t)
  await slide('onAfterEnter')
  page().fire('contextmenu')
  assert.equal(state.isPlayerDetailCovering.value, false)
  t.mock.timers.tick(400)
  assert.equal(state.isPlayerDetailCovering.value, true)
})

test('the button that hides the now playing page tells when the pointer comes and goes', t => {
  const told = []
  const { root, unmount } = mountNodes(loadVueSfc(path.join(renderer, 'components/layout/PlayDetail/Header.vue'), {
    '@common/utils/vueTools': vue,
    '@renderer/store': { isFullscreen: ref(false) },
    '@renderer/store/player/action': { setShowPlayerDetail() {} },
    '@renderer/store/setting': { appSetting: {} },
    '@renderer/utils/ipc': {},
    '../Aside/ControlBtns.vue': stub('window-buttons'),
    '../Toolbar/ControlBtns.vue': stub('window-buttons'),
  }).default, { onAboutToHide: value => { told.push(value) } }, app => { app.component('SvgIcon', stub('svg-icon').default) })
  t.after(unmount)
  const button = root.find(node => node.label == 'player__hide_detail_tip')
  button.fire('mouseenter')
  button.fire('mouseleave')
  assert.deepEqual(told, [true, false])
})

test('a now playing page that is taken away without its way out covers nothing any more', async t => {
  const { state, slide, unmount } = mountPage(t)
  await slide('onAfterEnter')
  assert.equal(state.isPlayerDetailCovering.value, true)
  unmount()
  assert.equal(state.isPlayerDetailCovering.value, false)
})

test('the now playing page has round corners of its own only while it slides: at its place they are those of the window', async t => {
  const { 'border-radius': moving } = await readStyle(pagePath, '.container')
  const { 'border-radius': still } = await readStyle(pagePath, ':global(#container.covered) .container')
  assert.ok(parseFloat(moving) > 0)
  assert.equal(still, '0')

  // A class of the page itself would stay while it slides out: Vue does not change what it has taken away.
  const { slide, page } = mountPage(t)
  const names = page().props.class
  await slide('onAfterEnter')
  assert.equal(page().props.class, names)
})

test('nothing is drawn of the pages below the now playing page', async t => {
  const state = createPlayerState()
  const { document } = global
  t.after(() => { global.document = document })
  global.document = { getElementById: () => ({ style: {} }) }
  const { root, unmount } = mountNodes(loadVueSfc(path.join(renderer, 'App.vue'), {
    '@common/utils/vueTools': vue,
    '@common/utils/backgroundTransparency': { getLayoutBackgroundOpacity: () => 1, normalizeBackgroundTransparency: value => value },
    '@renderer/core/useApp': { __esModule: true, default() {} },
    '@renderer/store/setting': { appSetting: {} },
    '@renderer/store/player/state': state,
    '@renderer/store/player/action': { setShowPlayQueue() {} },
    '@renderer/components/common/PerformanceNotices.vue': stub('notices'),
  }).default, {}, app => {
    for (const name of ['Aside', 'Toolbar', 'View', 'PlayQueue', 'PlayBar', 'PactModal', 'SyncModeModal', 'SyncAuthCodeModal', 'PlayDetail', 'PartyModal']) {
      app.component(`Layout${name}`, stub(name).default)
    }
  })
  t.after(unmount)
  const container = root.children[0]
  assert.ok(!container.hasClass('covered'))
  state.isPlayerDetailCovering.value = true
  await nextTick()
  assert.ok(container.hasClass('covered'))

  // Nothing else, so that they keep their size. With content-visibility a list could read a height of 0 after the
  // window had another size for a moment. A song that was added or removed then left it with a single row.
  for (const id of ['#left', '#right', '#player']) {
    assert.deepEqual(await readStyle('App.vue', `#container.covered > ${id}`), { visibility: 'hidden' }, id)
  }
})

test('no part of a page calls itself visible: it would be drawn below the now playing page, which then needs a layer of its own', () => {
  const files = fs.readdirSync(renderer, { recursive: true }).filter(file => file.endsWith('.vue') && !file.includes('PlayDetail'))
  assert.ok(files.length > 100)
  assert.deepEqual(files.filter(file => /[\s;{]visibility:\s*visible/.test(fs.readFileSync(path.join(renderer, file), 'utf8'))), [])
})

test('a line of lyrics that was sung fades on the page: with a transition of its opacity it would get a layer of its own', async() => {
  const file = 'components/layout/PlayDetail/LyricPlayer.vue'
  const line = await readStyle(file, '.lyric :global .line-content')
  assert.equal(line.opacity, 'var(--pd-lrc-fade)')
  assert.deepEqual(line['transition-property'].split(', '), ['padding', '--pd-lrc-fade'])
  // Only a number that the browser knows as one can have a transition.
  assert.deepEqual(await readStyle(file, '@property --pd-lrc-fade'), { syntax: "'<number>'", inherits: 'false', 'initial-value': '1' })
  assert.equal((await readStyle(file, '.lyric :global .line-content.font-mode.played:not(.active)'))['--pd-lrc-fade'], '0.72')
})

const lyricsPath = 'components/layout/PlayDetail/LyricPlayer.vue'
/** The lyrics of the now playing page, and what they tell the player of the lyrics. */
const mountLyrics = t => {
  const { window } = global
  global.window = { app_event: { on() {}, off() {} } }
  const isShowLrcSelectContent = ref(false)
  const told = []
  let getStage
  const core = load(path.join(renderer, 'core/lyric.ts'), mocksOf({
    '@common/utils/lyric-font-player': {
      __esModule: true,
      default: class {
        setStage(value) { getStage = value }
        refresh() { told.push('refresh') }
      },
    },
  }))
  core.init()
  const { root, unmount } = mountNodes(loadVueSfc(path.join(renderer, lyricsPath), {
    vue: { ...vue, Transition: (_, { slots }) => slots.default?.() },
    '@common/utils/vueTools': vue,
    '@common/utils/electron': {},
    '@renderer/store': { isFullscreen: ref(false) },
    '@renderer/store/setting': { appSetting: { 'playDetail.style.fontSize': 100 } },
    '@renderer/store/player/lyric': { lyric: reactive({ lines: [], line: 0 }) },
    '@renderer/store/player/playProgress': { playProgress: {} },
    '@renderer/store/player/state': { ...createPlayerState(), isPlay: ref(true), isShowLrcSelectContent },
    '@renderer/store/player/action': {},
    '@renderer/core/lyric': core,
    '@renderer/utils/compositions/useLyric': {
      __esModule: true,
      default() {
        vue.onMounted(() => { told.push('lines') })
        return { dom_lyric: ref(null), dom_lyric_text: ref(null), isMsDown: ref(false), isStopScroll: ref(false) }
      },
    },
    './useSelectAllLrc': { __esModule: true, default: () => ref(null) },
    './components/LyricMenu.vue': stub('menu'),
  }).default, {})
  t.after(() => {
    unmount()
    global.window = window
  })
  return { root, isShowLrcSelectContent, told, getStage: () => getStage() }
}

test('the copies of the line that is sung are beside the lyrics: below their mask each would need pictures of the size of the page', async t => {
  const { root, getStage } = mountLyrics(t)
  const stage = root.find(node => node.hasClass('stage'))
  stage.rect = { top: 100, height: 500 }
  // Beside them they only look the same where the mask lets everything through.
  const [from, to] = /#000 (\d+)%, #000 (\d+)%/.exec((await readStyle(lyricsPath, '.lyric'))['-webkit-mask-image']).slice(1)
  assert.deepEqual(getStage(), { element: stage, top: 100 + 5 * from, bottom: 100 + 5 * to })
  assert.equal(stage.parent.hasClass('right'), true)
  assert.deepEqual(await readStyle(lyricsPath, '.stage'), { position: 'absolute', inset: '0', 'pointer-events': 'none' })
})

test('the now playing page gets the line as it is when it opens, and again when the text to select takes the place of the lyrics', async t => {
  const { told, isShowLrcSelectContent, getStage } = mountLyrics(t)
  assert.deepEqual(told, ['lines', 'refresh'])
  isShowLrcSelectContent.value = true
  assert.equal(getStage(), null)
  await nextTick()
  assert.equal(told.length, 3)
  isShowLrcSelectContent.value = false
  assert.ok(getStage())
  await nextTick()
  assert.equal(told.length, 4)
})
