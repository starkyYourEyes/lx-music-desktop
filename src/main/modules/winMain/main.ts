import { app, BrowserWindow, dialog, session } from 'electron'
import path from 'node:path'
import { createTaskBarButtons, getWindowSizeInfo } from './utils'
import { getPlatform, isLinux, isWin, log } from '@common/utils'
import { getProxy, openDevTools as handleOpenDevTools } from '@main/utils'
import { configureSessionProxy } from '@main/utils/sessionProxy'
import { mainSend } from '@common/mainIpc'
import { sendFocus, sendTaskbarButtonClick } from './rendererEvent'
import { encodePath } from '@common/utils/electron'
import type { SessionRegistration } from '@main/services/sessionRegistry'
import { createHiddenWindowMemoryTrimmer } from '@main/services/hiddenWindowMemory'

let browserWindow: Electron.BrowserWindow | null = null
const windowRegistrations = new WeakMap<Electron.BrowserWindow, SessionRegistration>()

// While the window sits in the tray, release what its renderer keeps for drawing (see the module).
const hiddenWindowMemory = createHiddenWindowMemoryTrimmer({
  getTarget: () => browserWindow && !browserWindow.isDestroyed() ? browserWindow.webContents : null,
  isHidden: () => browserWindow != null && !browserWindow.isDestroyed() && !browserWindow.isVisible(),
  setTimeout: (callback, ms) => setTimeout(() => { callback() }, ms),
  clearTimeout: timer => { clearTimeout(timer as ReturnType<typeof setTimeout>) },
  logError: (message, reason) => { log.warn(message, reason) },
})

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
    hiddenWindowMemory.shown()
    global.lx.event_app.main_window_show()

    // 修复隐藏窗口后再显示时任务栏按钮丢失的问题
    setThumbarButtons()
  })
  browserWindow.on('hide', () => {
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

export const createWindow = async(): Promise<void> => {
  closeWindow()
  const windowSizeInfo = getWindowSizeInfo(global.lx.appSetting['common.windowSizeId'])

  const { shouldUseDarkColors, theme } = global.lx.theme
  const ses = session.fromPartition('persist:win-main')
  const registration = global.lx.sessionRegistry.register({ key: 'main:win-main', session: ses })
  let window: Electron.BrowserWindow | null = null
  try {
    await registration.ready
    configureMainSessionProxy(ses)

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
    if (global.lx.appSetting['common.startInFullscreen']) {
      options.fullscreen = true
      if (isLinux) options.resizable = true
    }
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
  if (!browserWindow) return
  browserWindow.isVisible()
    ? browserWindow.hide()
    : browserWindow.show()
}
export const toggleMinimize = () => {
  if (!browserWindow) return
  if (browserWindow.isVisible()) {
    if (browserWindow.isMinimized()) browserWindow.restore()
    else browserWindow.minimize()
  } else browserWindow.show()
}
export const showWindow = () => {
  if (!browserWindow) return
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

export const setFullScreen = (isFullscreen: boolean): boolean => {
  if (!browserWindow) return false
  if (isLinux) { // linux 需要先设置为可调整窗口大小才能全屏
    if (isFullscreen) {
      browserWindow.setResizable(isFullscreen)
      browserWindow.setFullScreen(isFullscreen)
    } else {
      browserWindow.setFullScreen(isFullscreen)
      browserWindow.setResizable(isFullscreen)
    }
  } else {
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
