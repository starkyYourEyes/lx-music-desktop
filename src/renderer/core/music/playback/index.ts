import { PREMIUM_QUALITIES, QUALITY_ORDER, getQualityOrder } from '@common/utils/quality'
import { encodePath, log } from '@common/utils'
import { getPlaybackPrimarySource } from '@common/utils/playbackSourceSetting'
import type { Media } from '@common/musicFree'
import type { AudioCacheKeyV1 } from '@common/storage/cache'
import { appSetting } from '@renderer/store/setting'
import { downloadList } from '@renderer/store/download/state'
import { buildSavePath } from '@renderer/store/download/utils'
import { getDownloadFilePath, getLocalFilePath } from '@renderer/utils/music'
import {
  abortAudioCacheStream,
  confirmAudioCacheStream,
  deleteAudioCacheEntry,
  downloadTasksGet,
  findBestAudioCacheComplete,
  getOtherSourcesFromCache,
  lookupAudioCacheComplete,
  putOtherSourcesInCache,
  registerAudioCacheStream,
  type AudioCacheFileMatch,
} from '@renderer/utils/ipc'
import { getMusicUrl as getWebDAVMusicUrl } from '../webdav'
import { clearResourceIf } from '@renderer/plugins/player'
import {
  observePlaybackCachePersistence,
  playbackUrlCache,
  type PlaybackCachePersistenceFailure,
  type PlaybackUrlCache,
} from './cache'
import {
  createLocalCandidateProvider,
  createOnlineCandidateProvider,
  findPlaybackCandidates,
  type LocalCandidateProvider,
  type OnlineCandidateProvider,
} from './candidates'
import {
  createPlaybackResolutionCoordinator,
  getPlaybackSongIdentity,
  type CreatePlaybackRequest,
} from './coordinator'
import {
  createPlaybackResolveSession,
  type AudioStreamCacheSessionBridge,
  type CreatePlaybackResolveSession,
  type CreatePlaybackResolveSessionOptions,
  type PlaybackClock,
  type PlaybackResolveSession,
} from './session'
import { playbackSourceAdapter, type PlaybackSourceAdapter } from './sourceAdapter'
import { createAudioCacheWritePolicy, createReadOnlyAudioStreamCache } from './audioCacheScope'
import { getMusicExistListIds } from '@renderer/store/list/listManage/rendererListManage'

const qualityRank = (quality: LX.Quality): number => {
  const index = QUALITY_ORDER.indexOf(quality)
  return index < 0 ? QUALITY_ORDER.length : index
}

export const resolveTargetPlaybackQuality = (
  requestedQuality: LX.Quality,
  musicInfo: LX.Music.MusicInfoOnline,
): LX.Quality => {
  const qualityMap = musicInfo.meta?._qualitys
  if (!qualityMap || Object.keys(qualityMap).length == 0) return requestedQuality
  // Older list rows lack premium metadata. Resolve those tiers online before accepting a lower cached file.
  if (PREMIUM_QUALITIES.some(quality => quality == requestedQuality)) return requestedQuality
  return getQualityOrder(requestedQuality).find(q => Boolean(qualityMap[q])) ?? requestedQuality
}

const findExactCompletedDownload = async(
  list: readonly LX.Download.ListItem[],
  musicInfo: LX.Download.MusicInfo,
  quality: LX.Quality,
  strict: boolean,
  resolveDownloadPath: typeof getDownloadFilePath,
  resolveSavePath: typeof buildSavePath,
): Promise<{ filePath: string, quality: LX.Quality, qualityConfirmed: boolean } | null> => {
  for (const item of list) {
    if (!item.isComplate) continue
    const target = item.metadata.musicInfo
    if (target.source != musicInfo.source || target.id != musicInfo.id) continue
    if ((item.metadata.reportedQuality ?? item.metadata.quality) != quality) continue
    if (strict && !item.metadata.reportedQuality) continue
    const filePath = await resolveDownloadPath(item, resolveSavePath(item))
    if (filePath) return { filePath, quality: item.metadata.reportedQuality ?? item.metadata.quality, qualityConfirmed: !!item.metadata.reportedQuality }
  }
  return null
}

const findBestCompletedDownload = async(
  list: readonly LX.Download.ListItem[],
  musicInfo: LX.Download.MusicInfo,
  resolveDownloadPath: typeof getDownloadFilePath,
  resolveSavePath: typeof buildSavePath,
): Promise<{ filePath: string, quality: LX.Quality, qualityConfirmed: boolean } | null> => {
  const matches = list
    .filter(item =>
      item.isComplate &&
      item.metadata.musicInfo.source == musicInfo.source &&
      item.metadata.musicInfo.id == musicInfo.id,
    )
    .sort((a, b) => qualityRank(a.metadata.reportedQuality ?? a.metadata.quality) - qualityRank(b.metadata.reportedQuality ?? b.metadata.quality))
  for (const item of matches) {
    const filePath = await resolveDownloadPath(item, resolveSavePath(item))
    if (filePath) return { filePath, quality: item.metadata.reportedQuality ?? item.metadata.quality, qualityConfirmed: !!item.metadata.reportedQuality }
  }
  return null
}

export interface PlaybackSessionFactoryInput<TMusicInfo> {
  musicInfo: TMusicInfo
  policy: LX.Playback.ResolvePolicy
  cacheMode: 'lookup' | 'bypass'
  /** Drop the primary source's cached URLs for the requested quality and below before resolving. */
  invalidateCachedUrls?: boolean
}

export interface PlaybackSessionSettingSnapshot {
  primaryId: string
  fallbackIds: readonly string[]
  requestedQuality: LX.Quality
  strictQuality?: boolean
}

export interface PlaybackSessionFactoriesDependencies {
  readSettings: (source: LX.Source) => PlaybackSessionSettingSnapshot
  cache: PlaybackUrlCache
  adapter: PlaybackSourceAdapter
  clock: PlaybackClock
  createId: () => string
  diagnostics: CreatePlaybackResolveSessionOptions['diagnostics']
  reportPersistenceFailure: (value: PlaybackCachePersistenceFailure) => void
  createResolveSession: CreatePlaybackResolveSession
  createOnlineCandidateProvider: (
    musicInfo: LX.Music.MusicInfoOnline,
  ) => OnlineCandidateProvider
  createLocalCandidateProvider: (
    musicInfo: LX.Music.MusicInfoLocal,
  ) => LocalCandidateProvider
  isAudioCacheEnabled?: () => boolean
  /** Whether this online song may be written to the audio cache (reading cached files is unaffected). */
  shouldCacheAudio?: (musicInfo: LX.Music.MusicInfoOnline) => Promise<boolean>
  /** Lets songs declined by `shouldCacheAudio` still read their complete cache via the proxy. */
  lookupAudioCacheComplete?: (input: AudioCacheKeyV1) => Promise<AudioCacheFileMatch | null>
  audioStreamCache?: AudioStreamCacheSessionBridge
  /** Best complete file on disk, of any quality. Not used in strict mode. */
  findOfflineFallback?: (
    musicInfo: LX.Music.MusicInfoOnline,
  ) => Promise<{ url: string, quality: LX.Quality, qualityConfirmed?: boolean } | null>
  refreshMusicQuality?: CreatePlaybackResolveSessionOptions['refreshMusicQuality']
}

export interface PlaybackSessionFactories {
  createOnlinePlaybackSession: (
    input: PlaybackSessionFactoryInput<LX.Music.MusicInfoOnline>,
  ) => Promise<PlaybackResolveSession>
  createLocalPlaybackSession: (
    input: PlaybackSessionFactoryInput<LX.Music.MusicInfoLocal>,
  ) => Promise<PlaybackResolveSession>
}

export type CreatePlaybackSessionFactories = (
  deps: PlaybackSessionFactoriesDependencies,
) => PlaybackSessionFactories

export interface PlaybackMusicFacadeDependencies {
  getDownloadFilePath: typeof getDownloadFilePath
  buildSavePath: typeof buildSavePath
  getLocalFilePath: typeof getLocalFilePath
  encodePath: typeof encodePath
  getWebDAVMusicUrl: typeof getWebDAVMusicUrl
  framework?: () => LX.AppSetting['common.sourceFramework']
  getMFMedia?: (song: LX.Music.MusicInfoMF) => Promise<Media>
  createOnlinePlaybackSession: PlaybackSessionFactories['createOnlinePlaybackSession']
  createLocalPlaybackSession: PlaybackSessionFactories['createLocalPlaybackSession']
  /** Download tasks that may belong to this song. */
  getDownloads?: (musicInfo: LX.Download.MusicInfo) => Promise<readonly LX.Download.ListItem[]>
  getRequestedQuality?: () => LX.Quality
  isStrictQuality?: () => boolean
  isAudioCacheEnabled?: () => boolean
  lookupAudioCacheComplete?: (input: AudioCacheKeyV1) => Promise<AudioCacheFileMatch | null>
  deleteAudioCacheEntry?: (input: AudioCacheKeyV1) => Promise<void>
}

export interface PlaybackMusicFacade {
  resolvePolicyForReason: typeof resolvePolicyForReason
  createPlaybackRequest: CreatePlaybackRequest
}

export type CreatePlaybackMusicFacade = (
  deps: PlaybackMusicFacadeDependencies,
) => PlaybackMusicFacade

export const resolvePolicyForReason = (
  reason: LX.Playback.ResolveReason,
): {
  policy: LX.Playback.ResolvePolicy
  cacheMode: 'lookup' | 'bypass'
  invalidateCachedUrls: boolean
} => {
  switch (reason) {
    // The failed resource may have come from a fallback source, so recovery walks the whole chain.
    // The player already deleted the exact URL that failed; other cached URLs stay usable.
    case 'postCommitError': return { policy: 'fallback', cacheMode: 'bypass', invalidateCachedUrls: false }
    case 'forceRefresh': return { policy: 'fallback', cacheMode: 'bypass', invalidateCachedUrls: true }
    case 'initial':
    case 'preload': return { policy: 'fallback', cacheMode: 'lookup', invalidateCachedUrls: false }
  }
}

export const createPlaybackSessionFactories: CreatePlaybackSessionFactories = deps => {
  const createSession = async(
    musicInfo: LX.Music.MusicInfoOnline | LX.Music.MusicInfoLocal,
    policy: LX.Playback.ResolvePolicy,
    cacheMode: 'lookup' | 'bypass',
    invalidateCachedUrls: boolean,
    candidateProvider: OnlineCandidateProvider | LocalCandidateProvider,
  ): Promise<PlaybackResolveSession> => {
    const setting = deps.readSettings(musicInfo.source)
    const requestedQuality = setting.requestedQuality
    const sourceIds = policy == 'primaryOnly'
      ? [setting.primaryId]
      : [...new Set([setting.primaryId, ...setting.fallbackIds])]
    if (invalidateCachedUrls) {
      let invalidation: Promise<void>
      try {
        invalidation = Promise.resolve().then(async() => {
          if (musicInfo.source == 'local') return
          const key = await deps.adapter.authorizeMusicUrl({
            apiId: setting.primaryId,
            musicInfo,
            quality: requestedQuality,
            signal: new AbortController().signal,
          })
          if (key != null) await deps.cache.invalidateQualityRange(key)
        })
      } catch (error) {
        invalidation = Promise.reject(error)
      }
      await observePlaybackCachePersistence(
        invalidation,
        'delete',
        deps.reportPersistenceFailure,
      )
    }
    let audioStreamCache: AudioStreamCacheSessionBridge | undefined
    if (musicInfo.source != 'local' && deps.isAudioCacheEnabled?.() !== false && deps.audioStreamCache != null) {
      if (await (deps.shouldCacheAudio?.(musicInfo) ?? true)) {
        audioStreamCache = deps.audioStreamCache
      } else if (deps.lookupAudioCacheComplete != null) {
        audioStreamCache = createReadOnlyAudioStreamCache(deps.audioStreamCache, deps.lookupAudioCacheComplete)
      }
    }
    const findOfflineFallback = !setting.strictQuality && musicInfo.source != 'local' && deps.findOfflineFallback != null
      ? async() => deps.findOfflineFallback!(musicInfo)
      : undefined
    return deps.createResolveSession({
      musicInfo,
      sourceIds,
      requestedQuality,
      strictQuality: setting.strictQuality,
      refreshMusicQuality: deps.refreshMusicQuality,
      cacheMode,
      adapter: deps.adapter,
      cache: deps.cache,
      candidateProvider,
      clock: deps.clock,
      createId: deps.createId,
      diagnostics: deps.diagnostics,
      reportPersistenceFailure: deps.reportPersistenceFailure,
      ...(audioStreamCache == null ? {} : { audioStreamCache }),
      ...(findOfflineFallback == null ? {} : { findOfflineFallback }),
    })
  }

  return {
    createOnlinePlaybackSession: async({ musicInfo, policy, cacheMode, invalidateCachedUrls = false }) => createSession(
      musicInfo, policy, cacheMode, invalidateCachedUrls, deps.createOnlineCandidateProvider(musicInfo),
    ),
    createLocalPlaybackSession: async({ musicInfo, policy, cacheMode, invalidateCachedUrls = false }) => createSession(
      musicInfo, policy, cacheMode, invalidateCachedUrls, deps.createLocalCandidateProvider(musicInfo),
    ),
  }
}

export const createPlaybackMusicFacade: CreatePlaybackMusicFacade = deps => {
  let lastMFRequest: Promise<unknown> = Promise.resolve()
  // Plugins answer one request at a time. Waiting here instead of in their queue lets a skipped song drop out unsent.
  const getMFMedia = async(song: LX.Music.MusicInfoMF, isCancelled?: () => boolean): Promise<Media> => {
    const { getMFMedia } = deps
    if (deps.framework?.() == 'lx' || !getMFMedia) throw new Error('MF: disabled')
    const request = lastMFRequest.then(async() => {
      if (isCancelled?.()) throw new Error('MF: cancelled')
      return getMFMedia(song)
    })
    lastMFRequest = request.catch(() => {})
    return request
  }
  const createPlaybackRequest: CreatePlaybackRequest = async({ musicInfo, reason, isCancelled }) => {
    const songIdentity = getPlaybackSongIdentity(musicInfo)
    const { policy, cacheMode, invalidateCachedUrls } = resolvePolicyForReason(reason)
    if ('progress' in musicInfo) {
      const path = await deps.getDownloadFilePath(musicInfo, deps.buildSavePath(musicInfo))
      if (path) {
        return {
          kind: 'direct',
          resource: {
            kind: 'direct',
            songIdentity,
            url: deps.encodePath(path),
            quality: musicInfo.metadata.quality,
            ...(musicInfo.metadata.reportedQuality ? { reportedQuality: musicInfo.metadata.reportedQuality } : {}),
          },
        }
      }
      const original = musicInfo.metadata.musicInfo
      if (original.source == 'mf') {
        return { kind: 'direct', resource: { kind: 'direct', songIdentity, ...await getMFMedia(original, isCancelled) } }
      }
      if (deps.framework?.() == 'mf') throw new Error('LX: disabled')
      return {
        kind: 'session',
        session: await deps.createOnlinePlaybackSession({ musicInfo: original, policy, cacheMode, invalidateCachedUrls }),
      }
    }
    if (musicInfo.source == 'mf') {
      const requested = deps.getRequestedQuality?.()
      const strict = deps.isStrictQuality?.() ?? false
      const list = cacheMode == 'lookup' && requested ? await deps.getDownloads?.(musicInfo) ?? [] : []
      const local = (file: NonNullable<Awaited<ReturnType<typeof findExactCompletedDownload>>>) => ({
        kind: 'direct' as const,
        resource: {
          kind: 'direct' as const,
          songIdentity,
          url: deps.encodePath(file.filePath),
          quality: file.quality,
          ...(file.qualityConfirmed ? { reportedQuality: file.quality } : {}),
        },
      })
      if (cacheMode == 'lookup' && requested) {
        const exact = await findExactCompletedDownload(list, musicInfo, requested, strict, deps.getDownloadFilePath, deps.buildSavePath)
        if (exact) return local(exact)
      }
      try {
        const media = await getMFMedia(musicInfo, isCancelled)
        return { kind: 'direct', resource: { kind: 'direct', songIdentity, ...media } }
      } catch (error) {
        if (cacheMode == 'lookup' && requested && !strict) {
          const best = await findBestCompletedDownload(list, musicInfo, deps.getDownloadFilePath, deps.buildSavePath)
          if (best) return local(best)
        }
        throw error
      }
    }
    if (musicInfo.source == 'webdav') {
      return {
        kind: 'direct',
        resource: {
          kind: 'direct',
          songIdentity,
          url: await deps.getWebDAVMusicUrl({ musicInfo, isRefresh: reason != 'initial' }),
        },
      }
    }
    if (musicInfo.source == 'local') {
      const path = await deps.getLocalFilePath(musicInfo)
      if (!path && deps.framework?.() == 'mf') throw new Error('LX: disabled')
      return path
        ? { kind: 'direct', resource: { kind: 'direct', songIdentity, url: deps.encodePath(path) } }
        : {
            kind: 'session',
            session: await deps.createLocalPlaybackSession({
              musicInfo,
              policy,
              cacheMode,
              invalidateCachedUrls,
            }),
          }
    }
    if (deps.framework?.() == 'mf') throw new Error('LX: disabled')
    const requestedQuality = deps.getRequestedQuality?.()
    const strict = deps.isStrictQuality?.() ?? false
    const resolvedQuality = requestedQuality == null || strict
      ? requestedQuality
      : resolveTargetPlaybackQuality(requestedQuality, musicInfo)
    if (reason == 'forceRefresh' && resolvedQuality != null) {
      await deps.deleteAudioCacheEntry?.({
        provider: musicInfo.source,
        sourceTrackId: musicInfo.id,
        quality: resolvedQuality,
      }).catch(() => {})
    }
    if (cacheMode == 'lookup' && resolvedQuality != null) {
      const exactDownload = await findExactCompletedDownload(
        await deps.getDownloads?.(musicInfo) ?? [],
        musicInfo,
        resolvedQuality,
        strict,
        deps.getDownloadFilePath,
        deps.buildSavePath,
      )
      if (exactDownload != null) {
        return {
          kind: 'direct',
          resource: {
            kind: 'direct',
            songIdentity,
            url: deps.encodePath(exactDownload.filePath),
            quality: exactDownload.quality,
            ...(exactDownload.qualityConfirmed ? { reportedQuality: exactDownload.quality } : {}),
          },
        }
      }
      if (deps.isAudioCacheEnabled?.() !== false && deps.lookupAudioCacheComplete != null) {
        const exactCache = await deps.lookupAudioCacheComplete({
          provider: musicInfo.source,
          sourceTrackId: musicInfo.id,
          quality: resolvedQuality,
          ...(strict ? { qualityConfirmed: true } : {}),
        }).catch(() => null)
        if (exactCache?.quality == resolvedQuality && (!strict || exactCache.qualityConfirmed)) {
          return {
            kind: 'direct',
            resource: {
              kind: 'direct',
              songIdentity,
              url: deps.encodePath(exactCache.filePath),
              quality: exactCache.quality,
              ...(exactCache.qualityConfirmed ? { reportedQuality: exactCache.quality } : {}),
            },
          }
        }
      }
    }
    return {
      kind: 'session',
      session: await deps.createOnlinePlaybackSession({ musicInfo, policy, cacheMode, invalidateCachedUrls }),
    }
  }
  return { resolvePolicyForReason, createPlaybackRequest }
}

const playbackClock: PlaybackClock = {
  now: Date.now,
  setTimeout: window.setTimeout.bind(window),
  clearTimeout: window.clearTimeout.bind(window),
}

// The list is only in memory once the download page or a new download needed all of it.
const getDownloads = async(musicInfo: LX.Download.MusicInfo): Promise<readonly LX.Download.ListItem[]> => {
  if (downloadList.length) return downloadList
  try {
    return await downloadTasksGet(musicInfo.id)
  } catch {
    return []
  }
}

/** Best complete file of exactly this track on disk, downloaded or cached, of any quality. */
const findBestLocalFile = async(musicInfo: LX.Music.MusicInfoOnline) => {
  const [download, cache] = await Promise.all([
    getDownloads(musicInfo).then(async list => findBestCompletedDownload(list, musicInfo, getDownloadFilePath, buildSavePath)),
    appSetting['player.audioCache.enable']
      ? findBestAudioCacheComplete({
        provider: musicInfo.source,
        sourceTrackId: musicInfo.id,
      }).catch(() => null)
      : null,
  ])
  if (download == null || cache == null) return download ?? cache
  return qualityRank(download.quality) <= qualityRank(cache.quality) ? download : cache
}

const playbackSessionFactories = createPlaybackSessionFactories({
  readSettings: source => ({
    primaryId: getPlaybackPrimarySource(appSetting, source),
    fallbackIds: [...appSetting['common.apiFallbackSources']],
    requestedQuality: appSetting['player.playQuality'],
    strictQuality: appSetting['player.strictQuality'],
  }),
  refreshMusicQuality: async(song, wanted) => {
    const { refreshMusicQuality } = await import('@renderer/utils/musicSdk/qualityDetail')
    await refreshMusicQuality(song, wanted)
  },
  cache: playbackUrlCache,
  adapter: playbackSourceAdapter,
  clock: playbackClock,
  createId: () => crypto.randomUUID(),
  diagnostics: { record: value => log.debug('playback source attempt', value) },
  reportPersistenceFailure: value => log.error('playback cache persistence failure', value),
  createResolveSession: createPlaybackResolveSession,
  createOnlineCandidateProvider: musicInfo => createOnlineCandidateProvider(musicInfo, async query => {
    const matches = await findPlaybackCandidates(query)
    // The offline fallback needs them to find a match's file. A search without a network finds
    // nothing, which must not erase the ones known so far.
    if (matches.length) {
      void putOtherSourcesInCache({
        originalProvider: musicInfo.source,
        originalTrackId: musicInfo.id,
      }, matches).catch(() => {})
    }
    return matches
  }),
  createLocalCandidateProvider: musicInfo => createLocalCandidateProvider(
    musicInfo,
    findPlaybackCandidates,
  ),
  isAudioCacheEnabled: () => appSetting['player.audioCache.enable'],
  shouldCacheAudio: createAudioCacheWritePolicy({
    isOnlyMyListsEnabled: () => appSetting['player.audioCache.onlyMyLists'],
    getMusicExistListIds,
  }),
  lookupAudioCacheComplete,
  audioStreamCache: {
    registerStream: registerAudioCacheStream,
    confirmStream: confirmAudioCacheStream,
    abortStream: abortAudioCacheStream,
  },
  findOfflineFallback: async musicInfo => {
    let file = await findBestLocalFile(musicInfo)
    if (file == null) {
      const matches = await getOtherSourcesFromCache({
        originalProvider: musicInfo.source,
        originalTrackId: musicInfo.id,
      })
      for (const match of matches) {
        file = await findBestLocalFile(match)
        if (file != null) break
      }
    }
    return file && { url: encodePath(file.filePath), quality: file.quality, qualityConfirmed: file.qualityConfirmed }
  },
})

const playbackMusicFacade = createPlaybackMusicFacade({
  getDownloadFilePath,
  buildSavePath,
  getLocalFilePath,
  encodePath,
  getWebDAVMusicUrl,
  framework: () => appSetting['common.sourceFramework'],
  getMFMedia: async song => (await import(/* webpackChunkName: "music-free.playback" */ '../musicFree')).getMedia(song),
  createOnlinePlaybackSession: playbackSessionFactories.createOnlinePlaybackSession,
  createLocalPlaybackSession: playbackSessionFactories.createLocalPlaybackSession,
  getDownloads,
  getRequestedQuality: () => appSetting['player.playQuality'],
  isStrictQuality: () => appSetting['player.strictQuality'],
  isAudioCacheEnabled: () => appSetting['player.audioCache.enable'],
  lookupAudioCacheComplete,
  deleteAudioCacheEntry,
})

export const createPlaybackRequest = playbackMusicFacade.createPlaybackRequest

export const playbackResolutionCoordinator = createPlaybackResolutionCoordinator({
  createRequest: createPlaybackRequest,
  createPreloadAudio: () => {
    const audio = new Audio()
    audio.muted = true
    audio.preload = 'auto'
    audio.crossOrigin = 'anonymous'
    return audio
  },
  detachForegroundResource: clearResourceIf,
  clock: playbackClock,
})

export { createPlaybackResolutionCoordinator, getPlaybackSongIdentity } from './coordinator'
export type {
  CandidatePlaybackResource,
  ForegroundPlaybackRequestInput,
  DirectPlaybackResource,
  ForegroundCanplayResult,
  ForegroundResolutionHandlers,
  PlaybackRequestResult,
  PlaybackResolutionCoordinator,
  PlaybackResolutionCoordinatorDependencies,
  PlaybackResource,
  ValidatedPlaybackResource,
} from './coordinator'
export { createPlaybackResolveSession } from './session'
export type {
  CreatePlaybackResolveSession,
  CreatePlaybackResolveSessionOptions,
  ForegroundCancelReason,
  PlaybackClock,
  PlaybackResolveSession,
  PreloadCancelReason,
} from './session'
