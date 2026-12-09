import type Database from 'better-sqlite3'

/**
 * Page cache per long-lived connection, in KiB.
 *
 * better-sqlite3 is compiled with SQLITE_DEFAULT_CACHE_SIZE=-16000, so without this every connection
 * may keep ~16 MB of pages in the main process for the whole session (startup checks and list scans
 * fill it). 2 MiB matches SQLite's own default; evicted pages are re-read from the OS page cache.
 */
export const SQLITE_PAGE_CACHE_KIB = 2048

export const applyConnectionMemoryLimits = (db: Pick<Database.Database, 'pragma'>) => {
  db.pragma(`cache_size = -${SQLITE_PAGE_CACHE_KIB}`)
}
