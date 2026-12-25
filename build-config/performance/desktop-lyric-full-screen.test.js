const assert = require('node:assert/strict')
const test = require('node:test')
const { EventEmitter } = require('node:events')
const load = require('../../scripts/test-utils/load-ts-module')

/** The app with lyrics on the desktop, but not while the main window is in full screen (the default). */
const start = ({ hidden = false, fullscreen = true, tray = true } = {}) => {
  const windows = []
  class LyricWindow extends EventEmitter {
    constructor() { super(); windows.push(this) }
    async loadURL() {
      await null
      this.emit('ready-to-show')
    }

    showInactive() { this.visible = true }
    hide() { this.visible = false }
    isDestroyed() { return !!this.destroyed }
    destroy() { this.visible = false; this.destroyed = true; this.emit('closed') }
  }
  const events = Object.assign(new EventEmitter(), { update_config() {}, desktop_lyric_window_created() {} })
  global.envParams = { cmdParams: { hidden }, workAreaSize: { width: 1000, height: 1000 } }
  global.lx = {
    appSetting: {
      'common.startInFullscreen': fullscreen,
      'tray.enable': tray,
      'desktopLyric.enable': true,
      'desktopLyric.fullscreenHide': true,
      'desktopLyric.width': 600,
      'desktopLyric.height': 100,
    },
    theme: {},
    event_app: events,
  }
  const shared = {
    '@common/performance/featurePolicy': { getFeatureMode: () => 'onDemand', isFeatureEnabled: () => true },
    '@main/services/optionalResources': { reportOptionalResourceState() {}, registerOptionalResourcePreparation() {} },
  }
  const main = load('src/main/modules/winLyric/main.ts', {
    ...shared,
    electron: { BrowserWindow: LyricWindow },
    '@common/utils': { debounce: fn => fn, getPlatform: () => 'win32' },
    './utils': { initWindowSize: () => ({ x: 0, y: 0, width: 600, height: 100 }) },
    './places': {},
    '@common/mainIpc': {},
    '@common/utils/electron': { encodePath: value => value },
    '@main/utils/x11WindowState': {},
  })
  load('src/main/modules/winLyric/index.ts', {
    ...shared,
    './main': main,
    './rendererEvent': { __esModule: true, default() {}, sendMainWindowInitedEvent() {} },
    './config': { setLrcConfig() {} },
    '@common/constants': { APP_EVENT_NAMES: {} },
    '@common/hotKey': { HOTKEY_DESKTOP_LYRIC: {} },
  }).default()
  return {
    windows,
    async tell(name, ...args) {
      events.emit(name, ...args)
      await new Promise(resolve => setImmediate(resolve))
      return windows.some(window => window.visible)
    },
  }
}

test('lyrics are not shown over a main window in full screen', async() => {
  const { tell } = start()
  assert.equal(await tell('main_window_show'), false)
  assert.equal(await tell('main_window_inited'), false)
  assert.equal(await tell('main_window_fullscreen', false), true)
  assert.equal(await tell('main_window_fullscreen', true), false)
})

test('in the tray it covers nothing, so they are shown until it is opened', async() => {
  const { tell } = start({ hidden: true })
  assert.equal(await tell('main_window_inited'), true)
  assert.equal(await tell('main_window_show'), false)
  assert.equal(await tell('main_window_hide'), true)
  assert.equal(await tell('main_window_show'), false)
  assert.equal(await tell('main_window_fullscreen', false), true)
  assert.equal(await tell('main_window_hide'), true)
})

test('without a tray the window is hidden when the app quits, which does not bring them up', async() => {
  const { windows, tell } = start({ tray: false })
  await tell('main_window_show')
  await tell('main_window_inited')
  await tell('main_window_hide')
  assert.equal(windows.length, 0)
})
