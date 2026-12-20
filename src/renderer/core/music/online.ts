import { matchesQuality, normalizeQuality } from '@common/utils/quality'
import { MUSIC_URL_FALLBACK_TTL_MS } from '@common/storage/cache'
import { updateListMusics } from '@renderer/store/list/action'
import { appSetting } from '@renderer/store/setting'
import {
  saveLyric,
  saveMusicUrl,
  getMusicUrl as getStoreMusicUrl,
} from '@renderer/utils/ipc'
import {
  buildLyricInfo,
  getPlayQuality,
  handleGetOnlineLyricInfo,
  handleGetOnlineMusicUrl,
  handleGetOnlinePicUrl,
  getCachedLyricInfo,
  getMusicUrlCacheKey,
} from './utils'

export const getPrimaryMusicUrl = async({ musicInfo, quality, isRefresh, allowToggleSource = false, onToggleSource = () => {} }: {
  musicInfo: LX.Music.MusicInfoOnline
  quality?: LX.Quality
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<LX.Music.MusicUrlResult> => {
  const strict = appSetting['player.strictQuality']
  const targetQuality = quality ?? getPlayQuality(appSetting['player.playQuality'], musicInfo)
  const cacheKey = await getMusicUrlCacheKey(musicInfo, targetQuality)
  const cached = cacheKey == null || isRefresh ? null : await getStoreMusicUrl(cacheKey)
  const cachedQuality = normalizeQuality(cached?.reportedQuality)
  if (cached?.url && matchesQuality(targetQuality, cachedQuality, strict)) {
    return {
      url: cached.url,
      quality: cachedQuality ?? targetQuality,
      ...(cachedQuality ? { reportedQuality: cachedQuality } : {}),
      musicInfo,
    }
  }

  return handleGetOnlineMusicUrl({
    musicInfo,
    quality: targetQuality,
    strict,
    onToggleSource,
    isRefresh,
    allowToggleSource,
    cacheKey,
  }).then(({ url, quality: resolvedQuality, reportedQuality, musicInfo: resolvedMusicInfo, isFromCache, cacheKey: resolvedCacheKey, expiresAtMs }) => {
    if (!isFromCache && resolvedCacheKey != null) {
      const effectiveExpiresAtMs = typeof expiresAtMs == 'number' && Number.isSafeInteger(expiresAtMs) && expiresAtMs >= 0
        ? expiresAtMs
        : Date.now() + MUSIC_URL_FALLBACK_TTL_MS
      void saveMusicUrl(resolvedCacheKey, {
        url,
        reportedQuality: reportedQuality ?? null,
        expiresAtMs: effectiveExpiresAtMs,
      }, effectiveExpiresAtMs).catch(() => {})
    }
    return { url, quality: resolvedQuality, ...(reportedQuality ? { reportedQuality } : {}), musicInfo: resolvedMusicInfo }
  })
}

export const getMusicUrl = getPrimaryMusicUrl

export const getPicUrl = async({ musicInfo, listId, isRefresh, allowToggleSource = false, onToggleSource = () => {} }: {
  musicInfo: LX.Music.MusicInfoOnline
  listId?: string | null
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<string> => {
  if (musicInfo.meta.picUrl && !isRefresh) return musicInfo.meta.picUrl
  return handleGetOnlinePicUrl({ musicInfo, onToggleSource, isRefresh, allowToggleSource }).then(({ url, musicInfo: targetMusicInfo, isFromCache }) => {
    // picRequest = null
    if (listId) {
      musicInfo.meta.picUrl = url
      void updateListMusics([{ id: listId, musicInfo }])
    }
    // savePic({ musicInfo, url, listId })
    return url
  })
}
export const getLyricInfo = async({ musicInfo, isRefresh, allowToggleSource = false, onToggleSource = () => {} }: {
  musicInfo: LX.Music.MusicInfoOnline
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<LX.Player.LyricInfo> => {
  if (!isRefresh) {
    const lyricInfo = await getCachedLyricInfo(musicInfo)
    if (lyricInfo) return buildLyricInfo(lyricInfo)
  }

  // lrcRequest = music[musicInfo.source].getLyric(musicInfo)
  return handleGetOnlineLyricInfo({ musicInfo, onToggleSource, isRefresh, allowToggleSource }).then(async({ lyricInfo, musicInfo: targetMusicInfo, isFromCache }) => {
    // lrcRequest = null
    if (isFromCache) return buildLyricInfo(lyricInfo)
    if (targetMusicInfo.id == musicInfo.id) void saveLyric(musicInfo, lyricInfo)
    else void saveLyric(targetMusicInfo, lyricInfo)

    return buildLyricInfo(lyricInfo)
  })
}
