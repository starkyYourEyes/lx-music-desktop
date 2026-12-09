/**
 * Releases what a hidden main window's renderer keeps for drawing (raster tiles, decoded images
 * and the GPU-side resources they own) once the window has stayed hidden for a while.
 *
 * Hiding the window to the tray frees almost nothing on its own: measured ~215 MiB of GPU driver
 * memory for the hidden window, ~106 MiB after one critical memory-pressure notification, with
 * playback continuing (no pause or error media events). Chromium re-rasterizes on demand when the
 * window is shown again, so only windows hidden longer than HIDDEN_WINDOW_TRIM_DELAY_MS are trimmed
 * and quick hide/show cycles never pay that cost. The moderate pressure level released nothing.
 */
export const HIDDEN_WINDOW_TRIM_DELAY_MS = 2 * 60_000

export interface TrimTarget {
  isDestroyed: () => boolean
  debugger: Pick<Electron.Debugger, 'attach' | 'detach' | 'isAttached' | 'sendCommand'>
}

/** One critical memory-pressure notification through the page's own DevTools protocol session. */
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

export interface HiddenWindowMemoryTrimmerDependencies {
  getTarget: () => TrimTarget | null
  isHidden: () => boolean
  setTimeout: (callback: () => void, ms: number) => unknown
  clearTimeout: (timer: unknown) => void
  logError: (message: string, reason: unknown) => void
  trim?: (target: TrimTarget) => Promise<boolean>
  delayMs?: number
}

export const createHiddenWindowMemoryTrimmer = (deps: HiddenWindowMemoryTrimmerDependencies) => {
  const trim = deps.trim ?? trimRendererMemory
  let timer: unknown = null
  const cancel = () => {
    if (timer == null) return
    deps.clearTimeout(timer)
    timer = null
  }
  return {
    /** The window became hidden (or started hidden): trim once if it is still hidden after the delay. */
    hidden() {
      cancel()
      timer = deps.setTimeout(() => {
        timer = null
        if (!deps.isHidden()) return
        const target = deps.getTarget()
        if (!target || target.isDestroyed()) return
        void trim(target).catch(error => { deps.logError('hidden_window_memory_trim_failed', error) })
      }, deps.delayMs ?? HIDDEN_WINDOW_TRIM_DELAY_MS)
      ;(timer as { unref?: () => void } | null)?.unref?.()
    },
    /** The window is visible again before the delay elapsed: nothing to release. */
    shown: cancel,
    dispose: cancel,
  }
}
