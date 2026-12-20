import type Database from 'better-sqlite3'
import {
  AUDIO_CACHE_DEFAULT_MAX_BYTES,
  AUDIO_CACHE_PARTIAL_MAX_IDLE_MS,
  type AudioCacheEntryStateV1,
  type AudioCacheEntryV1,
  type AudioCacheKeyV1,
  type AudioCachePromoteCompleteInputV1,
  type AudioCachePruneInputV1,
  type AudioCachePruneResultV1,
  type AudioCacheStatsV1,
  type AudioCacheUpsertPartialInputV1,
} from '../../../../../common/storage/cache'
import { QUALITY_ORDER } from '../../../../../common/utils/quality'
import { isMusicUrlQuality } from '../../../../../common/storage/cacheValidation'
import {
  normalizeByteRanges,
  parseByteRangesJson,
  sumByteRanges,
} from '../../../../../common/utils/byteRanges'
import {
  runCacheImmediate,
  runCacheRead,
  runCacheWrite,
  type CacheExecutionResult,
  type CacheReadResult,
  type CacheWriteResult,
} from '../../cacheDb'

const ONLINE_SOURCES = new Set<LX.OnlineSource>(['kw', 'kg', 'tx', 'wy', 'mg'])
const FILE_KEY_PATTERN = /^[0-9a-f]{64}$/
const SAFE_EXT_PATTERN = /^[a-z0-9]{1,8}$/

interface AudioCacheRow {
  provider: string
  sourceTrackId: string
  quality: string
  qualityConfirmed: number | null
  fileKey: string
  state: AudioCacheEntryStateV1
  ext: string
  mimeType: string
  totalBytes: number
  storedBytes: number
  rangesJson: string
  etag: string | null
  lastModified: string | null
  createdAtMs: number
  lastAccessedAtMs: number
}

const invalidAudioCacheInput = (): Error & { code: 'audio_cache_input_invalid' } =>
  Object.assign(new Error('audio_cache_input_invalid'), { code: 'audio_cache_input_invalid' as const })

const assertValidKey = (key: AudioCacheKeyV1): void => {
  if (key == null || typeof key != 'object' ||
    !ONLINE_SOURCES.has(key.provider) ||
    typeof key.sourceTrackId != 'string' || key.sourceTrackId.trim().length == 0 ||
    !isMusicUrlQuality(key.quality)) {
    throw invalidAudioCacheInput()
  }
}

const assertSafeNonNegativeInt = (value: unknown): number => {
  if (typeof value != 'number' || !Number.isSafeInteger(value) || value < 0) throw invalidAudioCacheInput()
  return value
}

const assertValidFileKey = (value: unknown): string => {
  if (typeof value != 'string' || !FILE_KEY_PATTERN.test(value)) throw invalidAudioCacheInput()
  return value
}

const assertValidExt = (value: unknown): string => {
  if (typeof value != 'string' || !SAFE_EXT_PATTERN.test(value)) throw invalidAudioCacheInput()
  return value
}

const rowToEntry = (row: AudioCacheRow): AudioCacheEntryV1 => {
  if (!ONLINE_SOURCES.has(row.provider as LX.OnlineSource) || !isMusicUrlQuality(row.quality) ||
    !FILE_KEY_PATTERN.test(row.fileKey) || (row.state != 'partial' && row.state != 'complete')) {
    throw new Error('audio_cache_row_invalid')
  }
  const ranges = parseByteRangesJson(row.rangesJson, row.totalBytes > 0 ? row.totalBytes : undefined)
  if (ranges == null) throw new Error('audio_cache_row_invalid')
  return {
    provider: row.provider as LX.OnlineSource,
    sourceTrackId: row.sourceTrackId,
    quality: row.quality,
    qualityConfirmed: row.qualityConfirmed === 1,
    fileKey: row.fileKey,
    state: row.state,
    ext: row.ext,
    mimeType: row.mimeType,
    totalBytes: row.totalBytes,
    storedBytes: row.storedBytes,
    ranges,
    etag: row.etag,
    lastModified: row.lastModified,
    createdAtMs: row.createdAtMs,
    lastAccessedAtMs: row.lastAccessedAtMs,
  }
}

/** Parses a row; a malformed row is disposable cache data, so it is deleted and treated as a miss. */
const readRowOrDrop = (db: Database.Database, row: AudioCacheRow): AudioCacheEntryV1 | null => {
  try {
    return rowToEntry(row)
  } catch {
    db.prepare(`
      DELETE FROM audio_cache_entries WHERE provider = ? AND source_track_id = ? AND quality = ?
    `).run(row.provider, row.sourceTrackId, row.quality)
    return null
  }
}

const SELECT_COLUMNS = `
  provider,
  source_track_id AS sourceTrackId,
  quality,
  quality_confirmed AS qualityConfirmed,
  file_key AS fileKey,
  state,
  ext,
  mime_type AS mimeType,
  total_bytes AS totalBytes,
  stored_bytes AS storedBytes,
  ranges_json AS rangesJson,
  etag,
  last_modified AS lastModified,
  created_at_ms AS createdAtMs,
  last_accessed_at_ms AS lastAccessedAtMs
`

export const audioCacheGetSync = (
  db: Database.Database,
  input: AudioCacheKeyV1 & { nowMs?: number },
): AudioCacheEntryV1 | null => {
  assertValidKey(input)
  const row = db.prepare(`
    SELECT ${SELECT_COLUMNS}
    FROM audio_cache_entries
    WHERE provider = ? AND source_track_id = ? AND quality = ?
  `).get(input.provider, input.sourceTrackId, input.quality) as AudioCacheRow | undefined
  if (row == null) return null
  const entry = readRowOrDrop(db, row)
  if (entry == null) return null
  if (input.nowMs != null) {
    const nowMs = assertSafeNonNegativeInt(input.nowMs)
    if (nowMs > entry.lastAccessedAtMs) {
      db.prepare(`
        UPDATE audio_cache_entries
        SET last_accessed_at_ms = ?
        WHERE provider = ? AND source_track_id = ? AND quality = ?
      `).run(nowMs, input.provider, input.sourceTrackId, input.quality)
      entry.lastAccessedAtMs = nowMs
    }
  }
  return entry
}

export const audioCacheGet = async(
  input: AudioCacheKeyV1 & { nowMs?: number },
): Promise<CacheReadResult<AudioCacheEntryV1>> => {
  // Reject bad input before the gate: a throw inside it would close the whole cache database.
  assertValidKey(input)
  if (input.nowMs != null) assertSafeNonNegativeInt(input.nowMs)
  return runCacheRead(db => audioCacheGetSync(db, input))
}

const assertValidTrack = (input: { provider: LX.OnlineSource, sourceTrackId: string, maxQuality?: LX.Quality }): void => {
  if (!ONLINE_SOURCES.has(input.provider) || (input.maxQuality != null && !isMusicUrlQuality(input.maxQuality)) ||
    typeof input.sourceTrackId != 'string' || !input.sourceTrackId.trim()) {
    throw invalidAudioCacheInput()
  }
}

export const audioCacheFindBestCompleteSync = (
  db: Database.Database,
  input: { provider: LX.OnlineSource, sourceTrackId: string, maxQuality?: LX.Quality, nowMs?: number },
): AudioCacheEntryV1 | null => {
  assertValidTrack(input)
  const rows = db.prepare(`
    SELECT ${SELECT_COLUMNS}
    FROM audio_cache_entries
    WHERE provider = ? AND source_track_id = ? AND state = 'complete'
  `).all(input.provider, input.sourceTrackId) as AudioCacheRow[]
  const minRank = input.maxQuality == null ? 0 : QUALITY_ORDER.indexOf(input.maxQuality)
  const entries = rows.map(row => readRowOrDrop(db, row)).filter((entry): entry is AudioCacheEntryV1 =>
    entry != null && QUALITY_ORDER.indexOf(entry.quality) >= minRank,
  )
  if (entries.length == 0) return null
  entries.sort((left, right) => {
    const leftRank = QUALITY_ORDER.indexOf(left.quality)
    const rightRank = QUALITY_ORDER.indexOf(right.quality)
    return (leftRank == -1 ? 999 : leftRank) - (rightRank == -1 ? 999 : rightRank)
  })
  const best = entries[0]
  if (input.nowMs != null) {
    const nowMs = assertSafeNonNegativeInt(input.nowMs)
    if (nowMs > best.lastAccessedAtMs) {
      db.prepare(`
        UPDATE audio_cache_entries
        SET last_accessed_at_ms = ?
        WHERE provider = ? AND source_track_id = ? AND quality = ?
      `).run(nowMs, best.provider, best.sourceTrackId, best.quality)
      best.lastAccessedAtMs = nowMs
    }
  }
  return best
}

export const audioCacheFindBestComplete = async(
  input: { provider: LX.OnlineSource, sourceTrackId: string, maxQuality?: LX.Quality, nowMs?: number },
): Promise<CacheReadResult<AudioCacheEntryV1>> => {
  // Reject bad input before the gate: a throw inside it would close the whole cache database.
  assertValidTrack(input)
  if (input.nowMs != null) assertSafeNonNegativeInt(input.nowMs)
  return runCacheRead(db => audioCacheFindBestCompleteSync(db, input))
}

const validateUpsertPartialInput = (input: AudioCacheUpsertPartialInputV1) => {
  assertValidKey(input)
  const fileKey = assertValidFileKey(input.fileKey)
  const ext = assertValidExt(input.ext)
  if (typeof input.mimeType != 'string' || !input.mimeType.trim()) throw invalidAudioCacheInput()
  const totalBytes = assertSafeNonNegativeInt(input.totalBytes)
  const nowMs = assertSafeNonNegativeInt(input.nowMs)
  const normalizedRanges = normalizeByteRanges(input.ranges)
  const storedBytes = sumByteRanges(normalizedRanges)
  if (totalBytes > 0 && storedBytes > totalBytes) throw invalidAudioCacheInput()
  const rangesJson = JSON.stringify(normalizedRanges)

  return { fileKey, ext, totalBytes, nowMs, storedBytes, rangesJson }
}

export const audioCacheUpsertPartialSync = (
  db: Database.Database,
  input: AudioCacheUpsertPartialInputV1,
): void => {
  const { fileKey, ext, totalBytes, nowMs, storedBytes, rangesJson } = validateUpsertPartialInput(input)
  db.prepare(`
    INSERT INTO audio_cache_entries(
      provider, source_track_id, quality, quality_confirmed, file_key, state, ext, mime_type,
      total_bytes, stored_bytes, ranges_json, etag, last_modified, created_at_ms, last_accessed_at_ms
    ) VALUES (?, ?, ?, ?, ?, 'partial', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider, source_track_id, quality) DO UPDATE SET
      quality_confirmed = excluded.quality_confirmed,
      file_key = excluded.file_key,
      state = 'partial',
      ext = excluded.ext,
      mime_type = excluded.mime_type,
      total_bytes = excluded.total_bytes,
      stored_bytes = excluded.stored_bytes,
      ranges_json = excluded.ranges_json,
      etag = excluded.etag,
      last_modified = excluded.last_modified,
      created_at_ms = CASE WHEN audio_cache_entries.created_at_ms <= excluded.last_accessed_at_ms
        THEN audio_cache_entries.created_at_ms ELSE excluded.created_at_ms END,
      last_accessed_at_ms = excluded.last_accessed_at_ms
  `).run(
    input.provider,
    input.sourceTrackId,
    input.quality,
    input.qualityConfirmed === true ? 1 : 0,
    fileKey,
    ext,
    input.mimeType,
    totalBytes,
    storedBytes,
    rangesJson,
    input.etag,
    input.lastModified,
    nowMs,
    nowMs,
  )
}

export const audioCacheUpsertPartial = async(
  input: AudioCacheUpsertPartialInputV1,
): Promise<CacheWriteResult> => {
  // Invalid input rejects here, outside the cache gate, instead of closing cache.db.
  validateUpsertPartialInput(input)
  return runCacheWrite(db => { audioCacheUpsertPartialSync(db, input) })
}

const validatePromoteCompleteInput = (input: AudioCachePromoteCompleteInputV1) => {
  assertValidKey(input)
  const fileKey = assertValidFileKey(input.fileKey)
  const ext = assertValidExt(input.ext)
  if (typeof input.mimeType != 'string' || !input.mimeType.trim()) throw invalidAudioCacheInput()
  const totalBytes = assertSafeNonNegativeInt(input.totalBytes)
  if (totalBytes <= 0) throw invalidAudioCacheInput()
  const nowMs = assertSafeNonNegativeInt(input.nowMs)
  const rangesJson = JSON.stringify([[0, totalBytes]])
  return { fileKey, ext, totalBytes, nowMs, rangesJson }
}

export const audioCachePromoteCompleteSync = (
  db: Database.Database,
  input: AudioCachePromoteCompleteInputV1,
): void => {
  const { fileKey, ext, totalBytes, nowMs, rangesJson } = validatePromoteCompleteInput(input)

  db.prepare(`
    INSERT INTO audio_cache_entries(
      provider, source_track_id, quality, quality_confirmed, file_key, state, ext, mime_type,
      total_bytes, stored_bytes, ranges_json, etag, last_modified, created_at_ms, last_accessed_at_ms
    ) VALUES (?, ?, ?, ?, ?, 'complete', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider, source_track_id, quality) DO UPDATE SET
      quality_confirmed = excluded.quality_confirmed,
      file_key = excluded.file_key,
      state = 'complete',
      ext = excluded.ext,
      mime_type = excluded.mime_type,
      total_bytes = excluded.total_bytes,
      stored_bytes = excluded.stored_bytes,
      ranges_json = excluded.ranges_json,
      etag = excluded.etag,
      last_modified = excluded.last_modified,
      created_at_ms = CASE WHEN audio_cache_entries.created_at_ms <= excluded.last_accessed_at_ms
        THEN audio_cache_entries.created_at_ms ELSE excluded.created_at_ms END,
      last_accessed_at_ms = excluded.last_accessed_at_ms
  `).run(
    input.provider,
    input.sourceTrackId,
    input.quality,
    input.qualityConfirmed === true ? 1 : 0,
    fileKey,
    ext,
    input.mimeType,
    totalBytes,
    totalBytes,
    rangesJson,
    input.etag,
    input.lastModified,
    nowMs,
    nowMs,
  )
}

export const audioCachePromoteComplete = async(
  input: AudioCachePromoteCompleteInputV1,
): Promise<CacheWriteResult> => {
  validatePromoteCompleteInput(input)
  return runCacheWrite(db => { audioCachePromoteCompleteSync(db, input) })
}

export const audioCacheDelete = async(
  input: AudioCacheKeyV1,
): Promise<CacheWriteResult> => {
  assertValidKey(input)
  return runCacheWrite(db => {
    db.prepare(`
      DELETE FROM audio_cache_entries
      WHERE provider = ? AND source_track_id = ? AND quality = ?
    `).run(input.provider, input.sourceTrackId, input.quality)
  })
}

export const audioCacheStatsSync = (
  db: Database.Database,
  maxBytes: number = AUDIO_CACHE_DEFAULT_MAX_BYTES,
): AudioCacheStatsV1 => {
  const row = db.prepare(`
    SELECT
      coalesce(sum(CASE WHEN state = 'complete' THEN 1 ELSE 0 END), 0) AS completeCount,
      coalesce(sum(CASE WHEN state = 'partial' THEN 1 ELSE 0 END), 0) AS partialCount,
      coalesce(sum(stored_bytes), 0) AS storedBytes
    FROM audio_cache_entries
  `).get() as { completeCount: number, partialCount: number, storedBytes: number }
  return {
    completeCount: row.completeCount,
    partialCount: row.partialCount,
    storedBytes: row.storedBytes,
    maxBytes,
  }
}

export const audioCacheStats = async(
  maxBytes: number = AUDIO_CACHE_DEFAULT_MAX_BYTES,
): Promise<CacheReadResult<AudioCacheStatsV1>> => runCacheRead(db => audioCacheStatsSync(db, maxBytes))

export const audioCacheListFileKeys = async(): Promise<CacheReadResult<Array<{ fileKey: string, ext: string, state: AudioCacheEntryStateV1 }>>> =>
  runCacheRead(db => db.prepare(`
    SELECT file_key AS fileKey, ext, state FROM audio_cache_entries
  `).all() as Array<{ fileKey: string, ext: string, state: AudioCacheEntryStateV1 }>)

export const audioCacheClear = async(): Promise<CacheExecutionResult<Array<{ fileKey: string, ext: string, state: AudioCacheEntryStateV1 }>>> =>
  runCacheImmediate(db => {
    const entries = db.prepare(`
      SELECT file_key AS fileKey, ext, state FROM audio_cache_entries
    `).all() as Array<{ fileKey: string, ext: string, state: AudioCacheEntryStateV1 }>
    db.prepare('DELETE FROM audio_cache_entries').run()
    return entries
  })

export const audioCachePruneSync = (
  db: Database.Database,
  input: AudioCachePruneInputV1,
): { deletedCount: number, deletedBytes: number, deletedEntries: Array<{ fileKey: string, ext: string, state: AudioCacheEntryStateV1 }> } => {
  const nowMs = assertSafeNonNegativeInt(input.nowMs)
  const maxBytes = assertSafeNonNegativeInt(input.maxBytes)
  const partialMaxIdleMs = assertSafeNonNegativeInt(input.partialMaxIdleMs ?? AUDIO_CACHE_PARTIAL_MAX_IDLE_MS)
  const batchSize = Math.max(1, Math.min(500, Math.floor(input.batchSize ?? 100)))
  // Entries still being written by live stream sessions must not lose their row or files mid-write.
  const protectedJson = JSON.stringify((input.protectedFileKeys ?? []).filter(key => typeof key == 'string'))

  const deletedEntries: Array<{ fileKey: string, ext: string, state: AudioCacheEntryStateV1 }> = []
  let deletedBytes = 0

  const removeStmt = db.prepare(`
    DELETE FROM audio_cache_entries
    WHERE provider = ? AND source_track_id = ? AND quality = ?
  `)

  // 1. Reclaim idle partial fragments older than partialMaxIdleMs first
  const partialThreshold = nowMs >= partialMaxIdleMs ? nowMs - partialMaxIdleMs : -1
  if (partialThreshold >= 0) {
    while (true) {
      const stalePartials = db.prepare(`
        SELECT provider, source_track_id AS sourceTrackId, quality, file_key AS fileKey, ext, state, stored_bytes AS storedBytes
        FROM audio_cache_entries
        WHERE state = 'partial' AND last_accessed_at_ms <= ?
          AND file_key NOT IN (SELECT value FROM json_each(?))
        ORDER BY last_accessed_at_ms, created_at_ms, provider COLLATE BINARY, source_track_id COLLATE BINARY, quality COLLATE BINARY
        LIMIT ?
      `).all(partialThreshold, protectedJson, batchSize) as Array<{
        provider: string
        sourceTrackId: string
        quality: string
        fileKey: string
        ext: string
        state: AudioCacheEntryStateV1
        storedBytes: number
      }>
      if (stalePartials.length == 0) break
      for (const row of stalePartials) {
        if (removeStmt.run(row.provider, row.sourceTrackId, row.quality).changes == 1) {
          deletedBytes += row.storedBytes
          deletedEntries.push({ fileKey: row.fileKey, ext: row.ext, state: row.state })
        }
      }
      if (stalePartials.length < batchSize) break
    }
  }

  // 2. Evict LRU entries while total stored_bytes exceeds maxBytes (partial fragments before complete entries)
  let totalStored = (db.prepare(`
    SELECT coalesce(sum(stored_bytes), 0) AS total FROM audio_cache_entries
  `).get() as { total: number }).total

  while (totalStored > maxBytes) {
    const candidates = db.prepare(`
      SELECT provider, source_track_id AS sourceTrackId, quality, file_key AS fileKey, ext, state, stored_bytes AS storedBytes
      FROM audio_cache_entries
      WHERE file_key NOT IN (SELECT value FROM json_each(?))
      ORDER BY CASE WHEN state = 'partial' THEN 0 ELSE 1 END,
        last_accessed_at_ms, created_at_ms, provider COLLATE BINARY, source_track_id COLLATE BINARY, quality COLLATE BINARY
      LIMIT ?
    `).all(protectedJson, batchSize) as Array<{
      provider: string
      sourceTrackId: string
      quality: string
      fileKey: string
      ext: string
      state: AudioCacheEntryStateV1
      storedBytes: number
    }>
    if (candidates.length == 0) break
    let removedInBatch = 0
    for (const row of candidates) {
      if (totalStored <= maxBytes) break
      if (removeStmt.run(row.provider, row.sourceTrackId, row.quality).changes == 1) {
        totalStored -= row.storedBytes
        deletedBytes += row.storedBytes
        deletedEntries.push({ fileKey: row.fileKey, ext: row.ext, state: row.state })
        removedInBatch++
      }
    }
    if (removedInBatch == 0) break
  }

  return {
    deletedCount: deletedEntries.length,
    deletedBytes,
    deletedEntries,
  }
}

export const audioCachePrune = async(
  input: AudioCachePruneInputV1,
): Promise<AudioCachePruneResultV1> => {
  const result = await runCacheImmediate(db => audioCachePruneSync(db, input))
  return result.status == 'completed'
    ? { status: 'completed', ...result.value }
    : result
}
