import {
  MUSIC_URL_FALLBACK_TTL_MS,
  MUSIC_URL_MAX_TTL_MS,
  type AuthorizedMusicUrlKeyV1,
  type MusicUrlCacheValueV1,
} from '@common/storage/cache'
import { getMusicUrl, removeMusicUrl, saveMusicUrl } from '@renderer/utils/ipc'
import { getCacheProfile, registerCacheProfile } from '@common/performance/cacheProfile'

export interface PlaybackCacheHit {
  key: AuthorizedMusicUrlKeyV1
  quality: LX.Quality
  url: string
  reportedQuality?: LX.Quality
  expiresAtMs: number
  provisional: boolean
}

export interface PlaybackCacheCommitInput {
  key: AuthorizedMusicUrlKeyV1
  url: string
  reportedQuality?: LX.Quality
  origin: 'source' | 'cache'
  expiresAtMs?: number
}

export interface PlaybackUrlCacheMemoryEntry {
  value: MusicUrlCacheValueV1
  expiresAtMs: number
}

export type PlaybackCachePersistenceOperation = 'commit' | 'delete'

export interface PlaybackCachePersistenceFailure {
  operation: PlaybackCachePersistenceOperation
  errorName: string
  errorCode?: string
}

const SAFE_PERSISTENCE_ERROR_NAMES = new Set([
  'Error', 'TypeError', 'AbortError', 'DOMException',
])
const SAFE_PERSISTENCE_ERROR_CODES = new Set([
  'SQLITE_BUSY', 'SQLITE_LOCKED', 'SQLITE_READONLY', 'SQLITE_IOERR',
  'SQLITE_FULL', 'SQLITE_CANTOPEN', 'SQLITE_CORRUPT', 'SQLITE_NOTADB',
  'SQLITE_CONSTRAINT', 'ERR_IPC_CHANNEL_CLOSED',
  'cache_phase3_prerequisite_invalid', 'cache_target_invalid', 'cache_open_failed',
  'cache_schema_invalid', 'cache_integrity_failed', 'cache_operation_failed',
  'cache_close_failed', 'cache_delete_failed', 'cache_reopen_failed',
  'cache_capacity_unavailable',
])

export const toPlaybackCachePersistenceFailure = (
  operation: PlaybackCachePersistenceOperation,
  reason: unknown,
): PlaybackCachePersistenceFailure => {
  const record = typeof reason == 'object' && reason != null
    ? reason as { name?: unknown, code?: unknown }
    : {}
  const errorName = typeof record.name == 'string' && SAFE_PERSISTENCE_ERROR_NAMES.has(record.name)
    ? record.name
    : 'UnknownError'
  const errorCode = typeof record.code == 'string' && SAFE_PERSISTENCE_ERROR_CODES.has(record.code)
    ? record.code
    : undefined
  return { operation, errorName, ...(errorCode ? { errorCode } : {}) }
}

export type ReportPlaybackCachePersistenceFailure = (
  value: PlaybackCachePersistenceFailure,
) => void

export const observePlaybackCachePersistence = async(
  promise: Promise<void>,
  operation: PlaybackCachePersistenceOperation,
  report: ReportPlaybackCachePersistenceFailure,
): Promise<void> => {
  await promise.then(
    () => {},
    reason => {
      try {
        report(toPlaybackCachePersistenceFailure(operation, reason))
      } catch {}
    },
  )
}

export interface PlaybackUrlCache {
  configure: (maxEntries: number) => void
  adoptCacheGeneration: (generation: number) => void
  lookup: (key: AuthorizedMusicUrlKeyV1) => Promise<PlaybackCacheHit | null>
  tombstoneKey: (key: AuthorizedMusicUrlKeyV1) => Promise<void>
  commit: {
    (input: PlaybackCacheCommitInput): Promise<void>
    (
      key: AuthorizedMusicUrlKeyV1,
      url: string,
      reportedQuality?: LX.Quality,
      options?: { origin?: 'source' | 'cache', expiresAtMs?: number },
    ): Promise<void>
  }
  invalidateQualityRange: (key: AuthorizedMusicUrlKeyV1) => Promise<void>
  getPlaybackQualityOrder: (requested: LX.Quality) => LX.Quality[]
}

interface PlaybackUrlCacheDependencies {
  read: (key: AuthorizedMusicUrlKeyV1) => Promise<MusicUrlCacheValueV1 | string | null | undefined>
  save: (key: AuthorizedMusicUrlKeyV1, value: MusicUrlCacheValueV1, providerExpiresAtMs?: number) => Promise<void>
  remove: (key: AuthorizedMusicUrlKeyV1) => Promise<void>
  memory?: Map<string, PlaybackUrlCacheMemoryEntry>
  now?: () => number
}

const ORDERED_PLAYBACK_QUALITIES: LX.Quality[] = ['flac24bit', 'flac', '320k', '128k']

export const getPlaybackQualityOrder = (requested: LX.Quality): LX.Quality[] => {
  const index = ORDERED_PLAYBACK_QUALITIES.indexOf(requested)
  if (index >= 0) return ORDERED_PLAYBACK_QUALITIES.slice(index)
  return requested == '128k' ? ['128k'] : [requested, '128k']
}

const getKeyId = (key: AuthorizedMusicUrlKeyV1) => JSON.stringify([
  key.authorization.version,
  key.authorization.provider,
  key.authorization.accountScope,
  key.authorization.generation,
  key.sourceTrackId,
  key.quality,
])

const withQuality = (key: AuthorizedMusicUrlKeyV1, quality: LX.Quality): AuthorizedMusicUrlKeyV1 => ({
  ...key,
  quality,
})

const normalizePersistedValue = (
  persisted: MusicUrlCacheValueV1 | string | null | undefined,
  nowMs: number,
): MusicUrlCacheValueV1 | null => {
  if (persisted == null) return null
  if (typeof persisted == 'string') {
    if (!persisted) return null
    return {
      url: persisted,
      reportedQuality: null,
      expiresAtMs: nowMs + MUSIC_URL_FALLBACK_TTL_MS,
    }
  }
  if (typeof persisted.url != 'string' || !persisted.url) return null
  const expiresAtMs = typeof persisted.expiresAtMs == 'number' && Number.isSafeInteger(persisted.expiresAtMs) && persisted.expiresAtMs >= 0
    ? persisted.expiresAtMs
    : nowMs + MUSIC_URL_FALLBACK_TTL_MS
  return {
    url: persisted.url,
    reportedQuality: persisted.reportedQuality ?? null,
    expiresAtMs,
  }
}

export const createPlaybackUrlCache = (deps: PlaybackUrlCacheDependencies): PlaybackUrlCache => {
  const validatedMemory = deps.memory ?? new Map<string, PlaybackUrlCacheMemoryEntry>()
  const now = deps.now ?? Date.now
  const tombstones = new Set<string>()
  const revisions = new Map<string, number>()
  const persistenceTails = new Map<string, Promise<void>>()
  const readers = new Map<string, number>()
  const confirmedDeletes = new Set<string>()
  let maxEntries: number = getCacheProfile().playbackEntries
  let cacheGeneration = 0

  const cleanupMetadata = (keyId: string) => {
    if (readers.has(keyId) || persistenceTails.has(keyId)) return
    if (tombstones.has(keyId) && !confirmedDeletes.has(keyId)) return
    revisions.delete(keyId)
    tombstones.delete(keyId)
    confirmedDeletes.delete(keyId)
  }
  const pruneMemory = () => {
    for (const keyId of validatedMemory.keys()) {
      if (validatedMemory.size <= maxEntries) break
      if (readers.has(keyId) || persistenceTails.has(keyId)) continue
      validatedMemory.delete(keyId)
      cleanupMetadata(keyId)
    }
  }
  const configure = (limit: number) => {
    maxEntries = Math.max(0, limit)
    pruneMemory()
  }

  const incrementRevision = (key: string) => {
    revisions.set(key, (revisions.get(key) ?? 0) + 1)
  }
  const enqueueKeyOperation = async<T>(key: string, operation: () => Promise<T>): Promise<T> => {
    const previous = persistenceTails.get(key) ?? Promise.resolve()
    const current = previous.then(operation, operation)
    const tail = current.then(() => {}, () => {})
    persistenceTails.set(key, tail)
    void tail.then(() => {
      if (persistenceTails.get(key) == tail) persistenceTails.delete(key)
      cleanupMetadata(key)
      pruneMemory()
    })
    return current
  }
  const hit = (
    key: AuthorizedMusicUrlKeyV1,
    quality: LX.Quality,
    value: MusicUrlCacheValueV1,
    provisional: boolean,
  ): PlaybackCacheHit => ({
    key: { ...key, authorization: { ...key.authorization } },
    quality,
    url: value.url,
    ...(value.reportedQuality == null ? {} : { reportedQuality: value.reportedQuality }),
    expiresAtMs: value.expiresAtMs,
    provisional,
  })

  const adoptCacheGeneration = (generation: number): void => {
    if (!Number.isSafeInteger(generation) || generation <= cacheGeneration) return
    cacheGeneration = generation
    validatedMemory.clear()
    tombstones.clear()
    revisions.clear()
    confirmedDeletes.clear()
  }

  const lookup = async(key: AuthorizedMusicUrlKeyV1): Promise<PlaybackCacheHit | null> => {
    const startingGeneration = cacheGeneration
    const quality = key.quality as LX.Quality
    const candidateKey = withQuality(key, quality)
    const keyId = getKeyId(candidateKey)
    if (tombstones.has(keyId)) return null
    readers.set(keyId, (readers.get(keyId) ?? 0) + 1)
    try {
      const revision = revisions.get(keyId) ?? 0
      const memoryEntry = validatedMemory.get(keyId)
      if (memoryEntry != null) {
        if (memoryEntry.expiresAtMs <= now()) {
          validatedMemory.delete(keyId)
        } else {
          validatedMemory.delete(keyId)
          validatedMemory.set(keyId, memoryEntry)
          await Promise.resolve()
          if (startingGeneration != cacheGeneration) return null
          if (tombstones.has(keyId)) return null
          const currentMemoryEntry = validatedMemory.get(keyId)
          if ((revisions.get(keyId) ?? 0) != revision || currentMemoryEntry != memoryEntry) {
            if (currentMemoryEntry != null && currentMemoryEntry.expiresAtMs > now()) {
              return hit(candidateKey, quality, { ...currentMemoryEntry.value }, false)
            }
            if (currentMemoryEntry != null) validatedMemory.delete(keyId)
            return null
          }
          if (memoryEntry.expiresAtMs <= now()) {
            validatedMemory.delete(keyId)
          } else {
            return hit(candidateKey, quality, { ...memoryEntry.value }, false)
          }
        }
      }

      const value = await enqueueKeyOperation(keyId, async() => {
        const persisted = await deps.read(candidateKey)
        const readNow = now()
        const normalized = normalizePersistedValue(persisted, readNow)
        return normalized != null && normalized.expiresAtMs > readNow ? normalized : null
      })
      if (startingGeneration != cacheGeneration) return null
      if (tombstones.has(keyId)) return null
      if ((revisions.get(keyId) ?? 0) != revision) {
        const currentMemoryEntry = validatedMemory.get(keyId)
        if (currentMemoryEntry != null && currentMemoryEntry.expiresAtMs > now()) {
          return hit(candidateKey, quality, { ...currentMemoryEntry.value }, false)
        }
        return null
      }
      if (value && value.expiresAtMs > now()) return hit(candidateKey, quality, { ...value }, true)
      return null
    } finally {
      const count = (readers.get(keyId) ?? 1) - 1
      if (count) readers.set(keyId, count)
      else readers.delete(keyId)
      cleanupMetadata(keyId)
      pruneMemory()
    }
  }
  const tombstoneKey = async(key: AuthorizedMusicUrlKeyV1): Promise<void> => {
    const keyId = getKeyId(key)
    incrementRevision(keyId)
    tombstones.add(keyId)
    confirmedDeletes.delete(keyId)
    validatedMemory.delete(keyId)
    const revision = revisions.get(keyId)
    const generation = cacheGeneration
    await enqueueKeyOperation(keyId, async() => {
      await deps.remove(key)
      if (generation == cacheGeneration && revisions.get(keyId) == revision) confirmedDeletes.add(keyId)
    })
  }
  const commit: PlaybackUrlCache['commit'] = async(
    keyOrInput: AuthorizedMusicUrlKeyV1 | PlaybackCacheCommitInput,
    urlArg?: string,
    reportedQualityArg?: LX.Quality,
    optionsArg?: { origin?: 'source' | 'cache', expiresAtMs?: number },
  ): Promise<void> => {
    const normalized: PlaybackCacheCommitInput = 'key' in keyOrInput
      ? keyOrInput
      : {
          key: keyOrInput,
          url: urlArg ?? '',
          ...(reportedQualityArg == null ? {} : { reportedQuality: reportedQualityArg }),
          origin: optionsArg?.origin ?? 'source',
          ...(optionsArg?.expiresAtMs == null ? {} : { expiresAtMs: optionsArg.expiresAtMs }),
        }
    const { key, url, reportedQuality, origin } = normalized
    const startingGeneration = cacheGeneration
    const keyId = getKeyId(key)
    const currentNow = now()
    const expiresAtMs = typeof normalized.expiresAtMs == 'number' &&
      Number.isSafeInteger(normalized.expiresAtMs) && normalized.expiresAtMs >= 0
      ? Math.min(normalized.expiresAtMs, currentNow + MUSIC_URL_MAX_TTL_MS)
      : currentNow + MUSIC_URL_FALLBACK_TTL_MS
    incrementRevision(keyId)
    tombstones.delete(keyId)
    confirmedDeletes.delete(keyId)
    const value: MusicUrlCacheValueV1 = { url, reportedQuality: reportedQuality ?? null, expiresAtMs }
    validatedMemory.delete(keyId)
    validatedMemory.set(keyId, { value: { ...value }, expiresAtMs })
    if (origin == 'cache') {
      pruneMemory()
      cleanupMetadata(keyId)
      return
    }
    await enqueueKeyOperation(keyId, async() => {
      if (startingGeneration != cacheGeneration) return
      await deps.save(key, { ...value }, expiresAtMs)
      if (startingGeneration != cacheGeneration) await deps.remove(key)
    })
  }
  const invalidateQualityRange = async(key: AuthorizedMusicUrlKeyV1): Promise<void> => {
    await Promise.all(getPlaybackQualityOrder(key.quality as LX.Quality).map(async quality => (
      tombstoneKey(withQuality(key, quality))
    )))
  }

  return { configure, adoptCacheGeneration, lookup, tombstoneKey, commit, invalidateQualityRange, getPlaybackQualityOrder }
}

export const playbackUrlCache = createPlaybackUrlCache({
  read: getMusicUrl,
  save: saveMusicUrl,
  remove: removeMusicUrl,
})
registerCacheProfile(profile => { playbackUrlCache.configure(profile.playbackEntries) })
