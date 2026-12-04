import type Database from 'better-sqlite3'
import {
  MUSIC_URL_FALLBACK_TTL_MS,
  MUSIC_URL_MAX_TTL_MS,
  type MusicUrlAccountInvalidationV1,
  type MusicUrlDeleteInputV1,
  type MusicUrlGetInputV1,
  type MusicUrlInvalidationResultV1,
  type MusicUrlCacheValueV1,
  type MusicUrlPutInputV1,
  type MusicUrlSourceInvalidationV1,
} from '../../../../../common/storage/cache'
import {
  parseMusicUrlAccountInvalidation,
  parseMusicUrlDeleteInput,
  parseMusicUrlGetInput,
  parseMusicUrlPutInput,
  parseMusicUrlSourceInvalidation,
  isMusicUrlQuality,
} from '../../../../../common/storage/cacheValidation'
import { runCacheImmediate, runCacheRead, runCacheWrite, type CacheReadResult, type CacheWriteResult } from '../../cacheDb'
import { scheduleCachePruneAfterWrite } from '../cacheLifecycle/prune'

const expiryFor = (input: MusicUrlPutInputV1): number => {
  if (input.providerExpiresAtMs != null) {
    // Provider/URL-derived expiries can be signing timestamps or far-future values; never trust beyond the cap.
    const cap = input.nowMs + MUSIC_URL_MAX_TTL_MS
    return Number.isSafeInteger(cap) ? Math.min(input.providerExpiresAtMs, cap) : input.providerExpiresAtMs
  }
  const expiry = input.nowMs + MUSIC_URL_FALLBACK_TTL_MS
  if (!Number.isSafeInteger(expiry)) {
    const error = new Error('music_url_input_invalid') as Error & { code: 'music_url_input_invalid' }
    error.code = 'music_url_input_invalid'
    throw error
  }
  return expiry
}

interface MusicUrlRow {
  url: string
  reportedQuality: LX.Quality | null
  expiresAtMs: number
}

export const musicUrlGetSync = (db: Database.Database, input: MusicUrlGetInputV1): MusicUrlCacheValueV1 | null => {
  const parsed = parseMusicUrlGetInput(input)
  const row = db.prepare(`
    SELECT url, reported_quality AS reportedQuality, expires_at_ms AS expiresAtMs FROM music_urls
    WHERE provider = ? AND account_scope = ? AND source_track_id = ? AND quality = ?
  `).get(parsed.provider, parsed.accountScope, parsed.sourceTrackId, parsed.quality) as MusicUrlRow | undefined
  if (row == null) return null
  if (typeof row.url != 'string' || row.url.length == 0 ||
    (row.reportedQuality != null && !isMusicUrlQuality(row.reportedQuality)) ||
    !Number.isSafeInteger(row.expiresAtMs) || row.expiresAtMs < 0) {
    // A single malformed row is disposable cache data: drop it instead of disabling the cache.
    db.prepare(`
      DELETE FROM music_urls
      WHERE provider = ? AND account_scope = ? AND source_track_id = ? AND quality = ?
    `).run(parsed.provider, parsed.accountScope, parsed.sourceTrackId, parsed.quality)
    return null
  }
  // A row expiring beyond the cap from now means the clock moved backwards; treat it as stale.
  if (row.expiresAtMs <= parsed.nowMs || row.expiresAtMs - parsed.nowMs > MUSIC_URL_MAX_TTL_MS) return null
  db.prepare(`
    UPDATE music_urls
    SET last_accessed_at_ms = CASE WHEN last_accessed_at_ms > ? THEN last_accessed_at_ms ELSE ? END
    WHERE provider = ? AND account_scope = ? AND source_track_id = ? AND quality = ?
  `).run(parsed.nowMs, parsed.nowMs, parsed.provider, parsed.accountScope, parsed.sourceTrackId, parsed.quality)
  return { url: row.url, reportedQuality: row.reportedQuality, expiresAtMs: row.expiresAtMs }
}

export const musicUrlGet = async(input: MusicUrlGetInputV1): Promise<CacheReadResult<MusicUrlCacheValueV1>> => {
  parseMusicUrlGetInput(input)
  return runCacheRead(db => musicUrlGetSync(db, input))
}

export const musicUrlPutSync = (db: Database.Database, input: MusicUrlPutInputV1): void => {
  const parsed = parseMusicUrlPutInput(input)
  const expiresAtMs = expiryFor(parsed)
  db.prepare(`
    INSERT INTO music_urls(
      provider, account_scope, source_track_id, quality, url, reported_quality,
      expires_at_ms, created_at_ms, last_accessed_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider, account_scope, source_track_id, quality) DO UPDATE SET
      url = excluded.url,
      reported_quality = excluded.reported_quality,
      expires_at_ms = excluded.expires_at_ms,
      created_at_ms = excluded.created_at_ms,
      last_accessed_at_ms = excluded.last_accessed_at_ms
  `).run(
    parsed.provider, parsed.accountScope, parsed.sourceTrackId, parsed.quality, parsed.url, parsed.reportedQuality ?? null,
    expiresAtMs, parsed.nowMs, parsed.nowMs,
  )
}

export const musicUrlPut = async(input: MusicUrlPutInputV1): Promise<CacheWriteResult> => {
  expiryFor(parseMusicUrlPutInput(input))
  const result = await runCacheWrite(db => { musicUrlPutSync(db, input) })
  if (result.status == 'stored') scheduleCachePruneAfterWrite('musicUrls')
  return result
}

export const musicUrlDelete = async(input: MusicUrlDeleteInputV1): Promise<CacheWriteResult> => {
  const parsed = parseMusicUrlDeleteInput(input)
  return runCacheWrite(db => {
    db.prepare(`
      DELETE FROM music_urls
      WHERE provider = ? AND account_scope = ? AND source_track_id = ? AND quality = ?
    `).run(parsed.provider, parsed.accountScope, parsed.sourceTrackId, parsed.quality)
  })
}

export const musicUrlInvalidateAccount = async(input: MusicUrlAccountInvalidationV1): Promise<MusicUrlInvalidationResultV1> => {
  const parsed = parseMusicUrlAccountInvalidation(input)
  const result = await runCacheImmediate(db => db.prepare(`
    DELETE FROM music_urls WHERE provider = ? AND account_scope = ?
  `).run(parsed.provider, parsed.accountScope).changes)
  return result.status == 'completed'
    ? { status: 'completed', deletedRows: result.value }
    : result
}

export const musicUrlInvalidateSource = async(input: MusicUrlSourceInvalidationV1): Promise<number> => {
  const parsed = parseMusicUrlSourceInvalidation(input)
  const result = await runCacheImmediate(db => db.prepare('DELETE FROM music_urls WHERE provider = ?').run(parsed.provider).changes)
  return result.status == 'completed' ? result.value : 0
}

export const musicUrlClear = async(): Promise<CacheWriteResult> => {
  const result = await runCacheImmediate(db => { db.prepare('DELETE FROM music_urls').run() })
  return result.status == 'completed' ? { status: 'stored' } : result
}

// eslint-disable-next-line @typescript-eslint/promise-function-async -- Preserve the returned cache-operation promise identity.
export const musicUrlCount = (): Promise<CacheReadResult<number>> => runCacheRead(db =>
  (db.prepare('SELECT count(*) AS count FROM music_urls').get() as { count: number }).count,
)
