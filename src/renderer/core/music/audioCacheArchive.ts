import { qualityExtension } from '@common/utils/quality'
import { DOWNLOAD_STATUS } from '@common/constants'
import type { AudioCacheCompletedEventV1, AudioCacheKeyV1 } from '@common/storage/cache'
import { log } from '@common/utils'
import { filterFileName } from '@common/utils/common'
import { getFileStats, joinPath } from '@common/utils/nodejs'
import { clipFileNameLength, clipNameLength } from '@common/utils/tools'
import { appSetting } from '@renderer/store/setting'
import { postProcessArchivedDownload, upsertCompletedDownloadTask } from '@renderer/store/download/action'
import { buildSavePath } from '@renderer/store/download/utils'
import { copyAudioCacheToDownload } from '@renderer/utils/ipc'

export type AudioCacheArchiveOutcome =
  | 'disabled'
  | 'deduped'
  | 'skipped_existing'
  | 'missing'
  | 'copied'

export interface AudioCacheArchiverDependencies {
  isAutoArchiveEnabled: () => boolean
  getSavePath: (item: LX.Download.ListItem) => string
  getFileNameFormat: () => string
  getSkipExistFile: () => boolean
  getFileStats: (filePath: string) => Promise<{ size: number } | null>
  joinPath: (...parts: string[]) => string
  copyCompleteToDownload: (input: AudioCacheKeyV1 & { targetPath: string }) => Promise<boolean>
  postProcessDownload: (item: LX.Download.ListItem) => Promise<void>
  recordCompletedDownload: (item: LX.Download.ListItem) => Promise<void>
  getCompletedStatusText: () => string
  logError?: (message: string, error: unknown) => void
}

const normalizeDownloadExt = (ext: string, quality: LX.Quality): LX.Download.FileExt => {
  const lower = ext.toLowerCase()
  // Keep the container's real extension: the tag writer picks its format from it, and an
  // AAC or Ogg file named .mp3 would get an ID3 tag written into it.
  if (lower == 'flac' || lower == 'wav' || lower == 'ape' || lower == 'mp3' || lower == 'm4a' || lower == 'ogg') return lower
  return qualityExtension(quality)
}

export const buildArchivedDownloadItem = (
  event: AudioCacheCompletedEventV1,
  fileNameFormat: string,
  completedStatusText: string,
): LX.Download.ListItem => {
  const ext = normalizeDownloadExt(event.ext, event.quality)
  const fileName = filterFileName(`${clipFileNameLength(fileNameFormat
    .replace('歌名', event.musicInfo.name)
    .replace('歌手', clipNameLength(event.musicInfo.singer)))}.${ext}`)
  return {
    id: `${event.sourceTrackId}_${event.quality}_${ext}`,
    isComplate: true,
    status: DOWNLOAD_STATUS.COMPLETED,
    statusText: completedStatusText,
    downloaded: 0,
    total: 0,
    progress: 100,
    speed: '',
    writeQueue: 0,
    metadata: {
      musicInfo: event.musicInfo,
      url: null,
      quality: event.quality,
      reportedQuality: event.qualityConfirmed ? event.quality : null,
      ext,
      filePath: '',
      fileName,
    },
  }
}

export const createAudioCacheArchiver = (deps: AudioCacheArchiverDependencies) => {
  const inFlight = new Map<string, Promise<AudioCacheArchiveOutcome>>()

  const archiveCompletedEntry = async(
    event: AudioCacheCompletedEventV1,
  ): Promise<AudioCacheArchiveOutcome> => {
    if (!deps.isAutoArchiveEnabled()) return 'disabled'
    const dedupeKey = `${event.provider}:${event.sourceTrackId}:${event.quality}`
    const running = inFlight.get(dedupeKey)
    if (running != null) {
      await running.catch(() => {})
      return 'deduped'
    }

    const work = (async(): Promise<AudioCacheArchiveOutcome> => {
      const item = buildArchivedDownloadItem(
        event,
        deps.getFileNameFormat(),
        deps.getCompletedStatusText(),
      )
      const savePath = deps.getSavePath(item)
      if (!savePath) return 'missing'
      const filePath = deps.joinPath(savePath, item.metadata.fileName)
      item.metadata.filePath = filePath

      if (deps.getSkipExistFile()) {
        const existingStats = await deps.getFileStats(filePath).catch(() => null)
        if (existingStats != null && existingStats.size > 100) {
          return 'skipped_existing'
        }
      }

      const copied = await deps.copyCompleteToDownload({
        provider: event.provider,
        sourceTrackId: event.sourceTrackId,
        quality: event.quality,
        ...(event.qualityConfirmed ? { qualityConfirmed: true } : {}),
        targetPath: filePath,
      })
      if (!copied) return 'missing'

      const stats = await deps.getFileStats(filePath).catch(() => null)
      if (stats != null && stats.size > 0) {
        item.total = stats.size
        item.downloaded = stats.size
      }

      try {
        await deps.postProcessDownload(item)
      } catch (error) {
        deps.logError?.('audio cache auto-archive post-process failed', error)
      }

      await deps.recordCompletedDownload(item)
      return 'copied'
    })()

    inFlight.set(dedupeKey, work)
    try {
      return await work
    } finally {
      if (inFlight.get(dedupeKey) == work) inFlight.delete(dedupeKey)
    }
  }

  return { archiveCompletedEntry }
}

const defaultArchiver = createAudioCacheArchiver({
  isAutoArchiveEnabled: () => appSetting['player.audioCache.autoArchiveDownload'],
  getSavePath: buildSavePath,
  getFileNameFormat: () => appSetting['download.fileName'],
  getSkipExistFile: () => appSetting['download.skipExistFile'],
  getFileStats,
  joinPath,
  copyCompleteToDownload: copyAudioCacheToDownload,
  postProcessDownload: postProcessArchivedDownload,
  recordCompletedDownload: upsertCompletedDownloadTask,
  getCompletedStatusText: () => window.i18n?.t('download___status_completed') ?? '',
  logError: (message, error) => log.error(message, error),
})

export const handleAudioCacheEntryCompleted = defaultArchiver.archiveCompletedEntry
