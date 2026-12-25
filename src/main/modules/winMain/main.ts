import { app, BrowserWindow, dialog, screen, session } from 'electron'
import path from 'node:path'
import { createTaskBarButtons, getWindowSizeInfo } from './utils'
import { getPlatform, isLinux, isWin, log } from '@common/utils'
import { getProxy, openDevTools as handleOpenDevTools } from '@main/utils'
import { configureSessionProxy } from '@main/utils/sessionProxy'
import { mainSend } from '@common/mainIpc'
import { sendFocus, sendTaskbarButtonClick } from './rendererEvent'
import { encodePath } from '@common/utils/electron'
import type { SessionRegistration } from '@main/services/sessionRegistry'
import { createHiddenWindowMemoryTrimmer, drawTinyFrame, releaseDriverCache } from '@main/services/hiddenWindowMemory'
import { isX11WorkAreaOutdated, shrinkX11Window } from '@main/utils/x11WindowState'

let browserWindow: Electron.BrowserWindow | null = null
const windowRegistrations = new WeakMap<Electron.BrowserWindow, SessionRegistration>()

// While the window sits in the tray, release the GPU memory it holds for drawing (see the module).
const hiddenWindowMemory = createHiddenWindowMemoryTrimmer({
  getTarget: () => browserWindow && !browserWindow.isDestroyed() ? browserWindow.webContents : null,
  isHidden: () => browserWindow != null && !browserWindow.isDestroyed() && !browserWindow.isVisible(),
  setTimeout: (callback, ms) => setTimeout(() => { callback() }, ms),
  clearTimeout: timer => { clearTimeout(timer as ReturnType<typeof setTimeout>) },
  logError: (message, reason) => { log.warn(message, reason) },
  ...isLinux
    ? {
        drawTinyFrame: async isCancelled => { if (browserWindow) await drawTinyFrame(browserWindow, shrinkX11Window, isCancelled) },
        releaseDriverCache,
      }
    : {},
})

/** Linux: where the window goes after full screen, and the exact size that it is fixed at there. */
let placeBeforeFullscreen: Electron.Rectangle | null = null
/** The window manager does not know that place, or no longer, so it cannot take the window back there. */
let isPlaceForgotten = false

const winEvent = () => {
  if (!browserWindow) return

  browserWindow.on('close', event => {
    if (!global.lx.isSkipTrayQuit && !global.lx.appSetting['tray.enable']) {
      event.preventDefault()
      browserWindow!.hide()
      app.quit()
      return
    }

    if (global.lx.isSkipTrayQuit || !global.lx.appSetting['tray.enable']) {
      browserWindow!.setProgressBar(-1)
      // global.lx.mainWindowClosed = true
      global.lx.event_app.main_window_close()
      return
    }

    event.preventDefault()
    browserWindow!.hide()
  })

  // browserWindow.on('restore', () => {
  //   browserWindow.webContents.send('restore')
  // })
  browserWindow.on('focus', () => {
    sendFocus()
    global.lx.event_app.main_window_focus()
  })

  browserWindow.on('blur', () => {
    global.lx.event_app.main_window_blur()
  })

  browserWindow.once('ready-to-show', () => {
    if (!global.envParams.cmdParams.hidden) {
      showWindow()
      setThumbarButtons()
    } else {
      // Started straight to the tray: it still rendered its first frames.
      hiddenWindowMemory.hidden()
    }
    global.lx.event_app.main_window_ready_to_show()
  })

  browserWindow.on('show', () => {
    if (hiddenWindowMemory.isDrawing()) return
    hiddenWindowMemory.shown()
    global.lx.event_app.main_window_show()

    // 修复隐藏窗口后再显示时任务栏按钮丢失的问题
    setThumbarButtons()
  })
  browserWindow.on('hide', () => {
    if (hiddenWindowMemory.isDrawing()) return
    // An X11 window manager forgets a hidden window. Shown again in full screen, it would stay as large as
    // the screen after leaving full screen.
    isPlaceForgotten = true
    hiddenWindowMemory.hidden()
    global.lx.event_app.main_window_hide()
  })
}

const configureMainSessionProxy = (targetSession: Electron.Session) => {
  void configureSessionProxy(
    targetSession,
    getProxy(),
  ).catch(error => {
    console.warn('[main window proxy]', {
      stage: 'proxy-config-failed',
      reason: error instanceof Error ? error.name : 'unknown',
    })
  })
}

/** Electron centres a new window in the work area, so it has to be done again when that is outdated. */
const centerOnScreen = (window: Electron.BrowserWindow) => {
  const opened = window.getBounds()
  const { bounds } = screen.getDisplayMatching(opened)
  window.setPosition(
    bounds.x + Math.max(0, Math.round((bounds.width - opened.width) / 2)),
    bounds.y + Math.max(0, Math.round((bounds.height - opened.height) / 2)),
  )
}

export const createWindow = async(): Promise<void> => {
  closeWindow()

  const { shouldUseDarkColors, theme } = global.lx.theme
  const ses = session.fromPartition('persist:win-main')
  const registration = global.lx.sessionRegistry.register({ key: 'main:win-main', session: ses })
  let window: Electron.BrowserWindow | null = null
  try {
    const [isWorkAreaOutdated] = await Promise.all([isLinux && isX11WorkAreaOutdated(), registration.ready])
    configureMainSessionProxy(ses)
    const windowSizeInfo = getWindowSizeInfo(global.lx.appSetting['common.windowSizeId'], isWorkAreaOutdated)

    /**
   * Initial window options
   */
    const options: Electron.BrowserWindowConstructorOptions = {
      height: windowSizeInfo.height,
      useContentSize: true,
      width: windowSizeInfo.width,
      frame: false,
      transparent: !global.envParams.cmdParams.dt,
      hasShadow: global.envParams.cmdParams.dt,
      // enableRemoteModule: false,
      // icon: join(global.__static, isWin ? 'icons/256x256.ico' : 'icons/512x512.png'),
      resizable: false,
      maximizable: false,
      fullscreenable: true,
      roundedCorners: global.envParams.cmdParams.dt,
      show: false,
      webPreferences: {
        session: ses,
        nodeIntegrationInWorker: true,
        contextIsolation: false,
        webSecurity: false,
        nodeIntegration: true,
        sandbox: false,
        enableWebSQL: false,
        webgl: false,
        spellcheck: false, // 禁用拼写检查器
      },
    }
    if (global.envParams.cmdParams.dt) options.backgroundColor = theme.colors['--color-primary-light-1000']
    const startInFullscreen = global.lx.appSetting['common.startInFullscreen']
    if (startInFullscreen && !isLinux) options.fullscreen = true
    window = new BrowserWindow(options)
    browserWindow = window
    windowRegistrations.set(window, registration)
    window.once('closed', () => {
      hiddenWindowMemory.dispose()
      windowRegistrations.get(window!)?.unregister()
      windowRegistrations.delete(window!)
      if (browserWindow == window) browserWindow = null
    })

    // Attach before loading: the renderer's first paint (ready-to-show) usually lands before the
    // page finishes loading (when loadURL resolves), and a missed ready-to-show never shows the window.
    winEvent()
    if (isWorkAreaOutdated) centerOnScreen(window)
    if (startInFullscreen && isLinux) openInFullScreen(window)

    const winURL = process.env.NODE_ENV !== 'production' ? 'http://localhost:9080' : `file://${path.join(encodePath(__dirname), 'index.html')}`
    await window.loadURL(winURL + `?os=${getPlatform()}&dt=${global.envParams.cmdParams.dt}&dark=${shouldUseDarkColors}&theme=${encodeURIComponent(JSON.stringify(theme))}`)

    if (global.envParams.cmdParams.odt) handleOpenDevTools(window.webContents)

    // global.lx.mainWindowClosed = false
    // browserWindow.webContents.openDevTools()
    global.lx.event_app.main_window_created(window)
  } catch {
    if (window) {
      try {
        if (!window.isDestroyed()) window.destroy()
        windowRegistrations.delete(window)
        registration.unregister()
        if (browserWindow == window) browserWindow = null
      } catch {
        // Keep the registration while Electron still owns the failed window.
      }
    } else {
      registration.unregister()
    }
    throw new Error('main_window_creation_failed')
  }
}

export const isExistWindow = (): boolean => !!browserWindow
export const isRendererAlive = (): boolean =>
  browserWindow != null && !browserWindow.isDestroyed() && !browserWindow.webContents.isDestroyed()
export const isShowWindow = (): boolean => {
  if (!browserWindow) return false
  return browserWindow.isVisible() && (isWin ? true : browserWindow.isFocused())
}

export const closeWindow = () => {
  if (!browserWindow) return
  browserWindow.close()
}

export const setProxy = () => {
  if (!browserWindow) return
  configureMainSessionProxy(browserWindow.webContents.session)
}


export const sendEvent = <T = any>(name: string, params?: T) => {
  if (!browserWindow) return
  mainSend(browserWindow, name, params)
}

export const showSelectDialog = async(options: Electron.OpenDialogOptions) => {
  if (!browserWindow) throw new Error('main window is undefined')
  return dialog.showOpenDialog(browserWindow, options)
}
export const showDialog = ({ type, message, detail }: Electron.MessageBoxSyncOptions) => {
  if (!browserWindow) return
  dialog.showMessageBoxSync(browserWindow, {
    type,
    message,
    detail,
  })
}
export const showSaveDialog = async(options: Electron.SaveDialogOptions) => {
  if (!browserWindow) throw new Error('main window is undefined')
  return dialog.showSaveDialog(browserWindow, options)
}
export const minimize = () => {
  if (!browserWindow) return
  browserWindow.minimize()
}
export const maximize = () => {
  if (!browserWindow) return
  browserWindow.maximize()
}
export const unmaximize = () => {
  if (!browserWindow) return
  browserWindow.unmaximize()
}
export const toggleHide = () => {
  if (!browserWindow || hiddenWindowMemory.postpone(toggleHide)) return
  browserWindow.isVisible()
    ? browserWindow.hide()
    : browserWindow.show()
}
export const toggleMinimize = () => {
  if (!browserWindow || hiddenWindowMemory.postpone(toggleMinimize)) return
  if (browserWindow.isVisible()) {
    if (browserWindow.isMinimized()) browserWindow.restore()
    else browserWindow.minimize()
  } else browserWindow.show()
}
export const showWindow = () => {
  if (!browserWindow || hiddenWindowMemory.postpone(showWindow)) return
  if (browserWindow.isVisible()) {
    if (browserWindow.isMinimized()) browserWindow.restore()
    else browserWindow.focus()
  } else browserWindow.show()
}
export const hideWindow = () => {
  if (!browserWindow) return
  browserWindow.hide()
}
export const setWindowBounds = (options: Partial<Electron.Rectangle>) => {
  if (!browserWindow) return
  browserWindow.setBounds(options)
}
export const setProgressBar = (progress: number, options?: Electron.ProgressBarOptions) => {
  if (!browserWindow) return
  browserWindow.setProgressBar(progress, options)
}
export const setIgnoreMouseEvents = (ignore: boolean, options?: Electron.IgnoreMouseEventsOptions) => {
  if (!browserWindow) return
  browserWindow.setIgnoreMouseEvents(ignore, options)
}
export const toggleDevTools = () => {
  if (!browserWindow) return
  if (browserWindow.webContents.isDevToolsOpened()) {
    browserWindow.webContents.closeDevTools()
  } else {
    handleOpenDevTools(browserWindow.webContents)
  }
}

/** Linux: only a window that can be resized gets into full screen (linux 需要先设置为可调整窗口大小才能全屏). */
const prepareFullScreen = (window: Electron.BrowserWindow) => {
  if (placeBeforeFullscreen) return
  // Not the size of getBounds(): that is rounded up at a scale like 1.6, so the window would grow each time.
  const [width, height] = window.getMinimumSize()
  placeBeforeFullscreen = { ...window.getBounds(), width, height }
  isPlaceForgotten = false
  window.setResizable(true)
}

/**
 * Linux: let the window go into full screen as soon as it is opened. Electron would show it right away,
 * even one that is to wait in the tray. It gets the size of the screen now, because a page that is
 * resized while it opens draws its first frames too small.
 */
const openInFullScreen = (window: Electron.BrowserWindow) => {
  prepareFullScreen(window)
  isPlaceForgotten = true
  window.setBounds(screen.getDisplayMatching(window.getBounds()).bounds)
  window.once('show', () => { window.setFullScreen(true) })
}

/**
 * Linux: leave full screen and fix the size of the window again. setResizable(false) allows no other size
 * than the one that Electron reads at the moment, and only a setBounds() that changes the size replaces it.
 */
const leaveFullScreen = (window: Electron.BrowserWindow) => {
  if (!placeBeforeFullscreen) return
  const { width, height } = placeBeforeFullscreen
  if (isPlaceForgotten) {
    const { bounds: area } = screen.getDisplayMatching(window.getBounds())
    const x = Math.max(area.x, Math.min(placeBeforeFullscreen.x, area.x + area.width - width))
    const y = Math.max(area.y, Math.min(placeBeforeFullscreen.y, area.y + area.height - height))
    window.setFullScreen(false)
    // To its place before the size is fixed, or the window shows up in the corner of the screen for a moment.
    // One unit short, so that the last call changes the size.
    window.setBounds({ x, y, width, height: height - 1 })
    // Electron rounds a place down when it is set and again when it is read.
    const actual = window.getBounds()
    window.setResizable(false)
    window.setBounds({ x: 2 * x - actual.x, y: 2 * y - actual.y, width, height })
  } else {
    // The window manager takes no notice of either before the window has left full screen.
    window.setResizable(false)
    window.setBounds(placeBeforeFullscreen)
    window.setFullScreen(false)
  }
  placeBeforeFullscreen = null
}

export const setFullScreen = (isFullscreen: boolean): boolean => {
  if (!browserWindow) return false
  if (isLinux && !isFullscreen) leaveFullScreen(browserWindow)
  else {
    if (isLinux) prepareFullScreen(browserWindow)
    browserWindow.setFullScreen(isFullscreen)
  }
  return isFullscreen
}

const taskBarButtonFlags: LX.TaskBarButtonFlags = {
  empty: true,
  collect: false,
  play: false,
  next: true,
  prev: true,
}
export const setThumbarButtons = ({ empty, collect, play, next, prev }: LX.TaskBarButtonFlags = taskBarButtonFlags) => {
  if (!isWin || !browserWindow) return
  taskBarButtonFlags.empty = empty
  taskBarButtonFlags.collect = collect
  taskBarButtonFlags.play = play
  taskBarButtonFlags.next = next
  taskBarButtonFlags.prev = prev
  browserWindow.setThumbarButtons(createTaskBarButtons(taskBarButtonFlags, action => {
    sendTaskbarButtonClick(action)
  }))
}

export const setThumbnailClip = (region: Electron.Rectangle) => {
  if (!browserWindow) return
  browserWindow.setThumbnailClip(region)
}


export const clearCache = async() => {
  if (global.lx?.sessionRegistry != null) {
    await global.lx.sessionRegistry.clearRegisteredCaches()
    return
  }
  if (!browserWindow) throw new Error('main window is undefined')
  await browserWindow.webContents.session.clearCache()
}

export const getCacheSize = async() => {
  if (!browserWindow) throw new Error('main window is undefined')
  return browserWindow.webContents.session.getCacheSize()
}

export const getWebContents = (): Electron.WebContents => {
  if (!browserWindow) throw new Error('main window is undefined')
  return browserWindow.webContents
}
