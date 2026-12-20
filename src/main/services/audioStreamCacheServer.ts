import crypto from 'node:crypto'
import http from 'node:http'
import { fetch as undiciFetch, ProxyAgent } from 'undici'
import { AudioHeaderProbe, type AudioHeader } from '../../common/utils/audioHeader'
import {
  AUDIO_CACHE_DEFAULT_MAX_BYTES,
  type AudioCacheCompletedEventV1,
  type AudioCacheEntryStateV1,
  type AudioCacheEntryV1,
  type AudioCacheKeyV1,
  type AudioCachePromoteCompleteInputV1,
  type AudioCachePruneInputV1,
  type AudioCachePruneResultV1,
  type AudioCacheStatsV1,
  type AudioCacheUpsertPartialInputV1,
  type ByteRangeTuple,
  type CacheExecutionResultV1,
  type CacheReadResultV1,
  type CacheWriteResultV1,
} from '../../common/storage/cache'
import {
  isCompleteRange,
  mergeByteRange,
  planByteRangeSegments,
  sumByteRanges,
} from '../../common/utils/byteRanges'
import type { AudioCachePartWriter, AudioCacheStorage } from './audioCacheStorage'

export interface AudioCacheDatabaseBridge {
  audioCacheGet: (input: AudioCacheKeyV1 & { nowMs?: number }) => Promise<CacheReadResultV1<AudioCacheEntryV1>>
  audioCacheFindBestComplete: (input: {
    provider: LX.OnlineSource
    sourceTrackId: string
    maxQuality?: LX.Quality
    nowMs?: number
  }) => Promise<CacheReadResultV1<AudioCacheEntryV1>>
  audioCacheUpsertPartial: (input: AudioCacheUpsertPartialInputV1) => Promise<CacheWriteResultV1>
  audioCachePromoteComplete: (input: AudioCachePromoteCompleteInputV1) => Promise<CacheWriteResultV1>
  audioCacheDelete: (input: AudioCacheKeyV1) => Promise<CacheWriteResultV1>
  audioCachePrune: (input: AudioCachePruneInputV1) => Promise<AudioCachePruneResultV1>
  audioCacheClear: () => Promise<CacheExecutionResultV1<Array<{ fileKey: string, ext: string, state: AudioCacheEntryStateV1 }>>>
  audioCacheStats: (maxBytes?: number) => Promise<CacheReadResultV1<AudioCacheStatsV1>>
  audioCacheListFileKeys: () => Promise<CacheReadResultV1<Array<{ fileKey: string, ext: string, state: AudioCacheEntryStateV1 }>>>
}

export interface StreamSessionRegistrationInput {
  provider: LX.OnlineSource
  sourceTrackId: string
  quality: LX.Quality
  qualityConfirmed?: boolean
  upstreamUrl: string
  musicInfo: LX.Music.MusicInfoOnline
}

export interface RegisteredStreamSession {
  token: string
  proxyUrl: string
}

export interface AudioStreamCacheServer {
  /**
   * Call once settings and cache.db are ready: adopts the configured cache directory as the
   * migration source for later switches and removes cache files that have no database row.
   */
  initialize: () => Promise<void>
  registerStreamSession: (input: StreamSessionRegistrationInput) => Promise<RegisteredStreamSession>
  getStreamAudioHeader: (token: string) => AudioHeader | null
  confirmSessionValidated: (token: string) => Promise<void>
  abortStreamSession: (token: string, options?: { discardPartial?: boolean }) => Promise<void>
  lookupCompleteFile: (input: AudioCacheKeyV1) => Promise<{ filePath: string, entry: AudioCacheEntryV1 } | null>
  findBestCompleteFile: (input: {
    provider: LX.OnlineSource
    sourceTrackId: string
    maxQuality?: LX.Quality
  }) => Promise<{ filePath: string, entry: AudioCacheEntryV1 } | null>
  getStats: () => Promise<AudioCacheStatsV1>
  pruneNow: (maxBytesOverride?: number) => Promise<void>
  deleteEntry: (input: AudioCacheKeyV1) => Promise<void>
  switchCacheDir: () => Promise<void>
  reconcileOrphans: () => Promise<void>
  clearAll: () => Promise<void>
  copyCompleteToDownload: (input: AudioCacheKeyV1 & { targetPath: string, allowedRootDir: string }) => Promise<boolean>
  close: () => Promise<void>
}

interface TrackCacheState {
  provider: LX.OnlineSource
  sourceTrackId: string
  quality: LX.Quality
  qualityConfirmed?: boolean
  fileKey: string
  state: 'empty' | 'partial' | 'complete'
  ext: string
  mimeType: string
  totalBytes: number
  ranges: ByteRangeTuple[]
  etag: string | null
  lastModified: string | null
  completeFilePath: string | null
  promotedEventEmitted: boolean
  /** Bumped when the files are reset; a stream that started before then must stop recording. */
  generation: number
}

interface StreamSessionRecord {
  token: string
  header?: AudioHeaderProbe
  fileKey: string
  provider: LX.OnlineSource
  sourceTrackId: string
  quality: LX.Quality
  qualityConfirmed?: boolean
  upstreamUrl: string
  musicInfo: LX.Music.MusicInfoOnline
  validated: boolean
  aborted: boolean
  /** Last time a request for this session started or finished; sessions expire an hour after it. */
  lastUsedAtMs: number
  activeControllers: Set<AbortController>
  activeStreams: Set<Promise<void>>
}

// Probe only bytes already being served, without keeping the backing network buffer.
const observeHeader = (session: StreamSessionRecord, offset: number, bytes: Uint8Array) => {
  if (session.header?.finished) return
  if (!session.header) {
    if (offset != 0) return
    session.header = new AudioHeaderProbe()
  }
  session.header.push(offset, bytes)
}

const SESSION_TTL_MS = 60 * 60 * 1000
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Origin, Accept, Content-Type',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type',
  'Accept-Ranges': 'bytes',
}

const inferExtensionAndMime = (
  contentType: string | null,
  upstreamUrl: string,
  quality: LX.Quality,
): { ext: string, mimeType: string } => {
  const ct = (contentType ?? '').split(';')[0].trim().toLowerCase()
  if (ct == 'audio/flac' || ct == 'audio/x-flac') return { ext: 'flac', mimeType: 'audio/flac' }
  if (ct == 'audio/wav' || ct == 'audio/x-wav' || ct == 'audio/wave') return { ext: 'wav', mimeType: 'audio/wav' }
  if (ct == 'audio/ape' || ct == 'audio/x-ape' || ct == 'audio/x-monkeys-audio') return { ext: 'ape', mimeType: 'audio/ape' }
  if (ct == 'audio/mp4' || ct == 'audio/x-m4a' || ct == 'audio/aac') return { ext: 'm4a', mimeType: 'audio/mp4' }
  if (ct == 'audio/ogg') return { ext: 'ogg', mimeType: 'audio/ogg' }
  if (ct == 'audio/mpeg' || ct == 'audio/mp3') return { ext: 'mp3', mimeType: 'audio/mpeg' }

  try {
    const pathname = new URL(upstreamUrl).pathname.toLowerCase()
    if (pathname.endsWith('.flac')) return { ext: 'flac', mimeType: 'audio/flac' }
    if (pathname.endsWith('.wav')) return { ext: 'wav', mimeType: 'audio/wav' }
    if (pathname.endsWith('.ape')) return { ext: 'ape', mimeType: 'audio/ape' }
    if (pathname.endsWith('.m4a') || pathname.endsWith('.mp4')) return { ext: 'm4a', mimeType: 'audio/mp4' }
    if (pathname.endsWith('.ogg')) return { ext: 'ogg', mimeType: 'audio/ogg' }
    if (pathname.endsWith('.mp3')) return { ext: 'mp3', mimeType: 'audio/mpeg' }
  } catch {}

  if (['flac', 'flac24bit', 'master', 'atmos_plus', 'atmos'].includes(quality)) return { ext: 'flac', mimeType: 'audio/flac' }
  if (quality == 'wav') return { ext: 'wav', mimeType: 'audio/wav' }
  if (quality == 'ape') return { ext: 'ape', mimeType: 'audio/ape' }
  return { ext: 'mp3', mimeType: 'audio/mpeg' }
}

const parseRangeHeader = (
  rangeHeader: string | undefined,
  totalBytes: number,
): { start: number, end: number, isPartial: boolean } | null => {
  if (!rangeHeader) return { start: 0, end: totalBytes, isPartial: false }
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
  if (!match) return null
  const [, rawStart, rawEnd] = match
  if (!rawStart && !rawEnd) return null
  if (!rawStart) {
    const suffix = Number(rawEnd)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null
    const start = Math.max(0, totalBytes - suffix)
    return { start, end: totalBytes, isPartial: true }
  }
  const start = Number(rawStart)
  const endInclusive = rawEnd ? Math.min(Number(rawEnd), totalBytes - 1) : totalBytes - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(endInclusive) ||
    start < 0 || start >= totalBytes || endInclusive < start) {
    return null
  }
  return { start, end: endInclusive + 1, isPartial: true }
}

const parseContentRange = (header: string | null): { start: number, endInclusive: number, total: number } | null => {
  if (!header) return null
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(header.trim())
  if (!match) return null
  const start = Number(match[1])
  const endInclusive = Number(match[2])
  const total = Number(match[3])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(endInclusive) || !Number.isSafeInteger(total) ||
    start < 0 || endInclusive < start || total <= endInclusive) {
    return null
  }
  return { start, endInclusive, total }
}

/**
 * Offset of the first body byte of an upstream response. A 200 body always starts at 0; a 206
 * without a usable Content-Range has unknown offsets (null) and must never be written to cache.
 */
const resolveBodyStart = (
  response: { status: number, headers: { get: (name: string) => string | null } },
  contentRange: ReturnType<typeof parseContentRange>,
): number | null => {
  // A content-coded body is decoded by fetch, so its byte offsets no longer match the headers.
  const encoding = response.headers.get('content-encoding')?.trim().toLowerCase()
  if (encoding && encoding != 'identity') return null
  return response.status == 200 ? 0 : contentRange?.start ?? null
}

/** True when an upstream reply describes another file than the cached one (size or ETag changed). */
const describesDifferentFile = (
  response: { status: number, headers: { get: (name: string) => string | null } },
  contentRange: ReturnType<typeof parseContentRange>,
  state: { totalBytes: number, etag: string | null },
): boolean => {
  const contentLengthHeader = Number(response.headers.get('content-length') ?? '0')
  const upstreamTotal = contentRange?.total ?? (response.status == 200 && contentLengthHeader > 0 ? contentLengthHeader : 0)
  const upstreamEtag = response.headers.get('etag')
  const totalChanged = upstreamTotal > 0 && upstreamTotal != state.totalBytes
  const etagChanged = Boolean(state.etag && upstreamEtag && state.etag != upstreamEtag)
  return totalChanged || etagChanged
}

const isLoopbackUrl = (rawUrl: string): boolean => {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    return host == '127.0.0.1' || host == 'localhost' || host == '::1' || host == '[::1]'
  } catch {
    return false
  }
}

const writeChunkToResponse = async(res: http.ServerResponse, chunk: Uint8Array): Promise<boolean> => {
  if (res.destroyed || res.writableEnded) return false
  if (res.write(chunk)) return true
  return new Promise<boolean>(resolve => {
    const onDrain = () => { cleanup(); resolve(true) }
    const onClose = () => { cleanup(); resolve(false) }
    const cleanup = () => {
      res.off('drain', onDrain)
      res.off('close', onClose)
      res.off('error', onClose)
    }
    res.once('drain', onDrain)
    res.once('close', onClose)
    res.once('error', onClose)
  })
}

export const createAudioStreamCacheServer = ({
  storage,
  db,
  getMaxBytes = () => AUDIO_CACHE_DEFAULT_MAX_BYTES,
  getProxyConfig,
  onEntryCompleted,
  now = Date.now,
}: {
  storage: AudioCacheStorage
  db: AudioCacheDatabaseBridge
  getMaxBytes?: () => number
  getProxyConfig?: () => { host: string, port: number } | null
  onEntryCompleted?: (event: AudioCacheCompletedEventV1) => void
  now?: () => number
}): AudioStreamCacheServer => {
  const sessions = new Map<string, StreamSessionRecord>()
  const trackStates = new Map<string, TrackCacheState>()
  const trackLocks = new Map<string, Promise<void>>()

  let server: http.Server | null = null
  let serverPort = 0
  let serverStarting: Promise<number> | null = null
  let cachedProxyKey = ''
  let cachedProxyAgent: ProxyAgent | null = null
  // Re-baselined by initialize(): at construction time the app settings may not be loaded yet.
  // switchCacheDir() advances it only after migrating, so it always names the directory that
  // holds the recorded cache files.
  let currentAudioCacheRoot = storage.getAudioCacheRoot()

  /** False while the configured directory differs from the one the cache files live in. */
  const isCacheRootSettled = (): boolean => storage.getAudioCacheRoot() == currentAudioCacheRoot
  // clearAll() deletes every file it listed, including any a stream would start writing meanwhile.
  let clearsInProgress = 0
  /**
   * False while the recorded files are being moved (dir switch) or deleted (clear): nothing may
   * record ranges then, and a file that cannot be found is not evidence the entry is gone.
   */
  const isCacheUsable = (): boolean => clearsInProgress == 0 && isCacheRootSettled()

  const liveSessionFileKeys = (): Set<string> => {
    const keys = new Set<string>()
    for (const session of sessions.values()) {
      if (!session.aborted) keys.add(session.fileKey)
    }
    return keys
  }

  const withTrackLock = async<T>(fileKey: string, fn: () => Promise<T>): Promise<T> => {
    const previous = trackLocks.get(fileKey) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>(resolve => { release = resolve })
    const tail = previous.then(async() => current)
    trackLocks.set(fileKey, tail)
    await previous
    try {
      return await fn()
    } finally {
      release()
      if (trackLocks.get(fileKey) == tail) trackLocks.delete(fileKey)
    }
  }

  const getDispatcher = (upstreamUrl: string): ProxyAgent | undefined => {
    if (isLoopbackUrl(upstreamUrl)) return undefined
    const proxy = getProxyConfig?.()
    if (!proxy?.host || !proxy.port) return undefined
    const proxyUrl = `http://${proxy.host}:${proxy.port}`
    if (cachedProxyKey != proxyUrl || cachedProxyAgent == null) {
      cachedProxyKey = proxyUrl
      cachedProxyAgent = new ProxyAgent(proxyUrl)
    }
    return cachedProxyAgent
  }

  const sweepExpiredSessions = () => {
    const cutoff = now() - SESSION_TTL_MS
    for (const [token, session] of sessions) {
      if (session.activeStreams.size == 0 && session.lastUsedAtMs < cutoff) {
        sessions.delete(token)
      }
    }
  }

  const loadTrackState = async(
    provider: LX.OnlineSource,
    sourceTrackId: string,
    quality: LX.Quality,
    fileKey: string,
  ): Promise<TrackCacheState> => {
    const cached = trackStates.get(fileKey)
    if (cached != null) return cached

    const dbEntry = await db.audioCacheGet({ provider, sourceTrackId, quality, nowMs: now() })
    if (dbEntry.status == 'hit') {
      const entry = dbEntry.value
      if (entry.state == 'complete') {
        const verifiedPath = await storage.verifyCompleteFile(entry.fileKey, entry.ext, entry.totalBytes)
        if (verifiedPath != null) {
          const state: TrackCacheState = {
            provider,
            sourceTrackId,
            quality,
            qualityConfirmed: entry.qualityConfirmed === true,
            fileKey: entry.fileKey,
            state: 'complete',
            ext: entry.ext,
            mimeType: entry.mimeType,
            totalBytes: entry.totalBytes,
            ranges: [[0, entry.totalBytes]],
            etag: entry.etag,
            lastModified: entry.lastModified,
            completeFilePath: verifiedPath,
            promotedEventEmitted: true,
            generation: 0,
          }
          trackStates.set(fileKey, state)
          return state
        }
        await db.audioCacheDelete({ provider, sourceTrackId, quality }).catch(() => {})
      } else if (entry.state == 'partial') {
        const partFile = await storage.verifyPartFile(entry.fileKey)
        if (partFile != null && entry.totalBytes > 0 && entry.ranges.length > 0) {
          const maxRangeEnd = entry.ranges[entry.ranges.length - 1][1]
          if (partFile.size >= maxRangeEnd) {
            const state: TrackCacheState = {
              provider,
              sourceTrackId,
              quality,
              qualityConfirmed: entry.qualityConfirmed === true,
              fileKey: entry.fileKey,
              state: 'partial',
              ext: entry.ext,
              mimeType: entry.mimeType,
              totalBytes: entry.totalBytes,
              ranges: [...entry.ranges],
              etag: entry.etag,
              lastModified: entry.lastModified,
              completeFilePath: null,
              promotedEventEmitted: false,
              generation: 0,
            }
            trackStates.set(fileKey, state)
            return state
          }
        }
        // Promotion renames .part before recording completion; a crash or failed DB write in
        // between leaves a complete file behind a full-range partial row. Adopt it.
        if (partFile == null && entry.totalBytes > 0 && isCompleteRange(entry.ranges, entry.totalBytes)) {
          const adoptedPath = await storage.verifyCompleteFile(entry.fileKey, entry.ext, entry.totalBytes)
          if (adoptedPath != null) {
            await db.audioCachePromoteComplete({
              provider,
              sourceTrackId,
              quality,
              qualityConfirmed: entry.qualityConfirmed === true,
              fileKey: entry.fileKey,
              ext: entry.ext,
              mimeType: entry.mimeType,
              totalBytes: entry.totalBytes,
              etag: entry.etag,
              lastModified: entry.lastModified,
              nowMs: now(),
            }).catch(() => {})
            const state: TrackCacheState = {
              provider,
              sourceTrackId,
              quality,
              qualityConfirmed: entry.qualityConfirmed === true,
              fileKey: entry.fileKey,
              state: 'complete',
              ext: entry.ext,
              mimeType: entry.mimeType,
              totalBytes: entry.totalBytes,
              ranges: [[0, entry.totalBytes]],
              etag: entry.etag,
              lastModified: entry.lastModified,
              completeFilePath: adoptedPath,
              promotedEventEmitted: true,
              generation: 0,
            }
            trackStates.set(fileKey, state)
            return state
          }
        }
        await storage.deleteEntryFiles(entry.fileKey, entry.ext)
        await db.audioCacheDelete({ provider, sourceTrackId, quality }).catch(() => {})
      }
    }

    const fallback = inferExtensionAndMime(null, '', quality)
    const emptyState: TrackCacheState = {
      provider,
      sourceTrackId,
      quality,
      fileKey,
      state: 'empty',
      ext: fallback.ext,
      mimeType: fallback.mimeType,
      totalBytes: 0,
      ranges: [],
      etag: null,
      lastModified: null,
      completeFilePath: null,
      promotedEventEmitted: false,
      generation: 0,
    }
    trackStates.set(fileKey, emptyState)
    return emptyState
  }

  const pruneNow = async(maxBytesOverride?: number): Promise<void> => {
    const maxBytes = maxBytesOverride ?? getMaxBytes()
    const result = await db.audioCachePrune({
      nowMs: now(),
      maxBytes,
      protectedFileKeys: [...liveSessionFileKeys()],
    })
    if (result.status != 'completed') return
    for (const deleted of result.deletedEntries) {
      await withTrackLock(deleted.fileKey, async() => {
        // A session registered after the prune query keeps its in-memory state; the row is
        // re-created on its next persist, so only unowned entries lose their files.
        if (liveSessionFileKeys().has(deleted.fileKey)) return
        trackStates.delete(deleted.fileKey)
        await storage.deleteEntryFiles(deleted.fileKey, deleted.ext)
      })
    }
  }

  const persistOrPromoteLocked = async(
    session: StreamSessionRecord,
    state: TrackCacheState,
  ): Promise<void> => {
    if (state.state == 'complete' || session.qualityConfirmed !== state.qualityConfirmed) return
    // Correct the container before promotion, never the requested tier or strict eligibility.
    const codec = session.header?.result?.codec
    // Raw ADTS has no extension in the download archive schema. Keep the existing inference for it.
    if (codec && codec != 'AAC') {
      state.ext = codec == 'Opus' || codec == 'Vorbis' ? 'ogg' : codec.toLowerCase()
      state.mimeType = codec == 'MP3' ? 'audio/mpeg' : codec == 'M4A' ? 'audio/mp4' : 'audio/' + state.ext
    }
    if (session.aborted) {
      if (state.ranges.length > 0 && state.totalBytes > 0) {
        await db.audioCacheUpsertPartial({
          provider: state.provider,
          sourceTrackId: state.sourceTrackId,
          quality: state.quality,
          qualityConfirmed: state.qualityConfirmed === true,
          fileKey: state.fileKey,
          ext: state.ext,
          mimeType: state.mimeType,
          totalBytes: state.totalBytes,
          storedBytes: sumByteRanges(state.ranges),
          ranges: state.ranges,
          etag: state.etag,
          lastModified: state.lastModified,
          nowMs: now(),
        })
      }
      return
    }

    let finalPath: string | null = null
    if (session.validated && state.totalBytes > 0 && isCompleteRange(state.ranges, state.totalBytes)) {
      // A failed promotion (rename blocked, disk error) keeps the fragments as a partial entry below.
      finalPath = await storage.promotePartToComplete(state.fileKey, state.ext, state.totalBytes).catch(() => null)
    }
    if (finalPath != null) {
      const promoted = await db.audioCachePromoteComplete({
        provider: state.provider,
        sourceTrackId: state.sourceTrackId,
        quality: state.quality,
        qualityConfirmed: state.qualityConfirmed === true,
        fileKey: state.fileKey,
        ext: state.ext,
        mimeType: state.mimeType,
        totalBytes: state.totalBytes,
        etag: state.etag,
        lastModified: state.lastModified,
        nowMs: now(),
      })
      state.state = 'complete'
      state.completeFilePath = finalPath
      if (promoted.status != 'stored') {
        // The file is complete on disk but unrecorded. Keep a full-range partial row so the next
        // load adopts the complete file instead of treating the missing .part as corruption.
        await db.audioCacheUpsertPartial({
          provider: state.provider,
          sourceTrackId: state.sourceTrackId,
          quality: state.quality,
          qualityConfirmed: state.qualityConfirmed === true,
          fileKey: state.fileKey,
          ext: state.ext,
          mimeType: state.mimeType,
          totalBytes: state.totalBytes,
          storedBytes: state.totalBytes,
          ranges: [[0, state.totalBytes]],
          etag: state.etag,
          lastModified: state.lastModified,
          nowMs: now(),
        })
        return
      }
      if (!state.promotedEventEmitted) {
        state.promotedEventEmitted = true
        try {
          onEntryCompleted?.({
            provider: state.provider,
            sourceTrackId: state.sourceTrackId,
            quality: state.quality,
            qualityConfirmed: state.qualityConfirmed === true,
            ext: state.ext,
            musicInfo: session.musicInfo,
          })
        } catch {}
      }
      void pruneNow().catch(() => {})
      return
    }

    if (state.ranges.length > 0 && state.totalBytes > 0) {
      state.state = 'partial'
      await db.audioCacheUpsertPartial({
        provider: state.provider,
        sourceTrackId: state.sourceTrackId,
        quality: state.quality,
        qualityConfirmed: state.qualityConfirmed === true,
        fileKey: state.fileKey,
        ext: state.ext,
        mimeType: state.mimeType,
        totalBytes: state.totalBytes,
        storedBytes: sumByteRanges(state.ranges),
        ranges: state.ranges,
        etag: state.etag,
        lastModified: state.lastModified,
        nowMs: now(),
      })
    }
  }

  const resetTrackStateLocked = async(state: TrackCacheState): Promise<void> => {
    await storage.deleteEntryFiles(state.fileKey, state.ext)
    await db.audioCacheDelete({
      provider: state.provider,
      sourceTrackId: state.sourceTrackId,
      quality: state.quality,
    }).catch(() => {})
    state.state = 'empty'
    state.totalBytes = 0
    state.ranges = []
    state.etag = null
    state.lastModified = null
    state.completeFilePath = null
    state.promotedEventEmitted = false
    state.generation++
    for (const session of sessions.values()) {
      if (session.fileKey == state.fileKey) session.header = undefined
    }
  }

  const openUpstream = async(
    session: StreamSessionRecord,
    rangeHeader: string | undefined,
    controller: AbortController,
  ) => {
    // fetch already sends `Accept-Encoding: identity` with a Range header; encoded replies that
    // ignore it are relayed uncached (see resolveBodyStart).
    const headers: Record<string, string> = {}
    if (rangeHeader) headers.Range = rangeHeader
    const dispatcher = getDispatcher(session.upstreamUrl)
    return undiciFetch(session.upstreamUrl, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: controller.signal,
      ...(dispatcher ? { dispatcher } : {}),
    })
  }

  const streamLocalFileRange = async(
    session: StreamSessionRecord,
    state: TrackCacheState,
    filePath: string,
    start: number,
    end: number,
    res: http.ServerResponse,
    isDisconnected: () => boolean,
  ): Promise<boolean> => {
    const generation = state.generation
    const fs = await import('node:fs/promises')
    const handle = await fs.open(filePath, 'r')
    let cursor = start
    try {
      const chunkSize = 64 * 1024
      const buf = Buffer.allocUnsafe(chunkSize)
      while (cursor < end && !isDisconnected()) {
        const toRead = Math.min(chunkSize, end - cursor)
        const { bytesRead } = await handle.read(buf, 0, toRead, cursor)
        if (bytesRead <= 0) break
        const slice = buf.subarray(0, bytesRead)
        if (state.generation == generation) observeHeader(session, cursor, slice)
        const ok = await writeChunkToResponse(res, slice)
        if (!ok) break
        cursor += bytesRead
      }
    } finally {
      await handle.close()
    }
    return cursor >= end
  }

  const streamUpstreamSegment = async(
    session: StreamSessionRecord,
    response: Awaited<ReturnType<typeof undiciFetch>>,
    segmentStart: number,
    segmentEnd: number,
    upstreamStart: number,
    state: TrackCacheState,
    res: http.ServerResponse,
    isDisconnected: () => boolean,
    onBeforeFinalChunk?: () => Promise<void>,
  ): Promise<number> => {
    // Resolves with the first byte of [segmentStart, segmentEnd) not forwarded to the client.
    const body = response.body
    if (!body) return segmentStart
    const reader = body.getReader()
    let offset = upstreamStart
    // Next byte the client expects; bytes are only ever forwarded contiguously from here.
    let nextForward = segmentStart
    let flushedBeforeFinalChunk = false
    // Caching is best effort: once a write fails, keep relaying without recording ranges.
    let cacheWritable = true
    // One handle for the whole segment: opening it validates the directory synchronously, which
    // would block the main process on every 16-64 KB chunk.
    let writer: Promise<AudioCachePartWriter> | null = null
    const closeWriter = async() => {
      const current = writer
      writer = null
      await current?.then(async opened => opened.close()).catch(() => {})
    }
    // A reset (the upstream file changed) deleted the file this body was being written into, and
    // the body itself is the old version: none of its bytes may be recorded afterwards.
    const generation = state.generation
    const cacheChunk = async(chunkStart: number, chunkEnd: number, value: Uint8Array) => {
      try {
        if (state.generation != generation) throw new Error('audio_cache_track_reset')
        writer ??= storage.openPartWriter(state.fileKey)
        await (await writer).write(chunkStart, value)
        if (state.generation != generation) throw new Error('audio_cache_track_reset')
      } catch {
        cacheWritable = false
        await closeWriter()
        return
      }
      state.ranges = mergeByteRange(state.ranges, chunkStart, chunkEnd)
      if (state.state == 'empty') state.state = 'partial'
    }
    // A body that started before the segment (an ignored Range) is read to its end to fill the cache.
    const readsPastSegment = upstreamStart != segmentStart
    try {
      for (;;) {
        if (nextForward >= segmentEnd && !readsPastSegment) break
        if (isDisconnected()) break
        const { done, value: received } = await reader.read()
        if (done) return nextForward
        if (!received || received.byteLength == 0) continue

        const chunkStart = offset
        let chunkEnd = offset + received.byteLength
        offset = chunkEnd
        // Never record bytes past the known total: a lying upstream must not overflow the ranges.
        if (state.totalBytes > 0 && chunkEnd > state.totalBytes) {
          if (chunkStart >= state.totalBytes) break
          chunkEnd = state.totalBytes
        }
        const value = received.subarray(0, chunkEnd - chunkStart)
        if (state.generation == generation) observeHeader(session, chunkStart, value)

        // Persist every received byte at its exact offset in .part, unless a directory switch or a
        // clear is under way: the bytes would land in a file about to be overwritten or deleted.
        if (cacheWritable && isCacheUsable()) await cacheChunk(chunkStart, chunkEnd, value)

        const reachedSegmentEnd = chunkEnd >= segmentEnd
        if (reachedSegmentEnd && !flushedBeforeFinalChunk && onBeforeFinalChunk) {
          flushedBeforeFinalChunk = true
          // The final chunk may complete the file: let the persist promote it with no handle open.
          await closeWriter()
          await onBeforeFinalChunk()
        }

        // Forward only the overlap with [nextForward, segmentEnd) to the HTTP response
        const forwardEnd = Math.min(chunkEnd, segmentEnd)
        if (forwardEnd > nextForward) {
          // Upstream skipped bytes the client still expects: sending later bytes would misalign them.
          if (chunkStart > nextForward) break
          const slice = value.subarray(nextForward - chunkStart, forwardEnd - chunkStart)
          if (!await writeChunkToResponse(res, slice)) break
          nextForward = forwardEnd
        }
      }
      await reader.cancel().catch(() => {})
      return nextForward
    } finally {
      try { reader.releaseLock() } catch {}
      await closeWriter()
    }
  }

  const relayUncached = async(
    session: StreamSessionRecord,
    response: Awaited<ReturnType<typeof undiciFetch>>,
    res: http.ServerResponse,
    headOnly: boolean,
    isDisconnected: () => boolean,
  ): Promise<void> => {
    const headers: Record<string, string> = {
      ...CORS_HEADERS,
      'Content-Type': response.headers.get('content-type') ?? 'application/octet-stream',
    }
    const contentLength = response.headers.get('content-length')
    const encoded = Boolean(response.headers.get('content-encoding'))
    if (!encoded && contentLength != null && /^\d+$/.test(contentLength)) headers['Content-Length'] = contentLength
    const contentRange = response.headers.get('content-range')
    if (!encoded && contentRange != null) headers['Content-Range'] = contentRange
    res.writeHead(response.status, headers)
    const body = response.body
    if (headOnly || body == null) {
      await body?.cancel().catch(() => {})
      res.end()
      return
    }
    const reader = body.getReader()
    let offset = resolveBodyStart(response, parseContentRange(contentRange))
    try {
      while (!isDisconnected()) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value?.byteLength) continue
        if (offset != null) {
          observeHeader(session, offset, value)
          offset += value.length
        }
        if (!await writeChunkToResponse(res, value)) break
      }
      if (isDisconnected()) await reader.cancel().catch(() => {})
    } finally {
      try { reader.releaseLock() } catch {}
    }
    if (!res.writableEnded) res.end()
  }

  const handleRequest = async(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    if (req.method == 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS)
      res.end()
      return
    }
    if (req.method != 'GET' && req.method != 'HEAD') {
      res.writeHead(405, CORS_HEADERS)
      res.end()
      return
    }

    const match = /^\/audio-cache\/([0-9a-f]+)$/.exec((req.url ?? '').split('?')[0])
    const token = match?.[1]
    const session = token ? sessions.get(token) : undefined
    if (!session || session.aborted) {
      res.writeHead(404, CORS_HEADERS)
      res.end()
      return
    }

    let disconnected = false
    const controller = new AbortController()
    session.activeControllers.add(controller)
    const onDisconnect = () => {
      if (disconnected) return
      disconnected = true
      controller.abort()
    }
    req.once('aborted', onDisconnect)
    res.once('close', () => {
      if (!res.writableEnded) onDisconnect()
    })

    const isDisconnected = () => disconnected || session.aborted || controller.signal.aborted

    // Caching is best effort: when the cache cannot be used, the client still gets the upstream bytes.
    const relayDirect = async() => {
      const response = await openUpstream(session, req.headers.range, controller)
      await relayUncached(session, response, res, req.method == 'HEAD', isDisconnected)
    }
    // A response that cannot deliver its declared range is aborted, never ended short: a short
    // body with a full Content-Length leaves the client waiting or decoding misplaced bytes.
    const finishResponse = (delivered: boolean) => {
      if (res.writableEnded) return
      if (delivered) res.end()
      else res.destroy()
    }

    const work = (async() => {
      // While the recorded files are being moved or deleted, relay without touching the cache.
      if (!isCacheUsable()) {
        await relayDirect()
        return
      }
      let state: TrackCacheState
      try {
        const loaded = await withTrackLock(session.fileKey, async() => {
          const track = await loadTrackState(session.provider, session.sourceTrackId, session.quality, session.fileKey)
          // A bare URL may actually be a downgraded file. Never mix its byte ranges with a
          // confirmed stream or overwrite a confirmed file with an unverified replacement.
          if (track.qualityConfirmed != null && track.qualityConfirmed !== session.qualityConfirmed) {
            if (track.qualityConfirmed || [...sessions.values()].some(other =>
              other != session && other.fileKey == session.fileKey && other.activeStreams.size,
            )) return null
            await resetTrackStateLocked(track)
          }
          track.qualityConfirmed = session.qualityConfirmed
          return track
        })
        if (!loaded) return relayDirect()
        state = loaded
      } catch {
        await relayDirect()
        return
      }
      const persist = async() => {
        try {
          await withTrackLock(session.fileKey, async() => persistOrPromoteLocked(session, state))
        } catch {}
      }

      // Fast path: already complete on disk
      if (state.state == 'complete' && state.completeFilePath) {
        const parsed = parseRangeHeader(req.headers.range, state.totalBytes)
        if (parsed == null) {
          res.writeHead(416, { ...CORS_HEADERS, 'Content-Range': `bytes */${state.totalBytes}` })
          res.end()
          return
        }
        res.writeHead(parsed.isPartial ? 206 : 200, {
          ...CORS_HEADERS,
          'Content-Type': state.mimeType,
          'Content-Length': String(parsed.end - parsed.start),
          ...(parsed.isPartial ? { 'Content-Range': `bytes ${parsed.start}-${parsed.end - 1}/${state.totalBytes}` } : {}),
        })
        const delivered = req.method == 'HEAD' ||
          await streamLocalFileRange(session, state, state.completeFilePath, parsed.start, parsed.end, res, isDisconnected)
        finishResponse(delivered)
        return
      }

      // Case A: Fresh track (totalBytes unknown) -> fetch upstream directly with client's Range
      const streamFreshFromUpstream = async() => {
        const upstreamRange = req.headers.range ?? 'bytes=0-'
        const response = await openUpstream(session, upstreamRange, controller)
        if (response.status != 200 && response.status != 206) {
          await response.body?.cancel().catch(() => {})
          res.writeHead(response.status, CORS_HEADERS)
          res.end()
          return
        }

        const contentRange = parseContentRange(response.headers.get('content-range'))
        if (resolveBodyStart(response, contentRange) == null) {
          // Byte offsets are unknown: relay the response as-is and cache nothing.
          await relayUncached(session, response, res, req.method == 'HEAD', isDisconnected)
          return
        }
        const contentLengthHeader = Number(response.headers.get('content-length') ?? '0')
        const totalBytes = contentRange?.total ?? (Number.isSafeInteger(contentLengthHeader) && contentLengthHeader > 0 ? contentLengthHeader : 0)
        if (totalBytes <= 0) {
          // Unknown length (e.g. a chunked 200): no range can be answered or recorded, so relay it.
          await relayUncached(session, response, res, req.method == 'HEAD', isDisconnected)
          return
        }
        const upstreamStart = contentRange?.start ?? 0
        const upstreamEnd = contentRange ? contentRange.endInclusive + 1 : totalBytes
        const { ext, mimeType } = inferExtensionAndMime(
          response.headers.get('content-type'),
          session.upstreamUrl,
          session.quality,
        )
        const etag = response.headers.get('etag')
        const lastModified = response.headers.get('last-modified')

        state.ext = ext
        state.mimeType = mimeType
        state.totalBytes = totalBytes
        state.etag = etag
        state.lastModified = lastModified

        const isPartial = Boolean(req.headers.range)
        // Answer the range the client asked for, bounded by what this upstream body covers; an
        // upstream that ignored Range (200) still yields a correct 206 for a mid-file seek.
        const requested = isPartial ? parseRangeHeader(req.headers.range, totalBytes) : null
        const respStart = isPartial ? Math.max(requested?.start ?? upstreamStart, upstreamStart) : 0
        const respEnd = isPartial ? Math.min(requested?.end ?? upstreamEnd, upstreamEnd) : totalBytes
        if (respEnd <= respStart) {
          await response.body?.cancel().catch(() => {})
          res.writeHead(416, { ...CORS_HEADERS, 'Content-Range': `bytes */${totalBytes}` })
          res.end()
          return
        }
        res.writeHead(isPartial ? 206 : 200, {
          ...CORS_HEADERS,
          'Content-Type': mimeType,
          'Content-Length': String(respEnd - respStart),
          ...(isPartial ? { 'Content-Range': `bytes ${respStart}-${respEnd - 1}/${totalBytes}` } : {}),
        })
        if (req.method == 'HEAD') {
          await response.body?.cancel().catch(() => {})
          res.end()
          return
        }
        const forwardedTo = await streamUpstreamSegment(
          session,
          response,
          respStart,
          respEnd,
          upstreamStart,
          state,
          res,
          isDisconnected,
          persist,
        )
        await persist()
        finishResponse(forwardedTo >= respEnd)
      }

      if (state.totalBytes <= 0) {
        await streamFreshFromUpstream()
        return
      }

      // Case B: Existing partial state with known totalBytes -> plan local + remote segments
      const parsed = parseRangeHeader(req.headers.range, state.totalBytes)
      if (parsed == null) {
        res.writeHead(416, { ...CORS_HEADERS, 'Content-Range': `bytes */${state.totalBytes}` })
        res.end()
        return
      }

      const segments = planByteRangeSegments(state.ranges, parsed.start, parsed.end)
      const firstRemoteIndex = segments.findIndex(seg => seg.kind == 'remote')

      // Pre-open the first remote segment BEFORE writing headers to res so we can detect
      // upstream totalBytes / ETag changes without corrupting the response stream!
      let prefetchedRemote: {
        index: number
        response: Awaited<ReturnType<typeof undiciFetch>>
        upstreamStart: number
      } | null = null

      if (firstRemoteIndex >= 0 && req.method != 'HEAD') {
        const firstRemote = segments[firstRemoteIndex]
        const response = await openUpstream(
          session,
          `bytes=${firstRemote.start}-${firstRemote.end - 1}`,
          controller,
        )
        if (response.status != 200 && response.status != 206) {
          await response.body?.cancel().catch(() => {})
          res.writeHead(response.status, CORS_HEADERS)
          res.end()
          return
        }
        const contentRange = parseContentRange(response.headers.get('content-range'))
        if (describesDifferentFile(response, contentRange, state)) {
          await response.body?.cancel().catch(() => {})
          await withTrackLock(session.fileKey, async() => resetTrackStateLocked(state))
          await streamFreshFromUpstream()
          return
        }

        const prefetchedStart = resolveBodyStart(response, contentRange)
        if (prefetchedStart == null) {
          await response.body?.cancel().catch(() => {})
          res.writeHead(502, CORS_HEADERS)
          res.end()
          return
        }
        prefetchedRemote = {
          index: firstRemoteIndex,
          response,
          upstreamStart: prefetchedStart,
        }
      }

      res.writeHead(parsed.isPartial ? 206 : 200, {
        ...CORS_HEADERS,
        'Content-Type': state.mimeType,
        'Content-Length': String(parsed.end - parsed.start),
        ...(parsed.isPartial ? { 'Content-Range': `bytes ${parsed.start}-${parsed.end - 1}/${state.totalBytes}` } : {}),
      })
      if (req.method == 'HEAD') {
        res.end()
        return
      }

      // The file this response's headers describe; another request may reset `state` meanwhile.
      const servedFile = { totalBytes: state.totalBytes, etag: state.etag }
      // Opens upstream for [start, end). Null when the reply cannot be spliced into this response:
      // an error status, unknown body offsets, or a different file than the one being served.
      const openRemoteRange = async(start: number, end: number) => {
        const response = await openUpstream(session, `bytes=${start}-${end - 1}`, controller)
        const contentRange = parseContentRange(response.headers.get('content-range'))
        const upstreamStart = response.status == 200 || response.status == 206
          ? resolveBodyStart(response, contentRange)
          : null
        if (upstreamStart == null || describesDifferentFile(response, contentRange, servedFile)) {
          await response.body?.cancel().catch(() => {})
          return null
        }
        return { response, upstreamStart }
      }

      const partPath = storage.getPartPath(state.fileKey)
      let delivered = true
      for (let i = 0; i < segments.length && delivered; i++) {
        if (isDisconnected()) {
          delivered = false
          break
        }
        const seg = segments[i]
        if (seg.kind == 'local') {
          const localFilePath = state.state == 'complete' && state.completeFilePath
            ? state.completeFilePath
            : partPath
          delivered = await streamLocalFileRange(session, state, localFilePath, seg.start, seg.end, res, isDisconnected)
        } else {
          let opened: { response: Awaited<ReturnType<typeof undiciFetch>>, upstreamStart: number } | null
          if (prefetchedRemote && prefetchedRemote.index == i) {
            opened = { response: prefetchedRemote.response, upstreamStart: prefetchedRemote.upstreamStart }
            prefetchedRemote = null
          } else {
            opened = await openRemoteRange(seg.start, seg.end)
          }
          let forwardedTo = seg.start
          // An upstream may cap how many bytes one range response carries: ask again for the rest
          // of the segment for as long as each response moves it forward.
          while (opened != null) {
            const reached = await streamUpstreamSegment(
              session,
              opened.response,
              forwardedTo,
              seg.end,
              opened.upstreamStart,
              state,
              res,
              isDisconnected,
              persist,
            )
            const progressed = reached > forwardedTo
            forwardedTo = reached
            if (forwardedTo >= seg.end || !progressed || isDisconnected() || res.destroyed) break
            opened = await openRemoteRange(forwardedTo, seg.end)
          }
          delivered = forwardedTo >= seg.end
        }
      }

      if (prefetchedRemote != null) {
        await prefetchedRemote.response.body?.cancel().catch(() => {})
      }
      await persist()
      finishResponse(delivered)
    })()

    session.lastUsedAtMs = now()
    session.activeStreams.add(work)
    try {
      await work
    } catch {
      if (!res.headersSent) {
        try {
          res.writeHead(502, CORS_HEADERS)
          res.end()
        } catch {}
      } else if (!res.writableEnded) {
        try { res.destroy() } catch {}
      }
    } finally {
      session.activeStreams.delete(work)
      session.activeControllers.delete(controller)
      session.lastUsedAtMs = now()
    }
  }

  const ensureServerStarted = async(): Promise<number> => {
    if (server != null && serverPort > 0) return serverPort
    if (serverStarting != null) return serverStarting
    serverStarting = new Promise<number>((resolve, reject) => {
      const httpServer = http.createServer((req, res) => {
        void handleRequest(req, res)
      })
      httpServer.on('error', err => {
        serverStarting = null
        reject(err)
      })
      httpServer.listen(0, '127.0.0.1', () => {
        const address = httpServer.address()
        if (address == null || typeof address == 'string') {
          httpServer.close()
          serverStarting = null
          reject(new Error('audio_stream_cache_server_bind_failed'))
          return
        }
        server = httpServer
        serverPort = address.port
        serverStarting = null
        resolve(serverPort)
      })
    })
    return serverStarting
  }

  const registerStreamSession: AudioStreamCacheServer['registerStreamSession'] = async(input) => {
    sweepExpiredSessions()
    const port = await ensureServerStarted()
    const token = crypto.randomBytes(16).toString('hex')
    const fileKey = storage.computeFileKey(input.provider, input.sourceTrackId, input.quality)
    const session: StreamSessionRecord = {
      token,
      fileKey,
      provider: input.provider,
      sourceTrackId: input.sourceTrackId,
      quality: input.quality,
      qualityConfirmed: input.qualityConfirmed === true,
      upstreamUrl: input.upstreamUrl,
      musicInfo: input.musicInfo,
      validated: false,
      aborted: false,
      lastUsedAtMs: now(),
      activeControllers: new Set(),
      activeStreams: new Set(),
    }
    sessions.set(token, session)
    return {
      token,
      proxyUrl: `http://127.0.0.1:${port}/audio-cache/${token}`,
    }
  }

  const confirmSessionValidated: AudioStreamCacheServer['confirmSessionValidated'] = async(token) => {
    const session = sessions.get(token)
    if (!session || session.aborted) return
    session.validated = true
    await withTrackLock(session.fileKey, async() => {
      const state = trackStates.get(session.fileKey)
      if (state != null) await persistOrPromoteLocked(session, state)
    })
  }

  const abortStreamSession: AudioStreamCacheServer['abortStreamSession'] = async(token, options) => {
    const session = sessions.get(token)
    if (!session) return
    session.aborted = true
    for (const controller of [...session.activeControllers]) {
      try { controller.abort() } catch {}
    }
    if (session.activeStreams.size > 0) {
      await Promise.allSettled([...session.activeStreams])
    }
    sessions.delete(token)
    await withTrackLock(session.fileKey, async() => {
      const state = trackStates.get(session.fileKey)
      if (!state) return
      // Another live session (e.g. preload then play of the same track) still streams into the
      // shared fragments; the last session to leave decides whether to discard them.
      const shared = liveSessionFileKeys().has(session.fileKey)
      if (options?.discardPartial && state.state != 'complete' && !shared) {
        await resetTrackStateLocked(state)
        trackStates.delete(session.fileKey)
      } else if (state.state == 'partial') {
        await persistOrPromoteLocked(session, state)
      }
    })
  }

  const lookupCompleteFile: AudioStreamCacheServer['lookupCompleteFile'] = async(input) => {
    // Mid-migration the file may not be in the configured dir yet: dropping its row would lose it.
    if (!isCacheUsable()) return null
    const result = await db.audioCacheGet({ ...input, nowMs: now() })
    if (result.status != 'hit' || result.value.state != 'complete') return null
    if (input.qualityConfirmed && !result.value.qualityConfirmed) return null
    const filePath = await storage.verifyCompleteFile(
      result.value.fileKey,
      result.value.ext,
      result.value.totalBytes,
    )
    if (filePath == null) {
      await db.audioCacheDelete(input).catch(() => {})
      trackStates.delete(result.value.fileKey)
      return null
    }
    return { filePath, entry: result.value }
  }

  const findBestCompleteFile: AudioStreamCacheServer['findBestCompleteFile'] = async(input) => {
    if (!isCacheUsable()) return null
    const result = await db.audioCacheFindBestComplete({ ...input, nowMs: now() })
    if (result.status != 'hit') return null
    const filePath = await storage.verifyCompleteFile(
      result.value.fileKey,
      result.value.ext,
      result.value.totalBytes,
    )
    if (filePath == null) {
      await db.audioCacheDelete({
        provider: result.value.provider,
        sourceTrackId: result.value.sourceTrackId,
        quality: result.value.quality,
      }).catch(() => {})
      trackStates.delete(result.value.fileKey)
      return null
    }
    return { filePath, entry: result.value }
  }

  const getStats: AudioStreamCacheServer['getStats'] = async() => {
    const maxBytes = getMaxBytes()
    const cacheDir = storage.getAudioCacheRoot()
    const defaultCacheDir = storage.defaultAudioCacheRoot
    const result = await db.audioCacheStats(maxBytes)
    if (result.status != 'hit') {
      return { completeCount: 0, partialCount: 0, storedBytes: 0, maxBytes, cacheDir, defaultCacheDir }
    }
    return { ...result.value, cacheDir, defaultCacheDir }
  }

  let dirSwitchQueue: Promise<void> = Promise.resolve()

  const switchCacheDir: AudioStreamCacheServer['switchCacheDir'] = async() => {
    dirSwitchQueue = dirSwitchQueue.catch(() => {}).then(async() => {
      const nextRoot = storage.getAudioCacheRoot()
      const prevRoot = currentAudioCacheRoot
      if (prevRoot == nextRoot) return
      // Until the migration finishes, isCacheRootSettled() is false: streams stop writing (their
      // bytes would land in a directory about to be overwritten) and new requests are relayed.
      try {
        for (const token of [...sessions.keys()]) {
          await abortStreamSession(token, { discardPartial: false }).catch(() => {})
        }
        trackStates.clear()
        const listed = await db.audioCacheListFileKeys()
        if (listed.status == 'hit' && listed.value.length > 0) {
          await storage.migrateEntriesToDir(prevRoot, nextRoot, listed.value)
        } else {
          try { storage.ensureDirectory() } catch {}
        }
      } finally {
        // dirSwitchQueue serializes switches, so no other switch reads the root in between.
        // eslint-disable-next-line require-atomic-updates
        currentAudioCacheRoot = nextRoot
      }
    })
    return dirSwitchQueue
  }

  const reconcileOrphans: AudioStreamCacheServer['reconcileOrphans'] = async() => {
    const listed = await db.audioCacheListFileKeys()
    if (listed.status != 'hit') return
    const known = new Set(listed.value.map(entry => entry.fileKey))
    for (const fileKey of liveSessionFileKeys()) known.add(fileKey)
    for (const fileKey of trackStates.keys()) known.add(fileKey)
    await storage.reconcileOrphans(known)
  }

  const initialize: AudioStreamCacheServer['initialize'] = async() => {
    dirSwitchQueue = dirSwitchQueue.catch(() => {}).then(async() => {
      currentAudioCacheRoot = storage.getAudioCacheRoot()
      await reconcileOrphans()
    })
    return dirSwitchQueue
  }

  const clearAll: AudioStreamCacheServer['clearAll'] = async() => {
    // Raised before sessions are aborted, so a request starting at any point of the clear relays.
    clearsInProgress++
    try {
      for (const token of [...sessions.keys()]) {
        await abortStreamSession(token, { discardPartial: true }).catch(() => {})
      }
      trackStates.clear()
      await db.audioCacheClear().catch(() => {})
      await storage.clearAllFiles()
    } finally {
      clearsInProgress--
    }
  }

  const deleteEntry: AudioStreamCacheServer['deleteEntry'] = async(input) => {
    // Let a pending dir switch move the file first: deleting before it would leave the moved
    // file behind with no row.
    await dirSwitchQueue.catch(() => {})
    const fileKey = storage.computeFileKey(input.provider, input.sourceTrackId, input.quality)
    for (const [token, session] of [...sessions.entries()]) {
      if (session.fileKey == fileKey) {
        await abortStreamSession(token, { discardPartial: true }).catch(() => {})
      }
    }
    await withTrackLock(fileKey, async() => {
      const existing = trackStates.get(fileKey)
      if (existing != null) {
        await resetTrackStateLocked(existing)
        trackStates.delete(fileKey)
        return
      }
      const dbEntry = await db.audioCacheGet({ ...input, nowMs: now() })
      const ext = dbEntry.status == 'hit' ? dbEntry.value.ext : inferExtensionAndMime(null, '', input.quality).ext
      await storage.deleteEntryFiles(fileKey, ext)
      await db.audioCacheDelete(input).catch(() => {})
    })
  }

  const copyCompleteToDownload: AudioStreamCacheServer['copyCompleteToDownload'] = async(input) => {
    const found = await lookupCompleteFile({
      provider: input.provider,
      sourceTrackId: input.sourceTrackId,
      quality: input.quality,
      qualityConfirmed: input.qualityConfirmed === true,
    })
    if (!found) return false
    await storage.copyCompleteFileAtomically(
      found.entry.fileKey,
      found.entry.ext,
      input.targetPath,
      input.allowedRootDir,
    )
    return true
  }

  const close: AudioStreamCacheServer['close'] = async() => {
    for (const token of [...sessions.keys()]) {
      const session = sessions.get(token)
      if (!session) continue
      session.aborted = true
      for (const controller of [...session.activeControllers]) {
        try { controller.abort() } catch {}
      }
    }
    sessions.clear()
    if (cachedProxyAgent != null) {
      const proxyAgent = cachedProxyAgent
      cachedProxyAgent = null
      cachedProxyKey = ''
      await proxyAgent.close().catch(() => {})
    }
    if (server != null) {
      const active = server
      server = null
      serverPort = 0
      active.closeAllConnections?.()
      await new Promise<void>(resolve => { active.close(() => { resolve() }) })
    }
  }

  return {
    initialize,
    registerStreamSession,
    getStreamAudioHeader: token => sessions.get(token)?.header?.result ?? null,
    confirmSessionValidated,
    abortStreamSession,
    lookupCompleteFile,
    findBestCompleteFile,
    getStats,
    pruneNow,
    deleteEntry,
    switchCacheDir,
    reconcileOrphans,
    clearAll,
    copyCompleteToDownload,
    close,
  }
}
