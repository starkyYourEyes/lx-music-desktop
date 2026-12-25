import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { File } from '@common/constants_sync'
import { WIN_MAIN_RENDERER_EVENT_NAME } from '@common/ipcNames'
import {
  createCounts, createListeningSync, getSongKey, parseListeningSyncData, type ListeningCounts, type ListeningSyncData,
} from '@common/listeningTime/sync'
import type { ListeningOverviewV1, ListeningStatsV1 } from '@common/storage/playback'
import { createAtomicJsonFile, type AtomicJsonFile } from '@main/storage/atomicJsonFile'
import { sendEvent } from '@main/modules/winMain/main'
import log from './log'

const toCounts = ({ total, daily, tracks }: ListeningStatsV1): ListeningCounts => {
  const counts = createCounts()
  counts.ms = total.playedMs
  for (const { localDay, playedMs } of daily) counts.days[localDay] = playedMs
  for (const { source, sourceTrackId, name, singer, playedMs, playCount } of tracks) {
    const song = { source, id: sourceTrackId, name, singer, ms: playedMs, plays: playCount }
    counts.songs[getSongKey(song)] = song
    counts.plays += playCount
  }
  return counts
}

const getFilePath = () => path.join(global.lxDataPath, File.clientDataPath, File.listeningTimeJSON)
let file: AtomicJsonFile<ListeningSyncData> | null = null
const getFile = () => file ??= createAtomicJsonFile<ListeningSyncData>({
  filePath: getFilePath(),
  validate: (value): value is ListeningSyncData => parseListeningSyncData(value) != null,
  shouldPreservePrevious: () => false,
})

/** 听歌时间页面的内容要重新读取 */
export const sendListeningChanged = () => { sendEvent(WIN_MAIN_RENDERER_EVENT_NAME.playback_listening_changed) }

export const listeningSync = createListeningSync({
  readLocal: async() => toCounts(await global.lx.worker.dbService.playbackGetListeningStats()),
  async read() {
    try {
      return parseListeningSyncData(await getFile().read())
    } catch (error) {
      // 读不出来可能只是暂时的，下次再试；内容坏了才留个备份重新开始
      if ((error as NodeJS.ErrnoException).code) throw error
      log.r_error('listening time sync data is damaged:', error)
      await fs.rename(getFilePath(), `${getFilePath()}.corrupt-${Date.now()}`)
      return null
    }
  },
  async write(data) { await getFile().replace(data) },
  createId: randomUUID,
  delay(callback, ms) {
    const timer = setTimeout(() => { callback() }, ms)
    return () => { clearTimeout(timer) }
  },
  onChange: sendListeningChanged,
  onError(message, error) { log.r_warn(message, error) },
})

/** 开着客户端同步时，加上其他设备的计数 */
export const getListeningOverview = async(stats: ListeningStatsV1): Promise<ListeningOverviewV1> => {
  const { 'sync.enable': isEnabled, 'sync.mode': mode } = global.lx.appSetting
  const total = isEnabled && mode == 'client'
    ? await listeningSync.getTotal(toCounts(stats)).catch(error => {
      log.r_error('read listening time of other devices failed:', error)
      return null
    })
    : null
  if (!total) return { ...stats, devices: [] }
  const { counts, devices } = total
  return {
    version: 1,
    total: { playedMs: counts.ms },
    daily: Object.entries(counts.days).map(([localDay, playedMs]) => ({ localDay, playedMs })),
    tracks: Object.values(counts.songs).map(({ source, id, name, singer, ms, plays }) => ({ source, sourceTrackId: id, name, singer, playedMs: ms, playCount: plays })),
    updatedAtMs: stats.updatedAtMs,
    devices: devices.map(({ name, ms }) => ({ name, playedMs: ms })),
  }
}
