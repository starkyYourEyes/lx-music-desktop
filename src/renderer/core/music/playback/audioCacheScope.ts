import { LIST_IDS } from '@common/constants'
import type { AudioCacheKeyV1 } from '@common/storage/cache'
import type { AudioStreamCacheSessionBridge } from './session'

/**
 * Lists that do not count as "my lists" for the only-my-lists audio cache option:
 * the default listening list (search/online-list clicks are auto-added there),
 * temporary playback lists, the download list, and WebDAV.
 */
export const NON_PERSONAL_LIST_IDS: ReadonlySet<string> = new Set([
  LIST_IDS.DEFAULT,
  LIST_IDS.TEMP,
  LIST_IDS.DOWNLOAD,
  LIST_IDS.WEBDAV,
])

export const isInMyLists = (listIds: readonly string[]): boolean =>
  listIds.some(listId => !NON_PERSONAL_LIST_IDS.has(listId))

export interface AudioCacheWritePolicyDependencies {
  isOnlyMyListsEnabled: () => boolean
  getMusicExistListIds: (musicInfoId: string) => Promise<string[]>
}

/** Decides whether a newly played online song may be written to the audio cache. */
export const createAudioCacheWritePolicy = (
  deps: AudioCacheWritePolicyDependencies,
) => async(musicInfo: LX.Music.MusicInfoOnline): Promise<boolean> => {
  if (!deps.isOnlyMyListsEnabled()) return true
  try {
    return isInMyLists(await deps.getMusicExistListIds(musicInfo.id))
  } catch {
    // The user asked to limit caching; when membership is unknown, do not cache.
    return false
  }
}

/**
 * Stream cache bridge for songs the write policy declines: a track whose resolved quality is
 * already complete on disk is still served through the proxy fast path (complete entries are
 * never rewritten); anything else streams directly from upstream and writes nothing.
 */
export const createReadOnlyAudioStreamCache = (
  bridge: AudioStreamCacheSessionBridge,
  lookupAudioCacheComplete: (input: AudioCacheKeyV1) => Promise<{ qualityConfirmed?: boolean } | null>,
): AudioStreamCacheSessionBridge => ({
  registerStream: async input => {
    const complete = await lookupAudioCacheComplete({
      provider: input.provider,
      sourceTrackId: input.sourceTrackId,
      quality: input.quality,
      ...(input.qualityConfirmed ? { qualityConfirmed: true } : {}),
    }).catch(() => null)
    return complete == null || (input.qualityConfirmed && !complete.qualityConfirmed) ? null : bridge.registerStream(input)
  },
  confirmStream: async token => bridge.confirmStream(token),
  abortStream: async(token, options) => bridge.abortStream(token, options),
})
