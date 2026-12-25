import { log } from '@common/utils'
import { collectOwnGarbage } from '@main/utils/heap'

/** By then the work that left the garbage is over: the app has started or the next song plays. */
const CLEANING_DELAY_MS = 30_000
const CLEANING_INTERVAL_MS = 5 * 60_000

/**
 * Collects the garbage of the main process from time to time while the app is in use.
 *
 * The process has two JavaScript heaps, its own and that of the database worker, and V8 lets garbage
 * lie in both until they are full: starting the app leaves about 110 MiB. The pages are left out.
 * Chromium looks after them, so a cleaning saves less than 10 MiB there, but stops what moves for up
 * to 0.3 s.
 */
export default () => {
  let timer: NodeJS.Timeout | null = null
  let lastCleanedAt = -Infinity

  const clean = () => {
    timer = null
    lastCleanedAt = performance.now()
    for (const cleaning of [collectOwnGarbage(), global.lx.worker.dbService.collectGarbage()]) {
      cleaning.catch(error => { log.warn('memory_cleaning_failed', error) })
    }
  }
  const schedule = () => {
    timer ??= setTimeout(clean, Math.max(CLEANING_DELAY_MS, lastCleanedAt + CLEANING_INTERVAL_MS - performance.now()))
  }

  global.lx.event_app.on('main_window_inited', schedule)
  global.lx.event_app.on('main_window_hide', schedule)
  // Sent with every line of the lyrics and with each new song
  global.lx.event_app.on('player_status', schedule)
}
