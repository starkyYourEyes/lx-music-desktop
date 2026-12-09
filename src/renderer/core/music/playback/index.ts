import { encodePath, log } from '@common/utils'
import { getPlaybackPrimarySource } from '@common/utils/playbackSourceSetting'
import type { AudioCacheKeyV1 } from '@common/storage/cache'
import { appSetting } from '@renderer/store/setting'
import { downloadList } from '@renderer/store/download/state'
import { buildSavePath } from '@renderer/store/download/utils'
import { getDownloadFilePath, getLocalFilePath } from '@renderer/utils/music'
import {
  abortAudioCacheStream,
  confirmAudioCacheStream,
  deleteAudioCacheEntry,
  findBestAudioCacheComplete,
  lookupAudioCacheComplete,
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

const TARGET_QUALITY_ORDER: LX.Quality[] = ['flac24bit', 'flac', 'wav', 'ape', '320k', '192k', '128k']

const qualityRank = (quality: LX.Quality): number => {
  const index = TARGET_QUALITY_ORDER.indexOf(quality)
  return index < 0 ? TARGET_QUALITY_ORDER.length : index
}

export const resolveTargetPlaybackQuality = (
  requestedQuality: LX.Quality,
  musicInfo: LX.Music.MusicInfoOnline,
): LX.Quality => {
  const qualityMap = musicInfo.meta?._qualitys
  if (!qualityMap || Object.keys(qualityMap).length == 0) return requestedQuality
  const startIndex = TARGET_QUALITY_ORDER.indexOf(requestedQuality)
  const candidates: LX.Quality[] = startIndex < 0 ? [requestedQuality, '128k'] : TARGET_QUALITY_ORDER.slice(startIndex)
  return candidates.find(q => Boolean(qualityMap[q])) ?? requestedQuality
}

const findExactCompletedDownload = async(
  list: readonly LX.Download.ListItem[],
  musicInfo: LX.Music.MusicInfoOnline,
  quality: LX.Quality,
  resolveDownloadPath: typeof getDownloadFilePath,
  resolveSavePath: typeof buildSavePath,
): Promise<{ filePath: string, quality: LX.Quality } | null> => {
  for (const item of list) {
    if (!item.isComplate) continue
    const target = item.metadata.musicInfo
    if (target.source != musicInfo.source || target.id != musicInfo.id) continue
    if (item.metadata.quality != quality) continue
    const filePath = await resolveDownloadPath(item, resolveSavePath(item))
    if (filePath) return { filePath, quality: item.metadata.quality }
  }
  return null
}

const findBestCompletedDownload = async(
  list: readonly LX.Download.ListItem[],
  musicInfo: LX.Music.MusicInfoOnline,
  resolveDownloadPath: typeof getDownloadFilePath,
  resolveSavePath: typeof buildSavePath,
): Promise<{ filePath: string, quality: LX.Quality } | null> => {
  const matches = list
    .filter(item =>
      item.isComplate &&
      item.metadata.musicInfo.source == musicInfo.source &&
      item.metadata.musicInfo.id == musicInfo.id,
    )
    .sort((a, b) => qualityRank(a.metadata.quality) - qualityRank(b.metadata.quality))
  for (const item of matches) {
    const filePath = await resolveDownloadPath(item, resolveSavePath(item))
    if (filePath) return { filePath, quality: item.metadata.quality }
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
  findOfflineFallback?: (
    musicInfo: LX.Music.MusicInfoOnline,
  ) => Promise<{ url: string, quality: LX.Quality } | null>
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
  createOnlinePlaybackSession: PlaybackSessionFactories['createOnlinePlaybackSession']
  createLocalPlaybackSession: PlaybackSessionFactories['createLocalPlaybackSession']
  getDownloadList?: () => readonly LX.Download.ListItem[]
  getRequestedQuality?: () => LX.Quality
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
    const findOfflineFallback = musicInfo.source != 'local' && deps.findOfflineFallback != null
      ? async() => deps.findOfflineFallback!(musicInfo)
      : undefined
    return deps.createResolveSession({
      musicInfo,
      sourceIds,
      requestedQuality,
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
  const createPlaybackRequest: CreatePlaybackRequest = async({ musicInfo, reason }) => {
    const songIdentity = getPlaybackSongIdentity(musicInfo)
    const { policy, cacheMode, invalidateCachedUrls } = resolvePolicyForReason(reason)
    if ('progress' in musicInfo) {
      const path = await deps.getDownloadFilePath(musicInfo, deps.buildSavePath(musicInfo))
      return path
        ? {
            kind: 'direct',
            resource: {
              kind: 'direct',
              songIdentity,
              url: deps.encodePath(path),
              reportedQuality: musicInfo.metadata.quality,
            },
          }
        : {
            kind: 'session',
            session: await deps.createOnlinePlaybackSession({
              musicInfo: musicInfo.metadata.musicInfo,
              policy,
              cacheMode,
              invalidateCachedUrls,
            }),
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
    const requestedQuality = deps.getRequestedQuality?.()
    const resolvedQuality = requestedQuality == null
      ? undefined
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
        deps.getDownloadList?.() ?? [],
        musicInfo,
        resolvedQuality,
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
            reportedQuality: exactDownload.quality,
          },
        }
      }
      if (deps.isAudioCacheEnabled?.() !== false && deps.lookupAudioCacheComplete != null) {
        const exactCache = await deps.lookupAudioCacheComplete({
          provider: musicInfo.source,
          sourceTrackId: musicInfo.id,
          quality: resolvedQuality,
        }).catch(() => null)
        if (exactCache != null) {
          return {
            kind: 'direct',
            resource: {
              kind: 'direct',
              songIdentity,
              url: deps.encodePath(exactCache.filePath),
              reportedQuality: exactCache.quality,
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

const playbackSessionFactories = createPlaybackSessionFactories({
  readSettings: source => ({
    primaryId: getPlaybackPrimarySource(appSetting, source),
    fallbackIds: [...appSetting['common.apiFallbackSources']],
    requestedQuality: appSetting['player.playQuality'],
  }),
  cache: playbackUrlCache,
  adapter: playbackSourceAdapter,
  clock: playbackClock,
  createId: () => crypto.randomUUID(),
  diagnostics: { record: value => log.debug('playback source attempt', value) },
  reportPersistenceFailure: value => log.error('playback cache persistence failure', value),
  createResolveSession: createPlaybackResolveSession,
  createOnlineCandidateProvider: musicInfo => createOnlineCandidateProvider(
    musicInfo,
    findPlaybackCandidates,
  ),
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
    const [bestDownload, bestCache] = await Promise.all([
      findBestCompletedDownload(downloadList, musicInfo, getDownloadFilePath, buildSavePath),
      appSetting['player.audioCache.enable']
        ? findBestAudioCacheComplete({
          provider: musicInfo.source,
          sourceTrackId: musicInfo.id,
        }).catch(() => null)
        : Promise.resolve(null),
    ])
    if (bestDownload != null && bestCache != null) {
      const winner = qualityRank(bestDownload.quality) <= qualityRank(bestCache.quality)
        ? bestDownload
        : bestCache
      return { url: encodePath(winner.filePath), quality: winner.quality }
    }
    const chosen = bestDownload ?? bestCache
    return chosen == null ? null : { url: encodePath(chosen.filePath), quality: chosen.quality }
  },
})

const playbackMusicFacade = createPlaybackMusicFacade({
  getDownloadFilePath,
  buildSavePath,
  getLocalFilePath,
  encodePath,
  getWebDAVMusicUrl,
  createOnlinePlaybackSession: playbackSessionFactories.createOnlinePlaybackSession,
  createLocalPlaybackSession: playbackSessionFactories.createLocalPlaybackSession,
  getDownloadList: () => downloadList,
  getRequestedQuality: () => appSetting['player.playQuality'],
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
