const assert = require('node:assert/strict')
const test = require('node:test')
const { EventEmitter } = require('node:events')
const load = require('../../scripts/test-utils/load-ts-module')

// What the lyric window did to its taskbar entry on Linux.
const taskbar = []
const x11WindowState = {
  isWorkAreaOutdated: false,
  isX11WorkAreaOutdated: async() => x11WindowState.isWorkAreaOutdated,
  openX11TaskbarState: async window => {
    taskbar.push(`open 0x${window.toString(16)}`)
    return { apply: async skip => { taskbar.push(skip ? 'no entry' : 'entry') }, close: () => { taskbar.push('close') } }
  },
}
const takeTaskbar = async() => {
  await new Promise(resolve => setImmediate(resolve))
  return taskbar.splice(0)
}

const harness = (mode, visible = true) => {
  const windows = []
  // Who has the keyboard focus. show() takes it from any other app; blur() does not give it back:
  // Windows hands it to the next window down, X11 leaves it and only lowers the window.
  const desktop = { focus: 'another app' }
  class Window extends EventEmitter {
    constructor() { super(); windows.push(this) }
    async loadURL() {}
    show() { this.visible = true; desktop.focus = 'lyrics' }
    showInactive() { this.visible = true }
    focus() { desktop.focus = 'lyrics' }
    blur() { desktop.focus = 'next window down' }
    hide() { this.visible = false }
    isVisible() { return !!this.visible }
    isDestroyed() { return !!this.destroyed }
    destroy() { this.destroyed = true; this.emit('closed') }
    close() { this.destroy() }
  }
  global.envParams = { workAreaSize: { width: 1000, height: 1000 } }
  global.lx = { appSetting: { 'performance.features.desktopLyric': mode, 'desktopLyric.enable': visible, 'desktopLyric.width': 600, 'desktopLyric.height': 100 }, theme: {}, event_app: { update_config() {}, desktop_lyric_window_created() {} } }
  const main = load('src/main/modules/winLyric/main.ts', {
    electron: { BrowserWindow: Window },
    '@common/utils': { debounce: fn => fn, getPlatform: () => 'win32' },
    './utils': { initWindowSize: () => ({ x: 0, y: 0, width: 600, height: 100 }) },
    './places': {},
    '@common/mainIpc': {},
    '@common/utils/electron': {},
    '@common/performance/featurePolicy': { getFeatureMode: (settings, id) => settings[`performance.features.${id}`] },
    '@main/services/optionalResources': { reportOptionalResourceState() {}, registerOptionalResourcePreparation() {} },
    '@main/utils/x11WindowState': x11WindowState,
  })
  return { main, windows, desktop, update(mode, visible) { global.lx.appSetting['performance.features.desktopLyric'] = mode; global.lx.appSetting['desktopLyric.enable'] = visible; main.applyDesktopLyricPolicy() } }
}

test('off lyric policy blocks direct creation while preserving display preference', () => {
  const h = harness('off')
  h.main.createWindow()
  assert.equal(h.windows.length, 0)
  assert.equal(global.lx.appSetting['desktopLyric.enable'], true)
})

test('resident lyrics prewarm hidden, reuse on show, and off destroys without changing preference', () => {
  const h = harness('resident', false)
  h.main.applyDesktopLyricPolicy()
  assert.equal(h.windows.length, 1)
  h.windows[0].emit('ready-to-show')
  assert.equal(h.windows[0].isVisible(), false)
  h.update('resident', true)
  assert.equal(h.windows[0].isVisible(), true)
  assert.equal(h.windows.length, 1)
  h.update('off', true)
  assert.equal(h.windows[0].isDestroyed(), true)
  assert.equal(global.lx.appSetting['desktopLyric.enable'], true)
})

test('on-demand hidden lyrics release; late ready event after off cannot reopen them', () => {
  const h = harness('onDemand')
  h.main.applyDesktopLyricPolicy()
  h.update('off', true)
  h.windows[0].emit('ready-to-show')
  assert.equal(h.main.isExistWindow(), false)
  h.update('onDemand', true)
  h.windows[1].emit('ready-to-show')
  h.update('onDemand', false)
  assert.equal(h.windows[1].isDestroyed(), true)
})

test('lyrics that appear at start leave the keyboard focus with the app in use', () => {
  const { main, windows, desktop } = harness('onDemand')
  main.applyDesktopLyricPolicy()
  windows[0].emit('ready-to-show')
  assert.equal(windows[0].isVisible(), true)
  assert.equal(desktop.focus, 'another app')
})

test('turning lyrics off and on again leaves the keyboard focus with the app in use', () => {
  const { main, windows, desktop, update } = harness('resident')
  main.applyDesktopLyricPolicy()
  windows[0].emit('ready-to-show')
  desktop.focus = 'another app'
  update('resident', false)
  update('resident', true)
  assert.equal(windows[0].isVisible(), true)
  assert.equal(desktop.focus, 'another app')
})

test('lyrics that stay on screen while the main window enters or leaves full screen leave it the keyboard focus', () => {
  const { main, windows, desktop } = harness('onDemand')
  main.applyDesktopLyricPolicy()
  windows[0].emit('ready-to-show')
  desktop.focus = 'main window'
  main.applyDesktopLyricPolicy(true)
  main.applyDesktopLyricPolicy(false)
  assert.equal(windows[0].isVisible(), true)
  assert.equal(desktop.focus, 'main window')
})

test('screen size is captured even when Electron was ready before app listeners were registered', async() => {
  // bootstrap.ts awaits storage migrations before importing application.ts, so 'ready' has
  // usually fired already. Without a screen size, desktop lyric createWindow() returns silently.
  const app = new EventEmitter()
  app.whenReady = async() => {}
  app.isReady = () => true
  const screen = new EventEmitter()
  screen.getPrimaryDisplay = () => ({ workAreaSize: { width: 1920, height: 1040 }, size: { width: 1920, height: 1080 } })
  const nativeTheme = new EventEmitter()
  nativeTheme.addListener = nativeTheme.on
  const stub = new Proxy(() => stub, { get: (target, key) => key == '__esModule' ? false : stub })
  const mocks = new Proxy({ electron: { app, screen, nativeTheme, shell: {} } }, {
    getOwnPropertyDescriptor: (target, request) => Object.getOwnPropertyDescriptor(target, request) ??
      (request.startsWith('node:') ? undefined : { value: stub, configurable: true, enumerable: true }),
    get: (target, request) => target[request] ?? stub,
  })
  global.envParams = {}
  global.lx = { event_app: new EventEmitter(), appSetting: {} }
  const { listenerAppEvent } = load('src/main/app.ts', mocks)
  listenerAppEvent(() => {})
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(global.envParams.workAreaSize, { width: 1920, height: 1040 })
  assert.deepEqual(global.envParams.screenSize, { width: 1920, height: 1080 })
  assert.equal(screen.listenerCount('display-metrics-changed'), 1)
})

// Under fractional scaling Electron hands back a window a few pixels off what was asked for,
// like the 1.59375 XWayland primary display: setBounds(450 wide) reads back 455, and x moves 1px left.
const roundingHarness = (y = 1091, {
  height = 61,
  bounds = { x: 0, y: 0, width: 2048, height: 1152 },
  workArea = { x: 0, y: 45, width: 2048, height: 1107 },
  isWorkAreaOutdated = false,
  platform = 'linux',
  place = null,
  debounce = fn => fn,
} = {}) => {
  const windows = []
  const screen = new EventEmitter()
  screen.scaleFactor = 1
  screen.getDisplayMatching = () => ({ bounds, workArea, scaleFactor: screen.scaleFactor })
  x11WindowState.isWorkAreaOutdated = isWorkAreaOutdated
  class Window extends EventEmitter {
    constructor(options) {
      super()
      this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height }
      windows.push(this)
    }

    async loadURL() {}
    show() {}
    hide() {}
    blur() {}
    isDestroyed() { return false }
    destroy() { this.emit('closed') }
    getBounds() { return { ...this.bounds } }
    getNativeWindowHandle() { const handle = Buffer.alloc(4); handle.writeUInt32LE(0x1e00013); return handle }
    isVisible() { return true }
    setSkipTaskbar() {}
    setBounds({ x, y, width, height }) {
      this.bounds = { x: x - 1, y, width: width + 3, height: height + 2 }
      this.emit('resize')
    }
  }
  const saved = []
  global.envParams = { workAreaSize: { width: 2048, height: 1152 } }
  global.lx = {
    appSetting: { 'performance.features.desktopLyric': 'onDemand', 'desktopLyric.enable': true, 'desktopLyric.width': 450, 'desktopLyric.height': height, 'desktopLyric.x': 1598, 'desktopLyric.y': y },
    theme: {},
    event_app: { update_config(config) { saved.push(config) }, desktop_lyric_window_created() {} },
  }
  const mocks = {
    electron: { BrowserWindow: Window, screen },
    '@common/utils': { debounce, getPlatform: () => platform, isLinux: platform == 'linux', isWin: platform == 'windows' },
    '@common/mainIpc': {},
    '@common/utils/electron': {},
    '@common/performance/featurePolicy': { getFeatureMode: (settings, id) => settings[`performance.features.${id}`] },
    '@main/services/optionalResources': { reportOptionalResourceState() {}, registerOptionalResourcePreparation() {} },
    '@main/utils/x11WindowState': x11WindowState,
    './places': { switchPlace: () => place },
  }
  mocks['./utils'] = load('src/main/modules/winLyric/utils.ts', mocks)
  const main = load('src/main/modules/winLyric/main.ts', mocks)
  main.createWindow()
  const [win] = windows
  // A line that takes two rows makes the page ask for more height. Returns the top and the bottom.
  const grow = by => {
    main.updateBounds({ height: height += by })
    const bounds = win.getBounds()
    return [bounds.y, bounds.y + bounds.height - 2]
  }
  return { main, win, saved, screen, grow }
}

test('repeated renderer bounds requests do not grow the lyric window under fractional scaling', () => {
  const { main, win, saved } = roundingHarness()
  for (let i = 0; i < 200; i++) {
    main.updateBounds({ height: i % 2 ? 61 : 91 })
    main.updateBounds({ x: i % 3 ? 0 : 2, y: 0, w: 0, h: 0 })
  }
  assert.ok(win.getBounds().width <= 450 + 3, `width drifted to ${win.getBounds().width}`)
  assert.equal(saved.at(-1)['desktopLyric.width'], 450)
})

test('a resize the renderer asks for still changes the lyric window width', () => {
  const { main, win } = roundingHarness()
  main.updateBounds({ x: 0, y: 0, w: 40, h: 0 })
  assert.equal(win.getBounds().width, 450 + 40 + 3)
})

test('on Windows, where the lyric window has edges to pull, the size it is given that way is kept', () => {
  const { main, win, saved } = roundingHarness(500, { platform: 'windows' })
  win.emit('will-resize')
  win.bounds = { ...win.bounds, width: 700, height: 200 }
  win.emit('resize')
  main.updateBounds({ x: 0, y: 40, w: 0, h: 0 })
  const { 'desktopLyric.width': width, 'desktopLyric.height': height } = saved.at(-1)
  assert.deepEqual([width, height], [700, 200])
})

test('on Windows lyrics keep their size when they are dragged to a screen with another scale, and back', () => {
  for (const isUpright of [false, true]) {
    const { main, win, saved } = roundingHarness(500, { platform: 'windows' })
    global.lx.appSetting['desktopLyric.direction'] = isUpright ? 'vertical' : 'horizontal'
    // The second screen begins there, in pixels. It is at 150%, the first one at 100%.
    const border = 1920
    let scale = 1
    let pixels = { x: 1400, y: 500, width: 450, height: 61 }
    const toUnits = x => scale == 1 ? x : border + (x - border) / scale
    const toPixels = x => scale == 1 ? x : border + (x - border) * scale
    win.getBounds = () => {
      const [x, y] = [Math.floor(toUnits(pixels.x)), Math.floor(pixels.y / scale)]
      return { x, y, width: Math.ceil(toUnits(pixels.x + pixels.width)) - x, height: Math.ceil((pixels.y + pixels.height) / scale) - y }
    }
    win.setBounds = ({ x, y, width, height }) => {
      const [left, top] = [Math.floor(toPixels(x)), Math.floor(y * scale)]
      pixels = { x: left, y: top, width: Math.ceil(toPixels(x + width)) - left, height: Math.ceil((y + height) * scale) - top }
      const last = scale
      scale = pixels.x + pixels.width / 2 < border ? 1 : 1.5
      win.emit('move')
      if (scale == last) return
      // Only now Windows gives the window the size that belongs to this screen.
      pixels = { ...pixels, width: Math.round(pixels.width * scale / last), height: Math.round(pixels.height * scale / last) }
      win.emit('resize')
    }
    // Held near its right end, it goes back and forth between the screens on the way.
    const grip = 420
    const [start, end] = [pixels.x + grip, 3000]
    const drag = pointer => { main.updateBounds({ x: Math.floor((pointer - pixels.x) / scale) - grip, y: 0, w: 0, h: 0 }) }
    for (let pointer = start; pointer < end; pointer += 2) drag(pointer)
    assert.equal(scale, 1.5)
    for (let pointer = end; pointer > start; pointer -= 2) drag(pointer)
    assert.equal(scale, 1)
    const { 'desktopLyric.width': width, 'desktopLyric.height': height } = saved.at(-1)
    assert.deepEqual([width, height], [450, 61])
  }
})

test('only on Linux lyrics have a place of their own for each arrangement of the screens', () => {
  const place = { x: 100, y: 200, width: 450, height: 61 }
  for (const platform of ['linux', 'windows', 'mac']) {
    const { main, win, saved } = roundingHarness(500, { platform, place })
    const isAt = (x, y) => {
      const { 'desktopLyric.x': savedX, 'desktopLyric.y': savedY } = saved.at(-1)
      assert.deepEqual([savedX, savedY], platform == 'linux' ? [100, 200] : [x, y], platform)
    }
    isAt(1598, 500)
    // Something else moves it.
    win.bounds = { ...win.bounds, x: 1000, y: 700, width: 450, height: 61 }
    main.updateBounds({ height: 61 })
    isAt(1000, 700)
  }
})

test('only on Linux, and only once, another size is asked for first when the scale has changed', () => {
  for (const platform of ['linux', 'windows', 'mac']) {
    const { main, win, screen } = roundingHarness(500, { platform })
    const heights = []
    const { setBounds } = win
    win.setBounds = bounds => {
      heights.push(bounds.height)
      setBounds.call(win, bounds)
    }
    const move = () => { main.updateBounds({ x: 10, y: 0, w: 0, h: 0 }) }
    move()
    screen.scaleFactor = 2
    move()
    move()
    assert.deepEqual(heights, platform == 'linux' ? [61, 58, 61, 61] : [61, 61, 61], platform)
  }
})

test('a height that had to wait is saved also where the window tells of it at once, as on macOS', () => {
  const waiting = new Map()
  const { main, win, saved } = roundingHarness(500, { platform: 'mac', debounce: fn => (...args) => { waiting.set(fn, args) } })
  win.bounds = { ...win.bounds, x: 1000, y: 700, width: 450, height: 61 }
  main.updateBounds({ height: 92 })
  while (waiting.size) {
    const [[fn, args]] = waiting
    waiting.delete(fn)
    fn(...args)
  }
  assert.equal(win.bounds.height, 92 + 2)
  assert.equal(saved.at(-1)['desktopLyric.height'], 92)
})

test('auto-height keeps the lyric window vertically centred as lines come and go', () => {
  const { main, win } = roundingHarness(500)
  const centre = 500 + 61 / 2
  const heights = [92, 61, 123, 61, 92, 154, 61]
  for (let round = 0; round < 50; round++) {
    for (const h of heights) {
      main.updateBounds({ height: h })
      const requested = win.getBounds().height - 2
      // Odd height changes cannot centre exactly; they must stay within a pixel and never drift.
      assert.ok(Math.abs(win.getBounds().y + requested / 2 - centre) <= 1, `centre moved to ${win.getBounds().y + requested / 2}`)
    }
  }
})

test('moving the lyric window sets a new centre for auto-height', () => {
  const { main, win } = roundingHarness(500)
  main.updateBounds({ x: 0, y: -200, w: 0, h: 0 })
  main.updateBounds({ height: 121 })
  const requested = win.getBounds().height - 2
  assert.equal(win.getBounds().y + requested / 2, 500 - 200 + 61 / 2)
})

test('auto-height at the bottom of the screen grows upward on screen and returns when lines shrink', () => {
  // The default position sits on the work area's bottom edge (45 + 1107 = 1152).
  const { main, win } = roundingHarness(1091)
  const resize = height => main.updateBounds({ height })
  resize(123)
  assert.equal(win.getBounds().y + win.getBounds().height - 2, 1152)
  const centre = () => win.getBounds().y + (win.getBounds().height - 2) / 2
  resize(61)
  assert.equal(centre(), 1091 + 61 / 2)
  for (let i = 0; i < 20; i++) { resize(92); resize(61) }
  assert.equal(centre(), 1091 + 61 / 2)
})

test('lyrics with two rows at the edge of the screen are saved with their centre in the middle, on every system', () => {
  for (const platform of ['linux', 'windows', 'mac']) {
    const { saved, grow } = roundingHarness(1152 - 38, { height: 38, platform })
    assert.deepEqual(grow(31), [1083, 1152], platform)
    const { 'desktopLyric.y': y, 'desktopLyric.height': height } = saved.at(-1)
    assert.deepEqual([y, height], [1114, 38], platform)
  }
})

test('lyrics that had two rows elsewhere are saved with their centre in the middle as soon as they are at the edge', () => {
  const { win, saved } = roundingHarness(500, { height: 69, place: { x: 100, y: 1114, width: 450, height: 38 } })
  const { y, height } = win.getBounds()
  assert.deepEqual([y, height - 2], [1083, 69])
  assert.equal(saved.length, 1)
  assert.deepEqual([saved[0]['desktopLyric.y'], saved[0]['desktopLyric.height']], [1114, 38])
})

test('lyrics with two rows get a new centre when they are moved off the edge of the screen, or well beyond it, or get another height', () => {
  for (const [x, y, h, place] of [
    [0, -200, 0, [883 + 34 - 19, 883 + 34 + 19]],
    [10, -5, 0, [1078 + 34 - 19, 1078 + 34 + 19]],
    [0, 9, 0, [1092 + 34 - 19, 1092 + 34 + 19]],
    [0, 0, -9, [1083 + 30 - 19, 1083 + 30 + 19]],
  ]) {
    const { main, grow } = roundingHarness(1152 - 38, { height: 38 })
    assert.deepEqual(grow(31), [1083, 1152])
    main.updateBounds({ x, y, w: 0, h })
    assert.deepEqual(grow(-31), place)
  }
})

test('lyrics that reach a little beyond the edge of the screen stay there when they are asked for the height that they have', () => {
  for (const [y, height] of [[1152 - 34, 38], [1152 - 65, 69], [-4, 38]]) {
    const { main, win } = roundingHarness(y, { height })
    for (let i = 0; i < 2; i++) {
      main.updateBounds({ height })
      assert.equal(win.getBounds().y, y)
    }
  }
})

test('on Windows, where lyrics are put back when something else moves them, those at the edge keep both rows', () => {
  const { win, saved, grow } = roundingHarness(1152 - 38, { height: 38, platform: 'windows' })
  grow(31)
  Object.assign(global.lx.appSetting, saved.at(-1))
  const bounds = win.getBounds()
  win.bounds = { ...bounds, y: 500 }
  win.emit('move')
  assert.deepEqual(win.getBounds(), bounds)
})

test('lyrics put on the taskbar stay there when their height changes', () => {
  const { grow } = roundingHarness(1109, { height: 38, workArea: { x: 0, y: 0, width: 2048, height: 1104 } })
  assert.deepEqual(grow(31), [1083, 1152])
  assert.deepEqual(grow(-31), [1109, 1147])
})

test('lyrics put partly off the screen are not pulled back when their height changes', () => {
  const { grow } = roundingHarness(1130, { height: 38 })
  assert.deepEqual(grow(32), [1114, 1184])
  assert.deepEqual(grow(-32), [1130, 1168])
})

test('lyrics that the window manager moved against a panel keep off it as they grow', () => {
  const { win, grow } = roundingHarness(500, { height: 38, workArea: { x: 0, y: 0, width: 2048, height: 1108 } })
  // Dragged onto the panel, so it was put back above it: 1070 + 38 = 1108, and 2 more read back.
  win.bounds = { ...win.bounds, y: 1070, height: 40 }
  assert.deepEqual(grow(31), [1039, 1108])
})

test('a height below the least one that the window can have does not move its middle', () => {
  const { grow } = roundingHarness(500, { height: 38 })
  assert.deepEqual(grow(-10), [500, 538])
  assert.deepEqual(grow(-10), [500, 538])
})

// Read from KWin with a 4K screen at scale 2 beside a laptop at scale 1.6. No panel reserves space.
const outdated = { height: 38, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 922 } }

test('lyrics take no notice of an outdated work area', async() => {
  const { grow } = roundingHarness(880, { ...outdated, isWorkAreaOutdated: true })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(grow(32), [864, 934])
  assert.deepEqual(grow(-32), [880, 918])
})

test('a screen that is connected or removed while lyrics are shown can change whether the work area is outdated', async() => {
  const { main, screen, grow } = roundingHarness(880, outdated)
  const change = async isWorkAreaOutdated => {
    x11WindowState.isWorkAreaOutdated = isWorkAreaOutdated
    screen.emit('display-metrics-changed')
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.deepEqual(grow(32), [852, 922])
  await change(true)
  assert.deepEqual(grow(-32), [880, 918])
  assert.deepEqual(grow(32), [864, 934])
  await change(false)
  assert.deepEqual(grow(-32), [880, 918])
  assert.deepEqual(grow(32), [852, 922])
  main.closeWindow()
  assert.deepEqual(screen.eventNames(), [])
})

test('on Linux the lyric window leaves the taskbar each time it is shown, and follows the setting', async() => {
  await takeTaskbar()
  const { main, win } = roundingHarness()
  // Connecting takes longer than a taskbar needs to notice a new window, so that comes first.
  assert.deepEqual(await takeTaskbar(), ['open 0x1e00013'])
  win.emit('show')
  assert.deepEqual(await takeTaskbar(), ['no entry'])
  global.lx.appSetting['desktopLyric.isShowTaskbar'] = true
  main.setSkipTaskbar(false)
  assert.deepEqual(await takeTaskbar(), ['entry'])
  global.lx.appSetting['desktopLyric.isShowTaskbar'] = false
  win.emit('show')
  assert.deepEqual(await takeTaskbar(), ['no entry'])
  main.closeWindow()
  assert.deepEqual(await takeTaskbar(), ['close'])
})
