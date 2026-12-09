import path from 'node:path'
import { BrowserWindow, screen } from 'electron'
import { debounce, getPlatform, isLinux, isWin } from '@common/utils'
import { getLyricWindowBounds, initWindowSize, minHeight, minWidth } from './utils'
import { mainSend } from '@common/mainIpc'
import { encodePath } from '@common/utils/electron'
import { getFeatureMode } from '@common/performance/featurePolicy'
import { reportOptionalResourceState } from '@main/services/optionalResources'
import { setX11SkipTaskbar } from '@main/utils/x11WindowState'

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
/**
 * The vertical centre that auto-height keeps fixed, kept unrounded: rounding it to the window's
 * whole-pixel top on every height change would walk it a pixel per odd change.
 */
let anchorCenterY: number | null = null
// Larger than any rounding difference: beyond it the window was resized natively (Windows).
const BOUNDS_ROUNDING_TOLERANCE = 8

const isNearBounds = (a: Electron.Rectangle, b: Electron.Rectangle) => (
  Math.abs(a.x - b.x) <= BOUNDS_ROUNDING_TOLERANCE && Math.abs(a.y - b.y) <= BOUNDS_ROUNDING_TOLERANCE &&
  Math.abs(a.width - b.width) <= BOUNDS_ROUNDING_TOLERANCE && Math.abs(a.height - b.height) <= BOUNDS_ROUNDING_TOLERANCE
)
/** The intended bounds while the window still matches them, otherwise the window's real bounds. */
const resolveBounds = (actual: Electron.Rectangle): Electron.Rectangle => {
  if (!intendedBounds || !isNearBounds(intendedBounds, actual)) {
    intendedBounds = { ...actual }
    anchorCenterY = null
  }
  return { ...intendedBounds }
}

const hasDisplayDemand = () => global.lx.appSetting['desktopLyric.enable'] &&
  !(isMainWindowFullscreen && global.lx.appSetting['desktopLyric.fullscreenHide'])

const saveBoundsConfig = debounce((config: Partial<LX.AppSetting>) => {
  global.lx.event_app.update_config(config)
  if (isWinBoundsUpdateing) isWinBoundsUpdateing = false
}, 500)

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
    intendedBounds = null
    anchorCenterY = null
    alwaysOnTopTools.clearLoop()
    reportOptionalResourceState('desktopLyric', { loaded: false, active: false })
  })

  browserWindow.on('move', () => {
    // bounds = browserWindow.getBounds()
    // console.log('move', isWinBoundsUpdateing)
    if (isWinBoundsUpdateing) {
      const bounds = resolveBounds(browserWindow!.getBounds())
      saveBoundsConfig({
        'desktopLyric.x': bounds.x,
        'desktopLyric.y': bounds.y,
        'desktopLyric.width': bounds.width,
        'desktopLyric.height': bounds.height,
      })
    } else if (isWin) { // Linux 不允许将窗口设置出屏幕之外，MacOS未知，故只在Windows下执行强制设置
      // 非主动调整窗口触发的窗口位置变化将重置回设置值
      browserWindow!.setBounds({
        x: global.lx.appSetting['desktopLyric.x'] ?? 0,
        y: global.lx.appSetting['desktopLyric.y'] ?? 0,
        width: global.lx.appSetting['desktopLyric.width'],
        height: global.lx.appSetting['desktopLyric.height'],
      })
    }
  })

  browserWindow.on('resize', () => {
    // bounds = browserWindow.getBounds()
    // console.log(bounds)
    isWinBoundsUpdateing = true
    const bounds = resolveBounds(browserWindow!.getBounds())
    saveBoundsConfig({
      'desktopLyric.x': bounds.x,
      'desktopLyric.y': bounds.y,
      'desktopLyric.width': bounds.width,
      'desktopLyric.height': bounds.height,
    })
  })

  // browserWindow.on('restore', () => {
  //   browserWindow.webContents.send('restore')
  // })
  // browserWindow.on('focus', () => {
  //   browserWindow.webContents.send('focus')
  // })

  // Electron's skipTaskbar does nothing on Linux, which put the lyric window in the dock beside the
  // main window. A window manager drops the state when a window is hidden, so set it on every show.
  if (isLinux) browserWindow.on('show', () => { applyLinuxSkipTaskbar(win) })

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
    browserWindow.blur()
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
  const winSize = initWindowSize(x, y, width, height)
  global.lx.event_app.update_config({
    'desktopLyric.x': winSize.x,
    'desktopLyric.y': winSize.y,
    'desktopLyric.width': winSize.width,
    'desktopLyric.height': winSize.height,
  })

  intendedBounds = { ...winSize }
  anchorCenterY = null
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
  browserWindow.show()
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
  return browserWindow.getBounds()
}

export const setBounds = (bounds: Electron.Rectangle) => {
  if (!browserWindow) return
  isWinBoundsUpdateing = true
  intendedBounds = { ...bounds }
  anchorCenterY = null
  browserWindow.setBounds(bounds)
}

/**
 * Apply a renderer request. Its w/h are the window's measured size plus the change it wants,
 * so only that change is carried over to the intended bounds, never the measured rounding.
 * With anchor 'center' the height changes around a fixed vertical centre and options.y is ignored.
 */
export const updateBounds = (options: LX.DesktopLyric.NewBounds) => {
  if (!browserWindow) return
  const actual = browserWindow.getBounds()
  const base = resolveBounds(actual)
  const w = base.width + options.w - actual.width
  const h = base.height + options.h - actual.height
  if (options.anchor != 'center') {
    setBounds(getLyricWindowBounds(base, { x: options.x, y: options.y, w, h }))
    return
  }
  const centerY = anchorCenterY ?? base.y + base.height / 2
  let y = Math.round(centerY - h / 2)
  // Near a screen edge, keep the grown window on screen ourselves: the window manager would push
  // it back instead, and the centre would be lost. The centre is kept so it returns on shrinking.
  const area = screen.getDisplayMatching(base).workArea
  if (h <= area.height) y = Math.min(Math.max(y, area.y), area.y + area.height - h)
  setBounds(getLyricWindowBounds(base, { x: options.x, y: y - base.y, w, h }))
  anchorCenterY = centerY
}


export const setIgnoreMouseEvents = (ignore: boolean, options?: Electron.IgnoreMouseEventsOptions) => {
  if (!browserWindow) return
  browserWindow.setIgnoreMouseEvents(ignore, options)
}

const applyLinuxSkipTaskbar = (win: Electron.BrowserWindow) => {
  if (win.isDestroyed()) return
  const handle = win.getNativeWindowHandle()
  if (handle.length < 4) return
  void setX11SkipTaskbar(handle.readUInt32LE(0), !global.lx.appSetting['desktopLyric.isShowTaskbar'])
}

export const setSkipTaskbar = (skip: boolean) => {
  if (!browserWindow) return
  browserWindow.setSkipTaskbar(skip)
  if (isLinux && browserWindow.isVisible()) applyLinuxSkipTaskbar(browserWindow)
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
