const path = require('node:path')
const { EventEmitter } = require('node:events')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')
const FakeX11Window = require('./fake-x11-window')

const load = (name, mocks) => loadTsModule(path.join(__dirname, '../../src', name), mocks)
const turn = () => new Promise(resolve => setImmediate(resolve))
const turns = async count => { for (let i = 0; i < count; i++) await turn() }
const toList = ({ x, y, width, height }) => [x, y, width, height]

/** `window` and `document` as far as the page uses them. */
class FakeTarget extends EventEmitter {
  addEventListener(name, listener) { this.on(name, listener) }
  removeEventListener(name, listener) { this.off(name, listener) }
}

/**
 * The desktop lyrics with their real code on both sides, the main process and the page, on `screens` at `scale`.
 * As in the app, what one side tells the other arrives a little later, and the page learns the size of its
 * window last. A screen is given in pixels, `bounds` is what the settings have: x, y, width and height.
 * A line needs `lineHeight`; upright lyrics always have the height that the user gave them. Electron hears
 * from the window manager after `delay` turns.
 */
module.exports = async({ scale, bounds, lineHeight = bounds[3], isUpright = false, delay = 1, screens = [[0, 0, 2880, 1800]] }) => {
  const screen = new EventEmitter()
  const getDisplays = () => screens.map(([x, y, width, height]) => {
    const left = Math.floor(x / scale)
    const top = Math.floor(y / scale)
    const rect = { x: left, y: top, width: Math.ceil((x + width) / scale) - left, height: Math.ceil((y + height) / scale) - top }
    return { bounds: rect, workArea: rect, size: rect, workAreaSize: rect, scaleFactor: scale }
  })
  screen.getAllDisplays = getDisplays
  screen.getDisplayMatching = rect => {
    const getOverlap = ({ bounds: { x, y, width, height } }) => (
      Math.max(0, Math.min(rect.x + rect.width, x + width) - Math.max(rect.x, x)) *
      Math.max(0, Math.min(rect.y + rect.height, y + height) - Math.max(rect.y, y))
    )
    return getDisplays().reduce((best, display) => getOverlap(display) > getOverlap(best) ? display : best)
  }
  /** What waits until nobody has asked for it for some time, and when that is over. Only `pass` lets time go by. */
  const delayed = new Map()
  let now = 0
  let window = null
  let page = null

  class LyricWindow extends FakeX11Window {
    // In this order, as Electron does it. Each step starts from the size that it reads after the last one.
    constructor({ x, y, width, height, resizable }) {
      const [{ bounds: first }] = getDisplays()
      super({
        opened: { x: Math.floor((first.width - width) / 2), y: Math.floor((first.height - height) / 2), width, height },
        scale,
        getScreen: () => first,
      })
      this.setPosition(x, y)
      this.setResizable(resizable)
      this.events = new EventEmitter()
      this.webContents = { mainFrame: {} }
      window = this
    }

    /** What the app asks for. KWin keeps a window on the screens that is new there, or that was all on them before. */
    put(pixels) {
      const screenWidth = Math.max(...screens.map(([x, , width]) => x + width))
      const screenHeight = Math.max(...screens.map(([, y, , height]) => y + height))
      const isOnScreen = ({ x, y, width, height }) => x >= 0 && y >= 0 && x + width <= screenWidth && y + height <= screenHeight
      const wanted = { ...pixels, ...this.limits }
      if (this.visible && (!this.isPlaced || isOnScreen(this.pixels))) {
        wanted.x = Math.max(0, Math.min(wanted.x, screenWidth - wanted.width))
        wanted.y = Math.max(0, Math.min(wanted.y, screenHeight - wanted.height))
      }
      this.isPlaced ||= this.visible
      super.put(wanted)
    }

    /** Each change is told for itself, with what the window had right after it. */
    tell() {
      queueMicrotask(() => {
        const { pixels } = this
        turns(delay).then(() => { this.known = pixels })
      })
    }

    get known() { return this.knownPixels }
    set known(pixels) {
      const last = this.knownPixels
      this.knownPixels = pixels
      if (last?.x != pixels.x || last.y != pixels.y) this.events?.emit('move')
      if (last?.width == pixels.width && last.height == pixels.height) return
      this.events?.emit('resize')
      turns(3).then(() => { if (window == this) page?.resize() })
    }

    on(name, listener) { this.events.on(name, listener) }
    once(name, listener) { this.events.once(name, listener) }
    getNativeWindowHandle() { return Buffer.alloc(4) }
    isDestroyed() { return window != this }
    showInactive() { this.show() }
    setAlwaysOnTop() {}
    setIgnoreMouseEvents() {}
    async loadURL() {
      await turns(5)
      this.events.emit('ready-to-show')
      await turns(5)
      page = openPage(this)
    }

    destroy() {
      page?.close()
      window = page = null
      this.events.emit('closed')
    }
  }

  const names = load('common/ipcNames.ts')
  /** The main process's listeners for messages of the page. */
  const listeners = new Map()

  const openPage = lyricWindow => {
    const mounted = []
    const unmounted = []
    const watchers = []
    const timers = new Map()
    const document = global.document = new FakeTarget()
    const dom = global.window = new FakeTarget()
    dom.requestAnimationFrame = fn => {
      const id = setImmediate(fn)
      timers.set(+id, id)
      return +id
    }
    dom.cancelAnimationFrame = id => { clearImmediate(timers.get(id)) }
    const measure = () => {
      const { width, height } = lyricWindow.getBounds()
      dom.innerWidth = width
      dom.innerHeight = height
    }
    measure()
    const mocks = {
      '@common/utils': { isWin: false },
      '@common/utils/renderer': { scrollXRTo() {} },
      '@common/utils/vueTools': {
        ref: value => ({ value }),
        watch: (source, listener) => { watchers.push(listener) },
        nextTick: fn => { Promise.resolve().then(fn) },
        onMounted: fn => { mounted.push(fn) },
        onBeforeUnmount: fn => { unmounted.push(fn) },
      },
      '@lyric/store/lyric': { lyric: { lines: [], line: 0 } },
      '@lyric/store/state': { setting: global.lx.appSetting },
      '@common/ipcNames': names,
      '@common/rendererIpc': {
        rendererSend: (name, params) => {
          const message = { params: structuredClone(params) }
          setImmediate(() => { if (window == lyricWindow) listeners.get(name)(message) })
        },
      },
    }
    mocks['@lyric/utils/ipc'] = load('renderer-lyric/utils/ipc.ts', mocks)
    const layout = load(`renderer-lyric/components/layout/Lyric${isUpright ? 'Vertical' : 'Horizontal'}/useLyric.js`, mocks).default()
    const bar = load('renderer-lyric/components/layout/useDrag.js', mocks).default()
    const edges = load('renderer-lyric/useApp/useWindowSize.ts', mocks).default()
    // Without a song there is no line yet.
    document.createDocumentFragment = () => ({})
    layout.dom_lyric.value = { querySelectorAll: () => [] }
    layout.dom_lyric_text.value = { scrollHeight: 0, appendChild() {} }
    const showLine = () => {
      if (isUpright) return
      layout.dom_lyric_text.value.scrollHeight = lineHeight
      watchers[0]()
    }
    for (const fn of mounted) fn()
    turns(20).then(showLine)
    return {
      showLine,
      resize() {
        measure()
        dom.emit('resize')
      },
      close() { for (const fn of unmounted) fn() },
      press(part, event) {
        const target = { classList: { contains: () => false } }
        if (part == 'lyrics') layout.handleLyricMouseDown({ ...event, target: { ...target, parentNode: target } })
        else if (part == 'bar') bar.handleLyricMouseDown({ ...event, target, currentTarget: target })
        else edges.handleMouseDown(part, event)
      },
      move(event) { document.emit('mousemove', event) },
      release() { document.emit('mouseup') },
    }
  }

  const events = new EventEmitter()
  events.desktop_lyric_window_created = () => {}
  events.update_config = config => {
    const keys = Object.keys(config).filter(key => config[key] !== global.lx.appSetting[key])
    if (!keys.length) return
    Object.assign(global.lx.appSetting, config)
    events.emit('updated_config', keys, config)
  }
  global.lx = {
    appSetting: {
      'desktopLyric.enable': true,
      'desktopLyric.isLockScreen': false,
      'desktopLyric.direction': isUpright ? 'vertical' : 'horizontal',
      'desktopLyric.x': bounds[0],
      'desktopLyric.y': bounds[1],
      'desktopLyric.width': bounds[2],
      'desktopLyric.height': bounds[3],
      'desktopLyric.style.paddingTop': 0,
      'desktopLyric.style.paddingBottom': 0,
    },
    theme: {},
    event_app: events,
  }

  const passUntil = async end => {
    await turns(60)
    while (delayed.size) {
      const [fn, { args, time }] = [...delayed].reduce((first, other) => other[1].time < first[1].time ? other : first)
      if (time > end) break
      delayed.delete(fn)
      now = time
      fn(...args)
      await turns(60)
    }
    if (Number.isFinite(end)) now = end
  }
  const pass = duration => passUntil(now + duration)
  const settle = () => pass(Infinity)
  /** What the app has on the disk beside its settings. */
  const stores = {}
  const getStore = name => ({
    get: key => structuredClone(stores[name]?.[key]),
    override: value => { stores[name] = structuredClone(value) },
  })
  /** Electron hears of other screens, or of another scale for X11 apps. The window keeps its pixels. */
  const changeScreens = next => {
    const { length } = screens
    if (next.scale) scale = next.scale
    if (next.screens) screens = next.screens
    const [{ size: screenSize, workAreaSize }] = getDisplays()
    global.envParams = { cmdParams: {}, screenSize, workAreaSize }
    if (window) window.scale = scale
    if (screens.length != length) screen.emit(screens.length > length ? 'display-added' : 'display-removed')
  }
  const start = async() => {
    changeScreens({})
    events.removeAllListeners()
    const mocks = {
      electron: { BrowserWindow: LyricWindow, screen },
      '@common/utils': {
        debounce: (fn, delay) => (...args) => { delayed.set(fn, { args, time: now + delay }) },
        getPlatform: () => 'linux',
        isLinux: true,
        isWin: false,
      },
      '@common/utils/electron': { encodePath: value => value },
      '@common/constants': { APP_EVENT_NAMES: {}, STORE_NAMES: { DESKTOP_LYRIC: 'desktop_lyric' } },
      '@common/hotKey': { HOTKEY_DESKTOP_LYRIC: {} },
      '@common/ipcNames': names,
      '@common/mainIpc': {
        mainSend() {},
        mainOn: (name, listener) => { listeners.set(name, listener) },
        mainHandle() {},
      },
      '@common/performance/featurePolicy': { getFeatureMode: () => 'onDemand', isFeatureEnabled: () => true },
      '@main/services/optionalResources': { reportOptionalResourceState() {}, registerOptionalResourcePreparation() {} },
      '@main/utils/x11WindowState': { isX11WorkAreaOutdated: async() => false, openX11TaskbarState: async() => null },
      '@main/modules/commonRenderers/common': { registerRendererEvents() {} },
      '@main/modules/winMain': {},
      '@main/utils/store': { __esModule: true, default: getStore },
    }
    mocks['./utils'] = load('main/modules/winLyric/utils.ts', mocks)
    mocks['./places'] = load('main/modules/winLyric/places.ts', mocks)
    mocks['./main'] = load('main/modules/winLyric/main.ts', mocks)
    mocks['./rendererEvent'] = load('main/modules/winLyric/rendererEvent.ts', mocks)
    mocks['./config'] = load('main/modules/winLyric/config.ts', mocks)
    load('main/modules/winLyric/index.ts', mocks).default()
    events.emit('main_window_inited')
    await settle()
  }
  await start()

  return {
    /** What the next window gets. */
    get saved() { return ['x', 'y', 'width', 'height'].map(key => global.lx.appSetting[`desktopLyric.${key}`]) },
    /** Where they are on the screen, in pixels, and everything that was seen of them there. */
    get pixels() { return toList(window.pixels) },
    get seen() { return window.seen.map(toList) },
    wait: turns,
    /** So many milliseconds go by, or as many as it takes until nothing is waiting any more. */
    pass,
    settle,
    /** What waits for its time then never happens. */
    quit() {
      events.emit('main_window_close')
      delayed.clear()
    },
    async start(next = {}) {
      changeScreens(next)
      await start()
    },
    async restart() {
      this.quit()
      await this.start()
    },
    async set(config) {
      events.update_config(config)
      await settle()
    },
    async turnOffAndOn() {
      await this.set({ 'desktopLyric.enable': false })
      await this.set({ 'desktopLyric.enable': true })
    },
    /** The next line needs this height: two rows, or one again. */
    showLine(height) {
      lineHeight = height
      page.showLine()
    },
    /** The window manager puts them somewhere by itself, whatever size they allow. That counts again as soon as the app asks for something. */
    async put([x, y, width, height]) {
      const { limits } = window
      window.limits = null
      FakeX11Window.prototype.put.call(window, { x, y, width, height })
      window.limits = limits
      await turns(10)
    },
    /** As when a screen is gone for a moment. */
    async moveAwayAndBack() {
      const { pixels: [x, y, ...size] } = this
      await this.put([x + 160, y > 400 ? y - 320 : y + 320, ...size])
      await this.put([x, y, ...size])
      await settle()
    },
    /** The window has no event for another scale. */
    async setScale(value) {
      changeScreens({ scale: value })
      page.resize()
      screen.emit('display-metrics-changed')
      await turns(10)
    },
    /** Screens come or go. KWin has moved the window already when Electron hears of them. */
    async changeScreens(next, place) {
      if (place) await this.put(place)
      changeScreens(next)
      page?.resize()
      if (next.scale) screen.emit('display-metrics-changed')
      await turns(10)
    },
    /** Take hold of a part of the window and go there in small steps, in pixels. */
    async drag(part, by, steps = 40) {
      const at = { x: 200, y: 20 }
      const from = { x: window.pixels.x + at.x, y: window.pixels.y + at.y }
      const event = step => ({
        clientX: Math.floor((from.x + by[0] * step / steps - window.pixels.x) / scale),
        clientY: Math.floor((from.y + by[1] * step / steps - window.pixels.y) / scale),
      })
      page.press(part, event(0))
      for (let step = 1; step <= steps; step++) {
        page.move(event(step))
        await turns(3)
      }
      page.release()
      await settle()
    },
  }
}
