import { normalizeQuality } from '@common/utils/quality'
import type { AuthorizedMusicUrlKeyV1 } from '@common/storage/cache'
import { toOldMusicInfo } from '@common/utils/tools'
import { createPlaybackSourceError, isPlaybackSourceError, toPlaybackSourceError } from '@common/utils/playbackSourceError'
import {
  acquireUserApiRuntime,
  ensureUserApi,
  releaseUserApiRuntime,
  sendUserApiRequest,
  userApiRequestCancel,
} from '@renderer/utils/ipc'
import { requestMsg } from '@renderer/utils/message'
import { getApiById, supportQuality, isPersistentMusicUrlApi } from '@renderer/utils/musicSdk/api-source'
import { getMusicUrlCacheKey } from '../utils'
import { getKnownSourceCapabilities, rememberSourceCapabilities } from './knownCapabilities'

export interface PlaybackSourceAdapter {
  retainSources: (apiIds: readonly string[], sessionId: string) => void
  releaseSources: (apiIds: readonly string[], sessionId: string) => void
  getCapabilities: (apiId: string, signal: AbortSignal) => Promise<LX.Playback.SourceCapabilities>
  authorizeMusicUrl: (request: {
    apiId: string
    musicInfo: LX.Music.MusicInfoOnline
    quality: LX.Quality
    signal: AbortSignal
  }) => Promise<AuthorizedMusicUrlKeyV1 | null>
  getMusicUrl: (request: {
    apiId: string
    requestId: string
    musicInfo: LX.Music.MusicInfoOnline
    quality: LX.Quality
    strictQuality?: boolean
    signal: AbortSignal
  }) => Promise<PlaybackSourceResult>
  getLocalMusicUrl: (request: {
    apiId: string
    requestId: string
    musicInfo: LX.Music.MusicInfoLocal
    signal: AbortSignal
  }) => Promise<PlaybackSourceResult>
}

export interface PlaybackSourceResult {
  url: string
  resolvedQuality: LX.Quality
  reportedQuality?: LX.Quality
  expiresAtMs?: number
}

export interface PlaybackSourceAdapterDependencies {
  isCustomApi: (apiId: string) => boolean
  canCacheMusicUrl?: (apiId: string) => boolean
  ensureUserApi: (apiId: string) => Promise<LX.UserApi.UserApiEnsureResult>
  /** Capabilities a custom source declared before; lets a session skip it without starting its runtime. */
  getKnownCapabilities?: (apiId: string) => LX.Playback.SourceCapabilities | undefined
  rememberCapabilities?: (apiId: string, capabilities: LX.Playback.SourceCapabilities) => void
  requestUserApi: (params: LX.UserApi.UserApiRequestParams) => Promise<LX.UserApi.UserApiRequestResult>
  cancelUserApi: (params: LX.UserApi.UserApiRequestCancelParams) => void
  acquireRuntime: (params: LX.UserApi.UserApiRuntimeLeaseParams) => void
  releaseRuntime: (params: LX.UserApi.UserApiRuntimeLeaseParams) => void
  getBuiltinCapabilities: (apiId: string) => LX.Playback.SourceCapabilities | undefined
  getBuiltinApi: (apiId: string, platform: LX.OnlineSource) => {
    getMusicUrl: (info: ReturnType<typeof toOldMusicInfo>, quality: LX.Quality | null, strictQuality?: boolean) => unknown
  }
  getMusicUrlCacheKey: (
    musicInfo: LX.Music.MusicInfo,
    quality: LX.Quality,
    persistentCache: boolean,
  ) => Promise<AuthorizedMusicUrlKeyV1 | null>
  tooManyRequestsMessage?: string
  serverBusyMessages: ReadonlySet<string>
}

const failureFromAbort = (apiId: string, signal: AbortSignal): LX.Playback.SourceError => {
  const reason = signal.reason as Partial<LX.Playback.SourceFailureData> | undefined
  if (reason?.scope == 'source' && reason.kind == 'timeout') {
    return createPlaybackSourceError({
      message: reason.message ?? 'Playback source request timed out',
      scope: 'source',
      kind: 'timeout',
      apiId,
    })
  }
  return createPlaybackSourceError({
    message: 'Playback source request cancelled',
    scope: 'session',
    kind: 'cancelled',
    apiId,
  })
}

const validateUrl = (apiId: string, platform: LX.OnlineSource | undefined, result: unknown) => {
  const value = result as { url?: unknown }
  if (typeof value?.url != 'string' || !/^https?:\/\//.test(value.url)) {
    throw createPlaybackSourceError({
      message: 'Playback source returned an empty or invalid URL',
      scope: 'candidate',
      kind: 'emptyUrl',
      apiId,
      platform,
    })
  }
  return value.url
}

const MIN_EXPIRY_TIMESTAMP_MS = 1_500_000_000_000
const MAX_EXPIRY_TIMESTAMP_MS = 4_102_444_800_000

const toSafeExpiryMs = (value: unknown): number | undefined => {
  if (typeof value == 'number' && Number.isSafeInteger(value) && value >= 0) return value
  return undefined
}

const extractUrlExpiresAtMs = (url: string): number | undefined => {
  try {
    const parsed = new URL(url)
    const wsTime = parsed.searchParams.get('wsTime')
    if (wsTime && /^[0-9a-f]{8}$/i.test(wsTime)) {
      const ms = Number.parseInt(wsTime, 16) * 1000
      if (Number.isSafeInteger(ms) && ms >= MIN_EXPIRY_TIMESTAMP_MS && ms <= MAX_EXPIRY_TIMESTAMP_MS) return ms
    }
    for (const key of ['etime', 'expire', 'expires']) {
      const raw = parsed.searchParams.get(key)
      if (raw && /^\d{10}$/.test(raw)) {
        const ms = Number(raw) * 1000
        if (Number.isSafeInteger(ms) && ms >= MIN_EXPIRY_TIMESTAMP_MS && ms <= MAX_EXPIRY_TIMESTAMP_MS) return ms
      }
    }
  } catch {}
  return undefined
}

const toQualityResult = (
  url: string,
  value: unknown,
  fallback: LX.Quality,
  rawResult?: unknown,
): PlaybackSourceResult => {
  const expiresAtMs = toSafeExpiryMs((rawResult as { expiresAtMs?: unknown } | undefined)?.expiresAtMs) ??
    extractUrlExpiresAtMs(url)
  const reportedQuality = normalizeQuality(value)
  const resolvedQuality = reportedQuality ?? normalizeQuality((rawResult as { resolvedQuality?: unknown })?.resolvedQuality) ?? fallback
  return reportedQuality
    ? { url, resolvedQuality, reportedQuality, ...(expiresAtMs == null ? {} : { expiresAtMs }) }
    : { url, resolvedQuality, ...(expiresAtMs == null ? {} : { expiresAtMs }) }
}

export const createPlaybackSourceAdapter = (
  deps: PlaybackSourceAdapterDependencies,
): PlaybackSourceAdapter => {
  const normalize = (
    error: unknown,
    apiId: string,
    platform?: LX.OnlineSource,
  ): LX.Playback.SourceError => {
    if (isPlaybackSourceError(error)) return error
    const candidate = error as { message?: string, statusCode?: number, code?: number | string }
    const statusCode = typeof candidate?.statusCode == 'number'
      ? candidate.statusCode
      : Number(candidate?.code) || undefined
    const kind: LX.Playback.SourceFailureKind = statusCode == 429 ||
      candidate?.message == deps.tooManyRequestsMessage
      ? 'rateLimit'
      : deps.serverBusyMessages.has(candidate?.message ?? '')
        ? 'serverBusy'
        : 'request'
    return createPlaybackSourceError({
      message: candidate?.message ?? 'Playback source request failed',
      scope: kind == 'request' ? 'candidate' : 'source',
      kind,
      apiId,
      platform,
      statusCode,
      cause: error,
    })
  }

  const customRequest = async(
    request: {
      apiId: string
      requestId: string
      musicInfo: LX.Music.MusicInfoOnline | LX.Music.MusicInfoLocal
      signal: AbortSignal
    },
    quality: LX.Quality | null,
  ) => {
    if (request.signal.aborted) throw failureFromAbort(request.apiId, request.signal)
    let abort: (() => void) | undefined
    const aborted = new Promise<never>((_resolve, reject) => {
      abort = () => {
        const failure = failureFromAbort(request.apiId, request.signal)
        deps.cancelUserApi({
          apiId: request.apiId,
          requestId: request.requestId,
          reason: failure.kind == 'timeout' ? 'timeout' : 'cancelled',
        })
        reject(failure)
      }
      if (request.signal.aborted) abort()
      else request.signal.addEventListener('abort', abort, { once: true })
    })
    const invoking = (async() => {
      const result = await deps.requestUserApi({
        apiId: request.apiId,
        requestId: request.requestId,
        data: {
          source: request.musicInfo.source,
          action: 'musicUrl',
          info: { type: quality, musicInfo: toOldMusicInfo(request.musicInfo) },
        },
      })
      if (!result.ok) throw toPlaybackSourceError(result.error)
      return result.value as { data?: unknown }
    })()
    try {
      const result = await Promise.race([invoking, aborted])
      const data = result.data as { type?: unknown }
      return toQualityResult(
        validateUrl(request.apiId, request.musicInfo.source == 'local' ? undefined : request.musicInfo.source, data),
        data.type,
        quality ?? '128k',
        data,
      )
    } catch (error) {
      if (isPlaybackSourceError(error)) throw error
      throw normalize(error, request.apiId, request.musicInfo.source == 'local' ? undefined : request.musicInfo.source)
    } finally {
      if (abort) request.signal.removeEventListener('abort', abort)
    }
  }

  const builtInRequest = async(request: {
    apiId: string
    musicInfo: LX.Music.MusicInfoOnline
    quality: LX.Quality
    strictQuality?: boolean
    signal: AbortSignal
  }) => {
    if (request.signal.aborted) throw failureFromAbort(request.apiId, request.signal)
    let abort: (() => void) | undefined
    try {
      const returned = deps.getBuiltinApi(request.apiId, request.musicInfo.source)
        .getMusicUrl(toOldMusicInfo(request.musicInfo), request.quality, request.strictQuality) as Promise<unknown> | {
        promise: Promise<unknown>
        cancelHttp?: () => void
        canceleFn?: () => void
      }
      const invoking = 'promise' in returned ? returned.promise : returned
      const aborted = new Promise<never>((_resolve, reject) => {
        abort = () => {
          reject(failureFromAbort(request.apiId, request.signal))
          if ('promise' in returned) (returned.cancelHttp ?? returned.canceleFn)?.call(returned)
        }
        if (request.signal.aborted) abort()
        else request.signal.addEventListener('abort', abort, { once: true })
      })
      const result = await Promise.race([invoking, aborted])
      if (request.signal.aborted) throw failureFromAbort(request.apiId, request.signal)
      const url = validateUrl(request.apiId, request.musicInfo.source, result)
      return toQualityResult(url, (result as { type?: unknown }).type, request.quality, result)
    } catch (error) {
      throw normalize(error, request.apiId, request.musicInfo.source)
    } finally {
      if (abort) request.signal.removeEventListener('abort', abort)
    }
  }

  return {
    retainSources(apiIds, sessionId) {
      const customIds = apiIds.filter(deps.isCustomApi)
      if (customIds.length) deps.acquireRuntime({ apiIds: customIds, leaseId: sessionId })
    },
    releaseSources(apiIds, sessionId) {
      const customIds = apiIds.filter(deps.isCustomApi)
      if (customIds.length) deps.releaseRuntime({ apiIds: customIds, leaseId: sessionId })
    },
    async getCapabilities(apiId, signal) {
      if (signal.aborted) throw failureFromAbort(apiId, signal)
      const builtin = deps.getBuiltinCapabilities(apiId)
      if (builtin) return builtin
      if (!deps.isCustomApi(apiId)) {
        throw createPlaybackSourceError({
          message: 'Playback source is not installed',
          scope: 'source',
          kind: 'initialization',
          apiId,
        })
      }
      const known = deps.getKnownCapabilities?.(apiId)
      if (known) return known
      const result = await deps.ensureUserApi(apiId)
      if (!result.ok) {
        throw createPlaybackSourceError({
          message: result.error.message,
          scope: 'source',
          kind: 'initialization',
          apiId,
        })
      }
      const status = result.value
      const sources = status.apiInfo?.sources
      if (!status.status || status.apiId != apiId) {
        throw createPlaybackSourceError({
          message: status.message ?? 'Playback source initialization failed',
          scope: 'source',
          kind: 'initialization',
          apiId,
        })
      }
      if (!sources) {
        throw createPlaybackSourceError({
          message: status.message ?? 'Playback source initialization failed',
          scope: 'source',
          kind: 'initialization',
          apiId,
        })
      }
      deps.rememberCapabilities?.(apiId, { sources })
      return { sources }
    },
    async authorizeMusicUrl(request) {
      if (request.signal.aborted) throw failureFromAbort(request.apiId, request.signal)
      if (deps.isCustomApi(request.apiId) || deps.canCacheMusicUrl?.(request.apiId) === false) return null
      return deps.getMusicUrlCacheKey(request.musicInfo, request.quality, true)
    },
    async getMusicUrl(request) {
      if (!deps.isCustomApi(request.apiId)) return builtInRequest(request)
      return customRequest(request, request.quality)
    },
    async getLocalMusicUrl(request) {
      return customRequest(request, null)
    },
  }
}

const getBuiltinCapabilities = (apiId: string): LX.Playback.SourceCapabilities | undefined => {
  const qualityList = (supportQuality as Record<string, LX.QualityList>)[apiId]
  if (!qualityList) return undefined
  const sources: LX.Playback.SourceCapabilities['sources'] = {}
  for (const [platform, qualitys] of Object.entries(qualityList)) {
    sources[platform as LX.OnlineSource] = { actions: ['musicUrl'], qualitys: [...qualitys] }
  }
  return { sources }
}

export const playbackSourceAdapter = createPlaybackSourceAdapter({
  isCustomApi: apiId => /^user_api/.test(apiId),
  canCacheMusicUrl: isPersistentMusicUrlApi,
  ensureUserApi,
  getKnownCapabilities: getKnownSourceCapabilities,
  rememberCapabilities: rememberSourceCapabilities,
  requestUserApi: sendUserApiRequest,
  cancelUserApi: userApiRequestCancel,
  acquireRuntime: acquireUserApiRuntime,
  releaseRuntime: releaseUserApiRuntime,
  getBuiltinCapabilities,
  getBuiltinApi: getApiById,
  getMusicUrlCacheKey,
  tooManyRequestsMessage: requestMsg.tooManyRequests,
  serverBusyMessages: new Set(['Server busy', '服务器繁忙']),
})
