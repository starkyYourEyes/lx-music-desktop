import type { shrinkX11Window } from '@main/utils/x11WindowState'

/**
 * Gives back the GPU memory that the main window still holds after it was hidden to the tray. With
 * an integrated GPU that is system RAM.
 *
 * Hiding frees almost nothing: no new frame is drawn, so the last one stays in use with its window
 * buffers, page tiles and compositor surfaces. A window that stays hidden for
 * HIDDEN_WINDOW_TRIM_DELAY_MS goes through these steps, the first and the last only on Linux:
 *
 * 1. drawTinyFrame replaces that last frame with a one-pixel one.
 * 2. trimRendererMemory drops Chromium's caches.
 * 3. releaseDriverCache makes Mesa hand back the buffers that 1 and 2 freed.
 *
 * Measured for a 1560x940 window at 2x scale (Radeon 880M, Mesa 26.3): about 665 MiB while visible,
 * 530 MiB after step 2 alone and 160 MiB after all three, with playback continuing. Since the pages take
 * less themselves it is 220 to 270 MiB while visible and 80 MiB after all three. Chromium draws everything
 * again when the window is shown, a cost that quick hide/show cycles never pay.
 */
export const HIDDEN_WINDOW_TRIM_DELAY_MS = 2 * 60_000
/**
 * Pause between two steps. A busy computer needs up to a second to finish drawing or to free what a
 * step released, and Mesa keeps a freed buffer for another 0.5 s in case it is needed again.
 */
const STEP_DELAY_MS = 2000
/**
 * The driver shows two or three buffers in turn. It takes the one used last if it can, so one may be left over in
 * full size. That one is dropped after 200 pictures without it, which take 3.4 s on a screen with 60 a second.
 */
const TINY_FRAME_MS = 5000
const TINY_FRAME_INTERVAL_MS = 8
/** The last picture may still be on its way when the window is hidden. In full size it would get a new full-size buffer. */
const TINY_FRAME_END_MS = 500

export interface TrimTarget {
  isDestroyed: () => boolean
  debugger: Pick<Electron.Debugger, 'attach' | 'detach' | 'isAttached' | 'sendCommand'>
  executeJavaScript: (code: string) => Promise<unknown>
}

/**
 * One critical memory-pressure notification through the page's own DevTools protocol session.
 * The moderate level releases nothing.
 */
export const trimRendererMemory = async(contents: TrimTarget): Promise<boolean> => {
  if (contents.isDestroyed()) return false
  const session = contents.debugger
  // Share an existing session (DevTools opened by -odt) instead of failing on a second attach.
  const attachedHere = !session.isAttached()
  if (attachedHere) session.attach('1.3')
  try {
    await session.sendCommand('Memory.simulatePressureNotification', { level: 'critical' })
    return true
  } finally {
    if (attachedHere && !contents.isDestroyed() && session.isAttached()) session.detach()
  }
}

/**
 * Mesa looks for expired buffers in its cache only when another buffer is freed, which an idle GPU
 * process does not do. A canvas over 1 MiB (smaller ones come from a pool) allocates and frees one;
 * the second canvas makes sure that the release of the first has reached the GPU process.
 */
export const releaseDriverCache = async(contents: Pick<TrimTarget, 'isDestroyed' | 'executeJavaScript'>): Promise<void> => {
  if (contents.isDestroyed()) return
  await contents.executeJavaScript(`for (let i = 0; i < 2; i++) {
    const canvas = new OffscreenCanvas(1024, 1024)
    canvas.getContext('2d').fillRect(0, 0, 1024, 1024)
    canvas.transferToImageBitmap().close()
  }`)
}

type TinyFrameWindow = Pick<Electron.BrowserWindow, 'isDestroyed' | 'getNativeWindowHandle' | 'showInactive' | 'hide'> & {
  webContents: Pick<Electron.WebContents, 'invalidate'>
}

/**
 * Put a hidden X11 window on screen for TINY_FRAME_MS as a single pixel that the window manager
 * does not know about: no taskbar entry, no focus change. Only a window on screen draws, and each
 * frame replaces one of its full-size buffers.
 */
export const drawTinyFrame = async(window: TinyFrameWindow, shrink: typeof shrinkX11Window, isCancelled: () => boolean): Promise<void> => {
  const handle = window.getNativeWindowHandle()
  if (handle.length < 4) return
  const restore = await shrink(handle.readUInt32LE(0))
  if (!restore) return
  const wait = async(ms: number, step?: () => void) => {
    for (let elapsed = 0; elapsed < ms && !isCancelled() && !window.isDestroyed(); elapsed += TINY_FRAME_INTERVAL_MS) {
      step?.()
      await new Promise(resolve => setTimeout(resolve, TINY_FRAME_INTERVAL_MS))
    }
  }
  let restored = false
  try {
    if (!window.isDestroyed()) window.showInactive()
    await wait(TINY_FRAME_MS, () => { window.webContents.invalidate() })
  } finally {
    if (!window.isDestroyed()) window.hide()
    await wait(TINY_FRAME_END_MS)
    restored = await restore()
  }
  if (!restored && !window.isDestroyed()) throw new Error('window_size_restore_unconfirmed')
}

export interface HiddenWindowMemoryTrimmerDependencies {
  getTarget: () => TrimTarget | null
  isHidden: () => boolean
  setTimeout: (callback: () => void, ms: number) => unknown
  clearTimeout: (timer: unknown) => void
  logError: (message: string, reason: unknown) => void
  trim?: (target: TrimTarget) => Promise<boolean>
  drawTinyFrame?: (isCancelled: () => boolean) => Promise<void>
  releaseDriverCache?: (target: TrimTarget) => Promise<void>
  delayMs?: number
}

export const createHiddenWindowMemoryTrimmer = (deps: HiddenWindowMemoryTrimmerDependencies) => {
  const { trim = trimRendererMemory, drawTinyFrame, releaseDriverCache } = deps
  let timer: unknown = null
  /** Changes whenever the window is shown or hidden, so that a running step can tell. */
  let period = 0
  let wasShown = false
  /** Set while the one-pixel frame is up: what to run once it is gone. */
  let postponed: Array<() => void> | null = null

  const replaceLastFrame = async(draw: NonNullable<typeof drawTinyFrame>) => {
    if (!wasShown) return
    wasShown = false
    const callbacks: Array<() => void> = postponed = []
    try {
      await draw(() => callbacks.length > 0)
    } finally {
      postponed = null
      for (const callback of callbacks) callback()
    }
  }
  const onPage = (step: (target: TrimTarget) => Promise<unknown>) => async() => {
    const target = deps.getTarget()
    if (target) await step(target)
  }
  const steps: Array<() => Promise<unknown>> = [onPage(trim)]
  if (drawTinyFrame) steps.unshift(async() => replaceLastFrame(drawTinyFrame))
  if (releaseDriverCache) steps.push(onPage(releaseDriverCache))

  /** Run the steps one after another for as long as the window stays hidden. */
  const schedule = ([step, ...rest]: typeof steps, delayMs: number) => {
    const current = period
    timer = deps.setTimeout(() => {
      timer = null
      if (!deps.isHidden()) return
      void step().catch(error => { deps.logError('hidden_window_memory_trim_failed', error) }).then(() => {
        if (rest.length && current == period) schedule(rest, STEP_DELAY_MS)
      })
    }, delayMs)
    ;(timer as { unref?: () => void } | null)?.unref?.()
  }
  const cancel = () => {
    period++
    if (timer == null) return
    deps.clearTimeout(timer)
    timer = null
  }

  return {
    /** The window became hidden (or started hidden): release once if it is still hidden after the delay. */
    hidden() {
      cancel()
      schedule(steps, deps.delayMs ?? HIDDEN_WINDOW_TRIM_DELAY_MS)
    },
    shown() {
      cancel()
      wasShown = true
    },
    dispose: cancel,
    /** The window's show and hide events come from the one-pixel frame while this is true. */
    isDrawing: () => postponed != null,
    /**
     * While the one-pixel frame is up the window counts as visible: end the frame and run `callback`,
     * which opens the window, right after it. False when there is nothing to wait for.
     */
    postpone(callback: () => void) {
      postponed?.push(callback)
      return postponed != null
    },
  }
}
