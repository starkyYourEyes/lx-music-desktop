const assert = require('node:assert/strict')
const test = require('node:test')
const { EventEmitter } = require('node:events')
const load = require('../../scripts/test-utils/load-ts-module')

let x11Calls = []

const harness = (mode, visible = true) => {
  const windows = []
  class Window extends EventEmitter {
    constructor() { super(); windows.push(this) }
    async loadURL() {}
    show() { this.visible = true }
    hide() { this.visible = false }
    isVisible() { return !!this.visible }
    isDestroyed() { return !!this.destroyed }
    destroy() { this.destroyed = true; this.emit('closed') }
    close() { this.destroy() }
    blur() {}
  }
  global.envParams = { workAreaSize: { width: 1000, height: 1000 } }
  global.lx = { appSetting: { 'performance.features.desktopLyric': mode, 'desktopLyric.enable': visible, 'desktopLyric.width': 600, 'desktopLyric.height': 100 }, theme: {}, event_app: { update_config() {}, desktop_lyric_window_created() {} } }
  const main = load('src/main/modules/winLyric/main.ts', {
    electron: { BrowserWindow: Window },
    '@common/utils': { debounce: fn => fn, getPlatform: () => 'win32' },
    './utils': { initWindowSize: () => ({ x: 0, y: 0, width: 600, height: 100 }) },
    '@common/mainIpc': {},
    '@common/utils/electron': {},
    '@common/performance/featurePolicy': { getFeatureMode: (settings, id) => settings[`performance.features.${id}`] },
    '@main/services/optionalResources': { reportOptionalResourceState() {}, registerOptionalResourcePreparation() {} },
    '@main/utils/x11WindowState': { setX11SkipTaskbar: async(...args) => { x11Calls.push(args); return true } },
  })
  return { main, windows, update(mode, visible) { global.lx.appSetting['performance.features.desktopLyric'] = mode; global.lx.appSetting['desktopLyric.enable'] = visible; main.applyDesktopLyricPolicy() } }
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
const roundingHarness = (y = 1091) => {
  const windows = []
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
    appSetting: { 'performance.features.desktopLyric': 'onDemand', 'desktopLyric.enable': true, 'desktopLyric.width': 450, 'desktopLyric.height': 61, 'desktopLyric.x': 1598, 'desktopLyric.y': y },
    theme: {},
    event_app: { update_config(config) { saved.push(config) }, desktop_lyric_window_created() {} },
  }
  const mocks = {
    electron: { BrowserWindow: Window, screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 45, width: 2048, height: 1107 } }) } },
    '@common/utils': { debounce: fn => fn, getPlatform: () => 'linux', isLinux: true, isWin: false },
    '@common/mainIpc': {},
    '@common/utils/electron': {},
    '@common/performance/featurePolicy': { getFeatureMode: (settings, id) => settings[`performance.features.${id}`] },
    '@main/services/optionalResources': { reportOptionalResourceState() {}, registerOptionalResourcePreparation() {} },
    '@main/utils/x11WindowState': { setX11SkipTaskbar: async(...args) => { x11Calls.push(args); return true } },
  }
  mocks['./utils'] = load('src/main/modules/winLyric/utils.ts', mocks)
  const main = load('src/main/modules/winLyric/main.ts', mocks)
  main.createWindow()
  return { main, win: windows[0], saved }
}

test('repeated renderer bounds requests do not grow the lyric window under fractional scaling', () => {
  const { main, win, saved } = roundingHarness()
  for (let i = 0; i < 200; i++) {
    const inner = win.getBounds()
    const target = i % 2 ? 61 : 91
    // Auto-height and window dragging both send the measured innerWidth back as the new width.
    main.updateBounds({ x: i % 3 ? 0 : 2, y: inner.height - target, w: inner.width, h: target })
  }
  assert.ok(win.getBounds().width <= 450 + 3, `width drifted to ${win.getBounds().width}`)
  assert.equal(saved.at(-1)['desktopLyric.width'], 450)
})

test('a resize the renderer asks for still changes the lyric window width', () => {
  const { main, win } = roundingHarness()
  const inner = win.getBounds()
  main.updateBounds({ x: 0, y: 0, w: inner.width + 40, h: inner.height })
  assert.equal(win.getBounds().width, 450 + 40 + 3)
})

test('auto-height keeps the lyric window vertically centred as lines come and go', () => {
  const { main, win } = roundingHarness(500)
  const centre = 500 + 61 / 2
  const heights = [92, 61, 123, 61, 92, 154, 61]
  for (let round = 0; round < 50; round++) {
    for (const h of heights) {
      const inner = win.getBounds()
      main.updateBounds({ x: 0, y: 0, w: inner.width, h, anchor: 'center' })
      const requested = win.getBounds().height - 2
      // Odd height changes cannot centre exactly; they must stay within a pixel and never drift.
      assert.ok(Math.abs(win.getBounds().y + requested / 2 - centre) <= 1, `centre moved to ${win.getBounds().y + requested / 2}`)
    }
  }
})

test('moving the lyric window sets a new centre for auto-height', () => {
  const { main, win } = roundingHarness(500)
  const inner = win.getBounds()
  main.updateBounds({ x: 0, y: -200, w: inner.width, h: inner.height })
  const moved = win.getBounds()
  main.updateBounds({ x: 0, y: 0, w: moved.width, h: 121, anchor: 'center' })
  const requested = win.getBounds().height - 2
  assert.equal(win.getBounds().y + requested / 2, 500 - 200 + 61 / 2)
})

test('auto-height at the bottom of the screen grows upward on screen and returns when lines shrink', () => {
  // The default position sits on the work area's bottom edge (45 + 1107 = 1152).
  const { main, win } = roundingHarness(1091)
  const resize = h => main.updateBounds({ x: 0, y: 0, w: win.getBounds().width, h, anchor: 'center' })
  resize(123)
  assert.equal(win.getBounds().y + win.getBounds().height - 2, 1152)
  const centre = () => win.getBounds().y + (win.getBounds().height - 2) / 2
  resize(61)
  assert.equal(centre(), 1091 + 61 / 2)
  for (let i = 0; i < 20; i++) { resize(92); resize(61) }
  assert.equal(centre(), 1091 + 61 / 2)
})

test('on Linux the lyric window leaves the taskbar each time it is shown, and follows the setting', () => {
  x11Calls = []
  const { main, win } = roundingHarness()
  win.emit('show')
  assert.deepEqual(x11Calls, [[0x1e00013, true]])
  global.lx.appSetting['desktopLyric.isShowTaskbar'] = true
  main.setSkipTaskbar(false)
  assert.deepEqual(x11Calls.at(-1), [0x1e00013, false])
  global.lx.appSetting['desktopLyric.isShowTaskbar'] = false
  win.emit('show')
  assert.deepEqual(x11Calls.at(-1), [0x1e00013, true])
})
