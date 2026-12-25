const path = require('node:path')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')
const FakeX11Window = require('./fake-x11-window')

const mainPath = path.join(__dirname, '../../src/main/modules/winMain/main.ts')
const utilsPath = path.join(__dirname, '../../src/main/modules/winMain/utils.ts')
const configPath = path.join(__dirname, '../../src/common/config.ts')
const memoryPath = path.join(__dirname, '../../src/main/services/hiddenWindowMemory.ts')

/** The area that two rectangles share. */
const getOverlap = (a, b) => (
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
)

/**
 * Load winMain/main.ts with a fake Electron window. `window.log` has what happened to the window in
 * order, each entry with the size it had at that moment; `events` has what the rest of the app was told.
 * Electron opens the window at `opened`, and `displays` are the screens, all at the same `scale`.
 */
module.exports = ({
  hidden = false,
  isLinux = true,
  fullscreen = false,
  dt = true,
  sizeId = 0,
  isWorkAreaOutdated = false,
  scale = 1,
  opened = { x: 0, y: 0, width: 800, height: 600 },
  display = { bounds: opened, workArea: opened },
  displays = [display],
} = {}) => {
  const windows = []
  const events = []
  const getDisplayMatching = rect => displays.reduce((best, item) => (
    getOverlap(item.bounds, rect) > getOverlap(best.bounds, rect) ? item : best
  ))
  class FakeWindow extends FakeX11Window {
    constructor(options) {
      super({ opened, scale, getScreen: rect => getDisplayMatching(rect).bounds, isLinux })
      this.options = options
      this.listeners = new Map()
      this.size = 'full'
      this.log = []
      this.webContents = {
        isDestroyed: () => false,
        invalidate() {},
        debugger: { isAttached: () => true, sendCommand: async() => { this.record('trim') } },
        executeJavaScript: async() => { this.record('driver cache') },
      }
      windows.push(this)
      // In this order, as Electron does it.
      if (options.fullscreen) this.setFullScreen(true)
      this.setResizable(options.resizable)
    }

    record(name) { this.log.push(`${name} (${this.size})`) }

    on(name, listener) {
      let listeners = this.listeners.get(name)
      if (!listeners) this.listeners.set(name, listeners = [])
      listeners.push(listener)
    }

    once(name, listener) {
      const wrapped = (...args) => {
        this.listeners.set(name, this.listeners.get(name).filter(item => item != wrapped))
        listener(...args)
      }
      this.on(name, wrapped)
    }

    emit(name, ...args) {
      for (const listener of [...(this.listeners.get(name) ?? [])]) listener(...args)
    }

    async loadURL() {
      // First paint lands while the page is still loading.
      this.emit('ready-to-show')
      await new Promise(resolve => setImmediate(resolve))
    }

    isDestroyed() { return false }
    isMinimized() { return false }
    setPosition(x, y) { super.setPosition(x, y); this.record(`move to ${x},${y}`) }
    getNativeWindowHandle() { return Buffer.from([1, 0, 0, 0, 0, 0, 0, 0]) }
    show() {
      super.show()
      this.showCalls = (this.showCalls ?? 0) + 1
      this.record('show')
      this.emit('show')
    }

    showInactive() { this.visible = true; this.record('show inactive'); this.emit('show') }
    hide() { super.hide(); this.record('hide'); this.emit('hide') }
    focus() { this.record('focus') }
    minimize() { this.record('minimize') }
    close() {}
    setProgressBar() {}
    setThumbarButtons() {}
  }
  global.envParams = { cmdParams: { dt, hidden } }
  global.lx = {
    sessionRegistry: {
      register: () => ({ ready: Promise.resolve(), unregister() {} }),
    },
    appSetting: { 'common.windowSizeId': sizeId, 'common.startInFullscreen': fullscreen, 'tray.enable': true },
    isSkipTrayQuit: false,
    theme: { shouldUseDarkColors: false, theme: { colors: { '--color-primary-light-1000': '#fff' } } },
    event_app: {
      main_window_created() { events.push('created') },
      main_window_ready_to_show() { events.push('ready_to_show') },
      main_window_show() { events.push('show') },
      main_window_hide() { events.push('hide') },
      main_window_close() {},
      main_window_focus() {},
      main_window_blur() {},
    },
  }
  const electron = {
    app: { quit() {} },
    BrowserWindow: FakeWindow,
    dialog: {},
    screen: { getDisplayMatching },
    session: { fromPartition: () => ({}) },
  }
  const main = loadTsModule(mainPath, {
    electron,
    'node:path': { join: (...parts) => parts.join('/') },
    './utils': {
      ...loadTsModule(utilsPath, { electron, '@common/config': loadTsModule(configPath) }),
      createTaskBarButtons() {},
    },
    '@common/utils': { getPlatform: () => isLinux ? 'linux' : 'win32', isLinux, isWin: !isLinux, log: { warn() {} } },
    '@main/utils': { getProxy: () => null, openDevTools() {} },
    '@main/utils/sessionProxy': { configureSessionProxy: async() => {} },
    '@main/utils/x11WindowState': {
      isX11WorkAreaOutdated: async() => {
        if (!isLinux) throw new Error('there is no X11 here')
        return isWorkAreaOutdated
      },
      shrinkX11Window: async() => {
        const [window] = windows
        window.size = 'one pixel'
        return async() => { window.size = 'full'; return true }
      },
    },
    '@common/mainIpc': { mainSend() {} },
    './rendererEvent': { sendFocus() {}, sendTaskbarButtonClick() {} },
    '@common/utils/electron': { encodePath: value => value },
    '@main/services/hiddenWindowMemory': loadTsModule(memoryPath),
  })
  return { main, windows, events }
}
