import { downloadTaskId, getMFQualities, getQualityOrder, hasQuality, qualityExtension } from '@common/utils/quality'
import { DOWNLOAD_STATUS } from '@common/constants'
import { filterFileName } from '@common/utils/common'
import { buildLyrics } from './lrcTool'
import fs from 'fs'
import { clipFileNameLength, clipNameLength } from '@common/utils/tools'

/**
 * 保存歌词文件
 */
export const saveLrc = async(lrcData: LX.Music.LyricInfo, info: {
  filePath: string
  format: LX.LyricFormat
  downloadLxlrc: boolean
  downloadTlrc: boolean
  downloadRlrc: boolean
}) => {
  const iconv = (await import('iconv-lite')).default
  const lrc = buildLyrics(lrcData, info.downloadLxlrc, info.downloadTlrc, info.downloadRlrc)
  await fs.promises.writeFile(info.filePath, iconv.encode(lrc, info.format == 'gbk' ? 'gbk' : 'utf8', { addBOM: true }))
}

export const getExt = qualityExtension

export const getMusicType = (
  musicInfo: LX.Download.MusicInfo,
  type: LX.Quality,
  qualityList: LX.QualityList,
  strict = false,
): LX.Quality | null => {
  if (musicInfo.source == 'mf') {
    const available = getMFQualities(musicInfo.meta.track)
    return getQualityOrder(type, strict).find(q => available.includes(q)) ?? null
  }
  const supported = qualityList[musicInfo.source]
  const order = getQualityOrder(type, strict)
  const listed = order.find(quality => supported?.includes(quality) && hasQuality(musicInfo.meta._qualitys, quality))
  if (listed || strict) return listed ?? null
  // Stored quality info can be missing or stale, so request the song once anyway, as playback does.
  // Another source may still serve a platform that the primary source does not offer.
  if (!supported) return '128k'
  return order.reverse().find(quality => supported.includes(quality)) ?? null
}

export const createDownloadInfo = (
  musicInfo: LX.Download.MusicInfo,
  requested: LX.Quality,
  fileName: string,
  qualityList: LX.QualityList,
  listId?: string,
  strict = false,
  unsupportedMessage = '',
) => {
  const selected = getMusicType(musicInfo, requested, qualityList, strict)
  const type = selected ?? requested
  const ext = getExt(type)
  const key = downloadTaskId(musicInfo.id, type)
  const downloadInfo: LX.Download.ListItem = {
    id: key,
    isComplate: false,
    status: selected ? DOWNLOAD_STATUS.WAITING : DOWNLOAD_STATUS.ERROR,
    statusText: selected ? '待下载' : unsupportedMessage,
    downloaded: 0,
    total: 0,
    progress: 0,
    speed: '',
    writeQueue: 0,
    metadata: {
      musicInfo,
      url: null,
      quality: type,
      reportedQuality: null,
      ext,
      filePath: '',
      listId,
      fileName: filterFileName(`${clipFileNameLength(fileName
        .replace('歌名', musicInfo.name)
        .replace('歌手', clipNameLength(musicInfo.singer)))}.${ext}`),
    },
  }
  return downloadInfo
}
