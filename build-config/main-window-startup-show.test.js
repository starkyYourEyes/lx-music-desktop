const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const mainPath = path.join(__dirname, '../src/main/modules/winMain/main.ts')

// In the packaged app the renderer paints its first frame (ready-to-show) well before the page
// finishes loading (did-finish-load, which resolves loadURL). A listener attached only after
// `await loadURL()` misses the event and the window never shows until the tray is clicked.
const loadMain = ({ hidden = false } = {}) => {
  const windows = []
  const events = []
  class FakeWindow {
    constructor(options) {
      this.options = options
      this.listeners = new Map()
      this.visible = false
      this.webContents = { isDestroyed: () => false }
      windows.push(this)
    }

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
    isVisible() { return this.visible }
    isMinimized() { return false }
    show() { this.visible = true; this.showCalls = (this.showCalls ?? 0) + 1; this.emit('show') }
    hide() { this.visible = false; this.emit('hide') }
    focus() {}
    close() {}
    setProgressBar() {}
    setThumbarButtons() {}
  }
  global.envParams = { cmdParams: { dt: true, hidden } }
  global.lx = {
    sessionRegistry: {
      register: () => ({ ready: Promise.resolve(), unregister() {} }),
    },
    appSetting: { 'common.windowSizeId': 0, 'common.startInFullscreen': false, 'tray.enable': true },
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
  const main = loadTsModule(mainPath, {
    electron: { app: { quit() {} }, BrowserWindow: FakeWindow, dialog: {}, session: { fromPartition: () => ({}) } },
    'node:path': { join: (...parts) => parts.join('/') },
    './utils': { createTaskBarButtons() {}, getWindowSizeInfo: () => ({ width: 800, height: 600 }) },
    '@common/utils': { getPlatform: () => 'linux', isLinux: true, isWin: false, log: { warn() {} } },
    '@main/utils': { getProxy: () => null, openDevTools() {} },
    '@main/utils/sessionProxy': { configureSessionProxy: async() => {} },
    '@common/mainIpc': { mainSend() {} },
    './rendererEvent': { sendFocus() {}, sendTaskbarButtonClick() {} },
    '@common/utils/electron': { encodePath: value => value },
    '@main/services/hiddenWindowMemory': { createHiddenWindowMemoryTrimmer: () => ({ hidden() {}, shown() {}, dispose() {} }) },
  })
  return { main, windows, events }
}

test('main window shows when ready-to-show fires before loadURL resolves', async() => {
  const { main, windows, events } = loadMain()
  await main.createWindow()
  assert.equal(windows.length, 1)
  assert.equal(windows[0].showCalls, 1)
  assert.equal(windows[0].visible, true)
  assert.ok(events.includes('ready_to_show'))
})

test('main window started with -hidden stays in the tray even when ready-to-show fires early', async() => {
  const { main, windows, events } = loadMain({ hidden: true })
  await main.createWindow()
  assert.equal(windows[0].showCalls, undefined)
  assert.equal(windows[0].visible, false)
  assert.ok(events.includes('ready_to_show'))
})
