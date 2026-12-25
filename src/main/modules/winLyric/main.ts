import path from 'node:path'
import { BrowserWindow, screen } from 'electron'
import { debounce, getPlatform, isLinux, isWin } from '@common/utils'
import { getLyricWindowBounds, initWindowSize, minHeight, minWidth } from './utils'
import { switchPlace } from './places'
import { mainSend } from '@common/mainIpc'
import { encodePath } from '@common/utils/electron'
import { getFeatureMode } from '@common/performance/featurePolicy'
import { reportOptionalResourceState } from '@main/services/optionalResources'
import { isX11WorkAreaOutdated, openX11TaskbarState } from '@main/utils/x11WindowState'

// require('./event')
// require('./rendererEvent')

let browserWindow: Electron.BrowserWindow | null = null
let isWinBoundsUpdateing = false
let isMainWindowFullscreen = false
let isWindowReady = false
/**
 * The bounds last asked for. Under fractional scaling the window reads back a few pixels off
 * (450 wide becomes 455), so building each request from getBounds() grows the window a little
 * on every lyric line and every drag step. Requests build on these instead.
 */
let intendedBounds: Electron.Rectangle | null = null
/** Whether the intended bounds were read after something else moved the window. No rounding explains a difference to those. */
let areBoundsForeign = false
/** Whether the user has pulled an edge of the window since it was last given bounds. Only Windows lets them. */
let isPulled = false
/**
 * Auto-height keeps the vertical centre of the lyrics. It is the middle of their window, except where a screen edge did
 * not let the window grow around it. These are the bounds that it got there instead, its centre, and that screen.
 */
let offCentre: Electron.Rectangle & { centerY: number, screen: Electron.Rectangle } | null = null
// Larger than any rounding difference: beyond it something else moved the window, or resized it natively (Windows).
const BOUNDS_ROUNDING_TOLERANCE = 8
/** The scale of the screens when the window manager was told the size of the window, on Linux, see setBounds. */
let toldScale = 0
const getScale = (bounds: Electron.Rectangle) => screen.getDisplayMatching(bounds).scaleFactor
/** The lyric window's taskbar entry on Linux, where Electron's skipTaskbar does nothing. */
let linuxTaskbarState: ReturnType<typeof openX11TaskbarState> | null = null
/** Checked again whenever the screens change, see isX11WorkAreaOutdated. */
let isWorkAreaOutdated = false
const checkWorkArea = debounce(() => {
  void isX11WorkAreaOutdated().then(isOutdated => { isWorkAreaOutdated = isOutdated })
}, 200)

const isNearBounds = (a: Electron.Rectangle, b: Electron.Rectangle, distance = BOUNDS_ROUNDING_TOLERANCE) => (
  Math.abs(a.x - b.x) <= distance && Math.abs(a.y - b.y) <= distance &&
  Math.abs(a.width - b.width) <= distance && Math.abs(a.height - b.height) <= distance
)
/** The half above the centre is always rounded down, so that every height has the same one. */
const getMiddleY = ({ y, height }: Electron.Rectangle) => y + Math.floor(height / 2)
/**
 * Whether these are such bounds. They are for as long as the window stays at the edge of that screen. There it may read
 * back one unit off, or have been asked to go a little further, where the window manager does not let it.
 */
const getOffCentre = (bounds: Electron.Rectangle) => {
  if (offCentre?.height != bounds.height) return null
  if (!isNearBounds(offCentre.screen, screen.getDisplayMatching(bounds).bounds, 0)) return null
  const beyondEdge = (bounds.y - offCentre.y) * Math.sign(offCentre.centerY - getMiddleY(offCentre))
  return beyondEdge >= -1 && beyondEdge <= BOUNDS_ROUNDING_TOLERANCE ? offCentre : null
}

/**
 * The intended bounds, moved along if something else moved the window. Another size counts only if the user has
 * pulled an edge. Otherwise it comes from the window manager, like KWin's when the scale of the screens changes,
 * or that of Windows on the way to a screen with another scale, and tells no more than where the middle of the
 * window is. Rounded up, a place that is read back stays the same however often that happens; rounded down, it
 * would walk to the upper left.
 */
const resolveBounds = (actual: Electron.Rectangle): Electron.Rectangle => {
  const { width, height } = isPulled || !intendedBounds ? actual : intendedBounds
  const bounds = {
    x: actual.x + Math.ceil((actual.width - width) / 2),
    y: actual.y + Math.ceil((actual.height - height) / 2),
    width,
    height,
  }
  if (!intendedBounds || !isNearBounds(intendedBounds, bounds, areBoundsForeign ? 0 : undefined)) {
    intendedBounds = bounds
    areBoundsForeign = true
    if (!isWin) handleMoveByOthers()
  }
  return { ...intendedBounds }
}

/**
 * When the screens change, KWin moves and resizes X11 windows in several steps, up to 300 ms apart, and a screen that
 * returns gets its windows back as they were. That only works if they ask for nothing in between, so a new height waits.
 * The bounds are read once more at the end: when Electron learns the new scale last, it reports no change of the window.
 * Nothing is saved before that either: only then it is clear which screens there are, and so whether it is a place on them.
 */
let isMovedByOthers = false
let waitingHeight: number | null = null
const endMoveByOthers = debounce(() => {
  // Without a window, it was closed meanwhile. Then these are the last bounds that it had.
  let bounds = browserWindow ? resolveBounds(browserWindow.getBounds()) : intendedBounds!
  isMovedByOthers = false
  const height = waitingHeight ?? bounds.height
  const place = findPlace(bounds.width, height)
  if (place != null || waitingHeight != null) {
    bounds = place ?? changeHeight(bounds, height)
    waitingHeight = null
    setBounds(bounds)
  }
  updateBoundsConfig(getBoundsToSave(bounds))
}, 1000)
const handleMoveByOthers = () => {
  isMovedByOthers = true
  endMoveByOthers()
}

const hasDisplayDemand = () => global.lx.appSetting['desktopLyric.enable'] &&
  !(isMainWindowFullscreen && global.lx.appSetting['desktopLyric.fullscreenHide'])

/**
 * The next window finds its centre in the middle of the bounds that are saved. So instead of a window that is not around
 * its centre, the highest one that is and still fits there is saved. Auto-height asks for the rest again. Upright lyrics
 * do not, they have to get the height back that the user gave them.
 */
const getBoundsToSave = (bounds: Electron.Rectangle): Electron.Rectangle => {
  const atEdge = getOffCentre(bounds)
  if (!atEdge || global.lx.appSetting['desktopLyric.direction'] == 'vertical') return bounds
  const { y, height, centerY } = atEdge
  const half = Math.min(centerY - y, y + height - centerY)
  return { ...bounds, y: centerY - half, height: half * 2 }
}
const updateBoundsConfig = (bounds: Electron.Rectangle) => {
  global.lx.event_app.update_config({
    'desktopLyric.x': bounds.x,
    'desktopLyric.y': bounds.y,
    'desktopLyric.width': bounds.width,
    'desktopLyric.height': bounds.height,
  })
  if (isWinBoundsUpdateing) isWinBoundsUpdateing = false
}
const saveBoundsConfig = debounce(updateBoundsConfig, 500)
const saveBounds = () => {
  const bounds = resolveBounds(browserWindow!.getBounds())
  if (!isMovedByOthers) saveBoundsConfig(getBoundsToSave(bounds))
}

const winEvent = () => {
  if (!browserWindow) return
  const win = browserWindow

  // browserWindow.on('close', () => {
  //   if (global.lx.appSetting['desktopLyric.enable'] && !global.lx.mainWindowClosed) {
  //     browserWindow = null
  //     global.lx.event_app.update_config({ 'desktopLyric.enable': false })
  //   }
  // })

  browserWindow.on('closed', () => {
    if (browserWindow !== win) return
    browserWindow = null
    isWindowReady = false
    waitingHeight = null
    alwaysOnTopTools.clearLoop()
    reportOptionalResourceState('desktopLyric', { loaded: false, active: false })
  })

  browserWindow.on('move', () => {
    // bounds = browserWindow.getBounds()
    // console.log('move', isWinBoundsUpdateing)
    if (isWinBoundsUpdateing || isLinux) saveBounds()
    else if (isWin) { // Linux 不允许将窗口设置出屏幕之外，MacOS未知，故只在Windows下执行强制设置
      // 非主动调整窗口触发的窗口位置变化将重置回设置值
      browserWindow!.setBounds(intendedBounds!)
    }
  })

  browserWindow.on('resize', () => {
    // bounds = browserWindow.getBounds()
    // console.log(bounds)
    isWinBoundsUpdateing = true
    saveBounds()
  })

  if (isWin) browserWindow.on('will-resize', () => { isPulled = true })

  // browserWindow.on('restore', () => {
  //   browserWindow.webContents.send('restore')
  // })
  // browserWindow.on('focus', () => {
  //   browserWindow.webContents.send('focus')
  // })

  if (isLinux) {
    const taskbarState = linuxTaskbarState = openX11TaskbarState(win.getNativeWindowHandle().readUInt32LE(0))
    browserWindow.on('show', applyLinuxTaskbarState)
    checkWorkArea()
    screen.on('display-metrics-changed', checkWorkArea)
    screen.on('display-metrics-changed', handleMoveByOthers)
    screen.on('display-added', handleMoveByOthers)
    screen.on('display-removed', handleMoveByOthers)
    browserWindow.on('closed', () => {
      screen.off('display-metrics-changed', checkWorkArea)
      screen.off('display-metrics-changed', handleMoveByOthers)
      screen.off('display-added', handleMoveByOthers)
      screen.off('display-removed', handleMoveByOthers)
      void taskbarState.then(state => state?.close())
    })
  }

  browserWindow.once('ready-to-show', () => {
    if (browserWindow !== win || win.isDestroyed()) return
    isWindowReady = true
    showWindow()
    if (global.lx.appSetting['desktopLyric.isLock']) {
      browserWindow.setIgnoreMouseEvents(true, { forward: !isLinux && global.lx.appSetting['desktopLyric.isHoverHide'] })
    }
    if (hasDisplayDemand() && global.lx.appSetting['desktopLyric.isAlwaysOnTop']) {
      alwaysOnTopTools.setAlwaysOnTop(global.lx.appSetting['desktopLyric.isAlwaysOnTopLoop'])
    } else {
      alwaysOnTopTools.clearLoop()
    }
  })
}

export const createWindow = () => {
  const mode = getFeatureMode(global.lx.appSetting, 'desktopLyric')
  if (mode == 'off' || (mode == 'onDemand' && !hasDisplayDemand())) return
  if (browserWindow && !browserWindow.isDestroyed()) return
  if (!global.envParams.workAreaSize) return
  let x = global.lx.appSetting['desktopLyric.x']
  let y = global.lx.appSetting['desktopLyric.y']
  let width = global.lx.appSetting['desktopLyric.width']
  let height = global.lx.appSetting['desktopLyric.height']
  let isAlwaysOnTop = global.lx.appSetting['desktopLyric.isAlwaysOnTop']
  // let isLockScreen = global.lx.appSetting['desktopLyric.isLockScreen']
  let isShowTaskbar = global.lx.appSetting['desktopLyric.isShowTaskbar']
  // let { width: screenWidth, height: screenHeight } = global.envParams.workAreaSize
  const winSize = findPlace(width, height) ?? initWindowSize(x, y, width, height)
  const saved = getBoundsToSave(winSize)
  global.lx.event_app.update_config({
    'desktopLyric.x': saved.x,
    'desktopLyric.y': saved.y,
    'desktopLyric.width': saved.width,
    'desktopLyric.height': saved.height,
  })

  intendedBounds = { ...winSize }
  areBoundsForeign = isPulled = false
  const { shouldUseDarkColors, theme } = global.lx.theme

  /**
   * Initial window options
   */
  browserWindow = new BrowserWindow({
    height: winSize.height,
    width: winSize.width,
    x: winSize.x,
    y: winSize.y,
    minWidth,
    minHeight,
    useContentSize: true,
    frame: false,
    transparent: true,
    hasShadow: false,
    // enableRemoteModule: false,
    // icon: join(global.__static, isWin ? 'icons/256x256.ico' : 'icons/512x512.png'),
    resizable: isWin,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    roundedCorners: false,
    show: false,
    alwaysOnTop: isAlwaysOnTop,
    skipTaskbar: !isShowTaskbar,
    webPreferences: {
      contextIsolation: false,
      webSecurity: false,
      sandbox: false,
      nodeIntegration: true,
      enableWebSQL: false,
      webgl: false,
      spellcheck: false, // 禁用拼写检查器
      backgroundThrottling: false,
    },
  })
  // Under fractional scaling Electron makes a new window a few pixels too large on Linux. Later sizes are exact.
  if (isLinux) {
    browserWindow.setBounds(winSize)
    toldScale = getScale(winSize)
  }
  isWindowReady = false
  reportOptionalResourceState('desktopLyric', { loaded: true, active: false, error: undefined })

  const winURL = process.env.NODE_ENV !== 'production' ? 'http://localhost:9081/lyric.html' : `file://${path.join(encodePath(__dirname), 'lyric.html')}`
  const win = browserWindow
  void win.loadURL(winURL + `?os=${getPlatform()}&dark=${shouldUseDarkColors}&theme=${encodeURIComponent(JSON.stringify(theme))}`).catch(error => {
    if (browserWindow !== win) return
    closeWindow()
    reportOptionalResourceState('desktopLyric', { error: String(error) })
  })

  winEvent()
  // browserWindow.webContents.openDevTools()
  global.lx.event_app.desktop_lyric_window_created(browserWindow)
}
export const isExistWindow = (): boolean => !!browserWindow

export const closeWindow = () => {
  alwaysOnTopTools.clearLoop()
  if (!browserWindow) return
  browserWindow.destroy()
}

export const showWindow = () => {
  if (!browserWindow || !isWindowReady || !hasDisplayDemand() || getFeatureMode(global.lx.appSetting, 'desktopLyric') == 'off') return
  // Not show(): it takes the keyboard focus from the app in use, and nothing gives it back afterwards.
  browserWindow.showInactive()
  if (global.lx.appSetting['desktopLyric.isAlwaysOnTop']) alwaysOnTopTools.setAlwaysOnTop(global.lx.appSetting['desktopLyric.isAlwaysOnTopLoop'])
  reportOptionalResourceState('desktopLyric', { active: true })
}

export const applyDesktopLyricPolicy = (fullscreen = isMainWindowFullscreen) => {
  isMainWindowFullscreen = fullscreen
  const mode = getFeatureMode(global.lx.appSetting, 'desktopLyric')
  if (mode == 'off' || (mode == 'onDemand' && !hasDisplayDemand())) {
    closeWindow()
    return
  }
  createWindow()
  if (hasDisplayDemand()) showWindow()
  else {
    browserWindow?.hide()
    alwaysOnTopTools.clearLoop()
    reportOptionalResourceState('desktopLyric', { active: false })
  }
}

export const setResizeable = (isResizeable: boolean) => {
  if (!browserWindow) return
  browserWindow.setResizable(isResizeable)
}

export const sendEvent = <T = any>(name: string, params?: T) => {
  if (!browserWindow) return
  mainSend(browserWindow, name, params)
}

export const getBounds = (): Electron.Rectangle => {
  if (!browserWindow) throw new Error('window is not available')
  return resolveBounds(browserWindow.getBounds())
}

/**
 * On Linux the window manager is told, in pixels, the only size that the window may have. When the scale changes, KWin
 * gives the window its new size by itself, but goes back to the one it was told as soon as the window is moved. Electron
 * tells it only a size that the window does not have yet, so ask for another one first.
 */
export const setBounds = (bounds: Electron.Rectangle) => {
  if (!browserWindow) return
  isWinBoundsUpdateing = true
  intendedBounds = { ...bounds }
  areBoundsForeign = isPulled = false
  if (isLinux) {
    const scale = getScale(bounds)
    // Less, not more: at the edge of a screen a larger window would be moved. Only one unit less could be the same in pixels.
    if (scale != toldScale) browserWindow.setBounds({ ...bounds, height: bounds.height - 3 })
    toldScale = scale
  }
  browserWindow.setBounds(bounds)
}

/**
 * What the lyrics must not grow out of: the work area, or the whole screen for lyrics that were put on
 * the taskbar. Nothing for lyrics that lie across the edge of the screen already.
 */
const getGrowthArea = (lyrics: Electron.Rectangle) => {
  const { bounds, workArea } = screen.getDisplayMatching(lyrics)
  return (isWorkAreaOutdated ? [bounds] : [workArea, bounds]).find(({ y, height }) => (
    lyrics.y >= y - BOUNDS_ROUNDING_TOLERANCE && lyrics.y + lyrics.height <= y + height + BOUNDS_ROUNDING_TOLERANCE
  ))
}

/** These lyrics with another height around the same vertical centre. */
const changeHeight = (lyrics: Electron.Rectangle, height: number) => {
  const h = Math.max(height, minHeight)
  if (h == lyrics.height) return lyrics
  let centerY = getOffCentre(lyrics)?.centerY ?? getMiddleY(lyrics)
  let y = centerY - Math.floor(h / 2)
  // Near a screen edge, keep the grown window on screen ourselves: the window manager would push
  // it back instead, and the centre would be lost. The centre is kept so it returns on shrinking.
  const area = getGrowthArea(lyrics)
  if (area && h <= area.height) y = Math.min(Math.max(y, area.y), area.y + area.height - h)
  const bounds = getLyricWindowBounds(lyrics, { x: 0, y: y - lyrics.y, w: lyrics.width, h })
  // Closer to the edge than half of the least height it makes no difference: every height is at the edge then.
  centerY = Math.min(Math.max(centerY, bounds.y + minHeight / 2), bounds.y + h - minHeight / 2)
  offCentre = getMiddleY(bounds) == centerY ? null : { ...bounds, centerY, screen: screen.getDisplayMatching(bounds).bounds }
  return bounds
}

/** Where lyrics of this size go on the present screens, if these are not the ones from before, see switchPlace. */
const findPlace = (width: number, height: number) => {
  const place = isLinux && switchPlace(width)
  if (!place) return null
  offCentre = null // It was saved with its centre in the middle.
  return changeHeight(initWindowSize(place.x, place.y, place.width, place.height), height)
}

/** Apply a renderer request to the intended bounds. */
export const updateBounds = (request: LX.DesktopLyric.BoundsRequest) => {
  if (!browserWindow) return
  const base = resolveBounds(browserWindow.getBounds())
  if ('height' in request) {
    if (isMovedByOthers) waitingHeight = request.height
    else setBounds(changeHeight(base, request.height))
  } else {
    const { x, y, w, h } = request
    setBounds(getLyricWindowBounds(base, { x, y, w: base.width + w, h: base.height + h }))
  }
}


export const setIgnoreMouseEvents = (ignore: boolean, options?: Electron.IgnoreMouseEventsOptions) => {
  if (!browserWindow) return
  browserWindow.setIgnoreMouseEvents(ignore, options)
}

const applyLinuxTaskbarState = () => {
  void linuxTaskbarState?.then(async state => state?.apply(!global.lx.appSetting['desktopLyric.isShowTaskbar']))
}

export const setSkipTaskbar = (skip: boolean) => {
  if (!browserWindow) return
  browserWindow.setSkipTaskbar(skip)
  if (browserWindow.isVisible()) applyLinuxTaskbarState()
}

export const setAlwaysOnTop = (flag: boolean, level?: 'normal' | 'floating' | 'torn-off-menu' | 'modal-panel' | 'main-menu' | 'status' | 'pop-up-menu' | 'screen-saver' | undefined, relativeLevel?: number | undefined) => {
  if (!browserWindow) return
  browserWindow.setAlwaysOnTop(flag, level, relativeLevel)
}

export const getMainFrame = (): Electron.WebFrameMain | null => {
  if (!browserWindow) return null
  return browserWindow.webContents.mainFrame
}

interface AlwaysOnTopTools {
  timeout: NodeJS.Timeout | null
  setAlwaysOnTop: (isLoop: boolean) => void
  startLoop: () => void
  clearLoop: () => void
}
export const alwaysOnTopTools: AlwaysOnTopTools = {
  timeout: null,
  setAlwaysOnTop(isLoop) {
    this.clearLoop()
    setAlwaysOnTop(global.lx.appSetting['desktopLyric.isAlwaysOnTop'], 'screen-saver')
    // console.log(isLoop)
    if (isLoop) this.startLoop()
  },
  startLoop() {
    this.clearLoop()
    this.timeout = setInterval(() => {
      if (!isExistWindow()) {
        this.clearLoop()
        return
      }
      setAlwaysOnTop(true, 'screen-saver')
    }, 500)
  },
  clearLoop() {
    if (!this.timeout) return
    clearInterval(this.timeout)
    this.timeout = null
  },
}
