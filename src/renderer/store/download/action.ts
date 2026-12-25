import type { Media } from '@common/musicFree'
import { PREMIUM_QUALITIES, getQualityOrder, matchesQuality, qualityExtension } from '@common/utils/quality'
import {
  musicFree,
  downloadTasksGet,
  // downloadListClear,
  downloadTasksCreate,
  downloadTasksRemove,
  downloadTasksUpdate,
} from '@renderer/utils/ipc'
import {
  downloadList,
} from './state'
import { markRaw, toRaw } from '@common/utils/vueTools'
import { getPrimaryMusicUrl as getMusicUrl, getPicUrl, getLyricInfo } from '@renderer/core/music/online'
import { appSetting } from '../setting'
import { proxyCallback } from '@renderer/worker/utils'
import { arrPush, arrUnshift, joinPath } from '@renderer/utils'
import { DOWNLOAD_STATUS } from '@common/constants'
import { proxy } from '../index'
import { buildSavePath } from './utils'
import { ensurePrimarySourceCapabilities } from '@renderer/core/music/primarySource'
import {
  acquireDownloadActivity,
  canStartDownload,
  getDownloadGeneration,
  registerDownloadController,
  reportDownloadError,
} from '@renderer/core/features/downloadRuntime'

const waitingUpdateTasks = new Map<string, LX.Download.ListItem>()
let timer: NodeJS.Timeout | null = null
let saving: Promise<void> = Promise.resolve()
const flushUpdates = async() => {
  if (timer) clearTimeout(timer)
  timer = null
  if (waitingUpdateTasks.size) {
    const tasks = Array.from(waitingUpdateTasks.values())
    waitingUpdateTasks.clear()
    saving = saving.catch(() => {}).then(async() => {
      try {
        await downloadTasksUpdate(tasks)
      } catch (error) {
        for (const task of tasks) {
          if (!waitingUpdateTasks.has(task.id)) waitingUpdateTasks.set(task.id, task)
        }
        throw error
      }
    })
  }
  await saving
}
const throttleUpdateTask = (tasks: LX.Download.ListItem[]) => {
  for (const task of tasks) waitingUpdateTasks.set(task.id, toRaw(task))
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    void flushUpdates().catch(reportDownloadError)
  }, 100)
}

const runingTask = new Map<string, LX.Download.ListItem>()
interface TaskRun {
  info: LX.Download.ListItem
  release: () => void
  cancelled: boolean
  started: boolean
  downloadId?: string
  start: Promise<void>
  finishing?: Promise<void>
  refreshing: Set<Promise<void>>
  /** The user started the task again while this cancelled run was still settling. */
  restartRequested: boolean
}
const taskRuns = new Map<string, TaskRun>()
const releaseTask = (run: TaskRun) => {
  if (taskRuns.get(run.info.id) != run) return
  taskRuns.delete(run.info.id)
  runingTask.delete(run.info.id)
  run.release()
  if (run.restartRequested && run.info.status == DOWNLOAD_STATUS.PAUSE && canStartDownload()) {
    setStatus(run.info, DOWNLOAD_STATUS.WAITING)
    void checkStartTask()
  }
}

// Read once. Later changes go to the database and to this list, which may also become empty again.
let loadingList: Promise<LX.Download.ListItem[]> | undefined
export const getDownloadList = async(): Promise<LX.Download.ListItem[]> => {
  return loadingList ??= downloadTasksGet().then(list => {
    for (const downloadInfo of list) {
      markRaw(downloadInfo.metadata)
      if (downloadInfo.status == DOWNLOAD_STATUS.RUN || downloadInfo.status == DOWNLOAD_STATUS.WAITING) {
        downloadInfo.status = DOWNLOAD_STATUS.PAUSE
        downloadInfo.statusText = window.i18n.t('download___status_paused')
      }
    }
    arrPush(downloadList, list)
    return downloadList
  }).catch(error => {
    loadingList = undefined
    throw error
  })
}

const addTasks = async(list: LX.Download.ListItem[]) => {
  const addMusicLocationType = appSetting['list.addMusicLocationType']

  await downloadTasksCreate(list.map(i => toRaw(i)), addMusicLocationType)

  if (addMusicLocationType === 'top') {
    arrUnshift(downloadList, list)
  } else {
    arrPush(downloadList, list)
  }
  window.app_event.downloadListUpdate()
}

const setStatusText = (downloadInfo: LX.Download.ListItem, text: string) => { // 设置状态文本
  downloadInfo.statusText = text
  throttleUpdateTask([downloadInfo])
}

const setUrl = (downloadInfo: LX.Download.ListItem, url: string) => {
  downloadInfo.metadata.url = downloadInfo.metadata.musicInfo.source == 'mf' ? null : url
  throttleUpdateTask([downloadInfo])
}

const updateFilePath = (downloadInfo: LX.Download.ListItem, filePath: string) => {
  downloadInfo.metadata.filePath = filePath
  throttleUpdateTask([downloadInfo])
}

const setProgress = (downloadInfo: LX.Download.ListItem, progress: LX.Download.ProgressInfo) => {
  downloadInfo.total = progress.total
  downloadInfo.downloaded = progress.downloaded
  downloadInfo.writeQueue = progress.writeQueue
  if (progress.progress == 100) {
    downloadInfo.speed = ''
    downloadInfo.progress = 99.99
    setStatusText(downloadInfo, window.i18n.t('download_status_write_queue', { num: progress.writeQueue }))
  } else {
    downloadInfo.speed = progress.speed
    downloadInfo.progress = progress.progress
  }
  throttleUpdateTask([downloadInfo])
}

const setStatus = (downloadInfo: LX.Download.ListItem, status: LX.Download.DownloadTaskStatus, statusText?: string) => { // 设置状态及状态文本
  if (statusText == null) {
    switch (status) {
      case DOWNLOAD_STATUS.RUN:
        statusText = window.i18n.t('download___status_running')
        break
      case DOWNLOAD_STATUS.WAITING:
        statusText = window.i18n.t('download___status_waiting')
        break
      case DOWNLOAD_STATUS.PAUSE:
        statusText = window.i18n.t('download___status_paused')
        break
      case DOWNLOAD_STATUS.ERROR:
        statusText = window.i18n.t('download___status_error')
        break
      case DOWNLOAD_STATUS.COMPLETED:
        statusText = window.i18n.t('download___status_completed')
        break
      default:
        statusText = ''
        break
    }
  }

  if (downloadInfo.statusText == statusText && downloadInfo.status == status) return

  if (status == DOWNLOAD_STATUS.COMPLETED) downloadInfo.isComplate = true
  downloadInfo.statusText = statusText
  downloadInfo.status = status
  throttleUpdateTask([downloadInfo])
}

// 修复 1.1.x版本 酷狗源歌词格式
const fixKgLyric = (lrc: string) => /\[00:\d\d:\d\d.\d+\]/.test(lrc) ? lrc.replace(/(?:\[00:(\d\d:\d\d.\d+\]))/gm, '[$1') : lrc

const getProxy = () => {
  return proxy.enable && proxy.host ? {
    host: proxy.host,
    port: parseInt(proxy.port || '80'),
  } : proxy.envProxy ? {
    host: proxy.envProxy.host,
    port: parseInt(proxy.envProxy.port || '80'),
  } : undefined
}

const getDownloadLyrics = async(musicInfo: LX.Download.MusicInfo): Promise<LX.Music.LyricInfo | null> => {
  if (!appSetting['download.isDownloadLrc'] && !appSetting['download.isEmbedLyric']) return null
  try {
    if (musicInfo.source == 'mf') return await musicFree('lyric', { id: musicInfo.meta.pluginId, track: musicInfo.meta.track })
    return await getLyricInfo({ musicInfo, isRefresh: false, allowToggleSource: appSetting['download.isUseOtherSource'] })
  } catch {
    // A missing lyric should not fail an otherwise successful download.
    return null
  }
}

const saveMeta = async(downloadInfo: LX.Download.ListItem, lyrics: ReturnType<typeof getDownloadLyrics>) => {
  if (downloadInfo.metadata.quality === 'ape') return
  const { musicInfo } = downloadInfo.metadata
  const pic = appSetting['download.isEmbedPic']
    ? musicInfo.meta.picUrl ?? (musicInfo.source == 'mf'
      ? null
      : getPicUrl({ musicInfo, isRefresh: false, allowToggleSource: appSetting['download.isUseOtherSource'] }).catch(() => null))
    : null
  const tasks = [pic, appSetting['download.isEmbedLyric'] ? lyrics : null] as const
  await Promise.all(tasks).then(async([imgUrl, lyrics]) => {
    const info = {
      filePath: downloadInfo.metadata.filePath,
      isEmbedLyricLx: appSetting['download.isEmbedLyricLx'],
      isEmbedLyricT: appSetting['download.isEmbedLyricT'],
      isEmbedLyricR: appSetting['download.isEmbedLyricR'],
      title: downloadInfo.metadata.musicInfo.name,
      artist: downloadInfo.metadata.musicInfo.singer?.replaceAll('、', ';'),
      album: downloadInfo.metadata.musicInfo.meta.albumName,
      APIC: imgUrl,
    }
    await window.lx.worker.download.writeMeta(info, lyrics ?? { lyric: '' }, getProxy())
  })
}

/**
 * 保存歌词文件
 * @param downloadInfo 下载任务信息
 */
const downloadLyric = async(downloadInfo: LX.Download.ListItem, lyrics: ReturnType<typeof getDownloadLyrics>) => {
  if (!appSetting['download.isDownloadLrc']) return
  await lyrics.then(async lrcs => {
    if (lrcs?.lyric) {
      const info = {
        filePath: downloadInfo.metadata.filePath.substring(0, downloadInfo.metadata.filePath.lastIndexOf('.')) + '.lrc',
        format: appSetting['download.lrcFormat'],
        downloadLxlrc: appSetting['download.isDownloadLxLrc'],
        downloadTlrc: appSetting['download.isDownloadTLrc'],
        downloadRlrc: appSetting['download.isDownloadRLrc'],
      }
      await window.lx.worker.download.saveLrc({ ...lrcs, lyric: fixKgLyric(lrcs.lyric) }, info)
    }
  })
}

let nextDownloadId = 0
const resolveDownloadUrl = async(downloadInfo: LX.Download.ListItem, isRefresh = false, run?: TaskRun): Promise<Media> => {
  const { musicInfo, quality } = downloadInfo.metadata
  if (musicInfo.source == 'mf') {
    const downloadId = String(++nextDownloadId)
    if (run) run.downloadId = downloadId
    try {
      return await musicFree('media', {
        id: musicInfo.meta.pluginId, track: musicInfo.meta.track, quality, strict: appSetting['player.strictQuality'], downloadId,
      })
    } finally {
      if (run) run.downloadId = undefined
    }
  }
  const toggleMusicInfo = musicInfo.meta.toggleMusicInfo
  if (toggleMusicInfo) {
    try {
      return await getMusicUrl({ musicInfo: toggleMusicInfo, isRefresh, quality, allowToggleSource: false })
    } catch {}
  }
  return getMusicUrl({ musicInfo, isRefresh, quality, allowToggleSource: appSetting['download.isUseOtherSource'] })
}

export const getDownloadUrl = async(downloadInfo: LX.Download.ListItem, isRefresh = false) => {
  return resolveDownloadUrl(downloadInfo, isRefresh).then(({ url }) => url).catch(() => '')
}

const getDownloadExt = (url: string, quality: LX.Quality): LX.Download.FileExt => {
  try {
    const ext = new URL(url).pathname.split('.').at(-1)?.toLowerCase()
    if (ext == 'flac' || ext == 'mp3' || ext == 'wav' || ext == 'ape' || ext == 'm4a' || ext == 'ogg') return ext
    if (ext == 'mp4' || ext == 'm4s') return 'm4a'
  } catch {}
  return qualityExtension(quality)
}

const applyDownloadUrl = (item: LX.Download.ListItem, result: Media, refreshing = false) => {
  const { metadata } = item
  const strict = appSetting['player.strictQuality']
  const quality = result.reportedQuality ?? result.quality ?? metadata.quality
  const ext = getDownloadExt(result.url, quality)
  // A live downloader and a partial file are bound to the original rendition.
  const pinned = refreshing || item.downloaded > 0
  if (!matchesQuality(metadata.quality, result.reportedQuality, strict) || !matchesQuality(metadata.quality, quality, strict) ||
    (pinned && (quality != metadata.quality || (metadata.ext && metadata.ext != ext) ||
      (metadata.reportedQuality != null && result.reportedQuality !== metadata.reportedQuality)))) {
    throw new Error(window.i18n.t('download_status_error_quality'))
  }
  if (!pinned && metadata.ext != ext) {
    metadata.fileName = metadata.fileName.replace(/\.[^.]+$/, '') + '.' + ext
    metadata.ext = ext
  }
  metadata.quality = quality
  // An unverified partial file stays unverified after the URL is refreshed.
  metadata.reportedQuality = item.downloaded && !metadata.reportedQuality ? null : result.reportedQuality ?? null
  setUrl(item, result.url)
}

const handleRefreshUrl = (run: TaskRun) => {
  const downloadInfo = run.info
  setStatusText(downloadInfo, window.i18n.t('download_status_error_refresh_url'))
  if (run.refreshing.size) return
  const refreshing = resolveDownloadUrl(downloadInfo, true, run)
    .then(async result => {
      if (run.cancelled || !!run.finishing || taskRuns.get(downloadInfo.id) != run) return
      applyDownloadUrl(downloadInfo, result, true)
      await window.lx.worker.download.updateUrl(downloadInfo.id, result.url, result.headers)
    })
    .catch(err => {
      if (!run.cancelled && !run.finishing) void finishTask(run, err.message).catch(reportDownloadError)
    })
  run.refreshing.add(refreshing)
  void refreshing.finally(() => { run.refreshing.delete(refreshing) })
}

const runDownloadPostProcess = async(downloadInfo: LX.Download.ListItem): Promise<void> => {
  const lyrics = getDownloadLyrics(downloadInfo.metadata.musicInfo)
  const results = await Promise.allSettled([saveMeta(downloadInfo, lyrics), downloadLyric(downloadInfo, lyrics)])
  const failed = results.find((result): result is PromiseRejectedResult => result.status == 'rejected')
  if (failed) {
    const error = failed.reason instanceof Error ? failed.reason : new Error(String(failed.reason))
    reportDownloadError(failed.reason)
    throw error
  }
}

export const postProcessArchivedDownload = async(downloadInfo: LX.Download.ListItem): Promise<void> => {
  if (!canStartDownload() || window.lx?.worker?.download == null) return
  const release = acquireDownloadActivity()
  try {
    await runDownloadPostProcess(downloadInfo)
  } finally {
    release()
  }
}

export const upsertCompletedDownloadTask = async(downloadInfo: LX.Download.ListItem): Promise<void> => {
  // Playback archives songs before anything else has needed the list.
  await getDownloadList()
  const existing = downloadList.find(item => item.id == downloadInfo.id)
  if (existing != null) {
    existing.metadata.reportedQuality = downloadInfo.metadata.reportedQuality
    existing.metadata.quality = downloadInfo.metadata.quality
    existing.metadata.ext = downloadInfo.metadata.ext
    existing.metadata.filePath = downloadInfo.metadata.filePath
    existing.metadata.fileName = downloadInfo.metadata.fileName
    existing.total = downloadInfo.total
    existing.downloaded = downloadInfo.downloaded
    existing.progress = 100
    existing.speed = ''
    existing.isComplate = true
    setStatus(existing, DOWNLOAD_STATUS.COMPLETED, downloadInfo.statusText)
    await flushUpdates()
    window.app_event.downloadListUpdate()
    return
  }
  markRaw(downloadInfo.metadata)
  await addTasks([downloadInfo])
}

const finishTask = async(run: TaskRun, message?: string): Promise<void> => {
  if (run.finishing) return run.finishing
  run.finishing = (async() => {
    const downloadInfo = run.info
    let writeError: Error | undefined
    let resultMessage = message
    await run.start.catch(() => {})
    await Promise.allSettled(run.refreshing)
    // Some errors have an empty text, so only a missing message means success.
    if (resultMessage == null) {
      // A downloaded file remains owned until both independent write paths settle.
      downloadInfo.progress = 100
      downloadInfo.isComplate = true
      try {
        await runDownloadPostProcess(downloadInfo)
      } catch (error) {
        writeError = error instanceof Error ? error : new Error(String(error))
        resultMessage = writeError.message
      }
    }
    if (run.started) await window.lx.worker.download.removeTask(downloadInfo.id)
    setStatus(downloadInfo, resultMessage == null ? DOWNLOAD_STATUS.COMPLETED : DOWNLOAD_STATUS.ERROR, resultMessage === '' ? undefined : resultMessage)
    releaseTask(run)
    void checkStartTask()
    if (writeError) throw writeError
  })()
  return run.finishing
}

const handleStartTask = async(run: TaskRun) => {
  const downloadInfo = run.info
  const { metadata } = downloadInfo
  if (downloadInfo.downloaded && appSetting['player.strictQuality'] && metadata.reportedQuality !== metadata.quality) {
    throw new Error(window.i18n.t('download_status_error_quality'))
  }
  let media: Media | undefined
  if (metadata.musicInfo.source == 'mf' || !metadata.url || !matchesQuality(metadata.quality, metadata.reportedQuality, appSetting['player.strictQuality'])) {
    setStatusText(downloadInfo, window.i18n.t('download_status_url_getting'))
    const result = await resolveDownloadUrl(downloadInfo, false, run)
    if (run.cancelled || !canStartDownload() || !frameworkEnabled(metadata.musicInfo)) {
      setStatus(downloadInfo, DOWNLOAD_STATUS.PAUSE)
      releaseTask(run)
      return
    }
    if (!result.url) {
      throw new Error(window.i18n.t('download_status_error_url_failed'))
    }
    applyDownloadUrl(downloadInfo, result)
    media = result
  }
  if (run.cancelled || !canStartDownload()) {
    setStatus(downloadInfo, DOWNLOAD_STATUS.PAUSE)
    releaseTask(run)
    return
  }

  const savePath = buildSavePath(downloadInfo)
  const filePath = joinPath(savePath, downloadInfo.metadata.fileName)
  if (downloadInfo.metadata.filePath != filePath) updateFilePath(downloadInfo, filePath)

  setStatusText(downloadInfo, window.i18n.t('download_status_start'))

  run.started = true
  const task = toRaw(downloadInfo)
  const transfer = media && metadata.musicInfo.source == 'mf' ? { ...task, metadata: { ...metadata, url: media.url } } : task
  await window.lx.worker.download.startTask(transfer, savePath, appSetting['download.skipExistFile'], proxyCallback((event: LX.Download.DownloadTaskActions) => {
    if (run.cancelled || !!run.finishing || taskRuns.get(downloadInfo.id) != run) return
    switch (event.action) {
      case 'start':
        setStatus(downloadInfo, DOWNLOAD_STATUS.RUN)
        break
      case 'complete':
        void finishTask(run).catch(reportDownloadError)
        break
      case 'refreshUrl':
        handleRefreshUrl(run)
        break
      case 'statusText':
        setStatusText(downloadInfo, event.data)
        break
      case 'progress':
        setProgress(downloadInfo, event.data)
        break
      case 'error':
        void finishTask(run, event.data.error
          ? window.i18n.t(event.data.error) + (event.data.message ?? '')
          : event.data.message ?? window.i18n.t('download___status_error'),
        ).catch(reportDownloadError)
        break
      default:
        break
    }
  }), getProxy(), media?.headers)
}
const frameworkEnabled = (song: LX.Download.MusicInfo) => {
  const mode = appSetting['common.sourceFramework']
  return song.source == 'mf' ? mode == 'dual' || mode == 'mf' : mode != 'mf'
}

const startTask = async(downloadInfo: LX.Download.ListItem) => {
  if (!canStartDownload() || taskRuns.has(downloadInfo.id)) return
  if (!frameworkEnabled(downloadInfo.metadata.musicInfo)) {
    setStatus(downloadInfo, DOWNLOAD_STATUS.PAUSE)
    return
  }
  const run: TaskRun = {
    info: downloadInfo,
    release: acquireDownloadActivity(),
    cancelled: false,
    started: false,
    start: Promise.resolve(),
    refreshing: new Set(),
    restartRequested: false,
  }
  setStatus(downloadInfo, DOWNLOAD_STATUS.RUN)
  runingTask.set(downloadInfo.id, downloadInfo)
  taskRuns.set(downloadInfo.id, run)
  run.start = handleStartTask(run)
  void run.start.catch(error => {
    if (run.cancelled) {
      if (!run.started) {
        setStatus(run.info, DOWNLOAD_STATUS.PAUSE)
        releaseTask(run)
      }
      return
    }
    reportDownloadError(error)
    void finishTask(run, error instanceof Error ? error.message : String(error)).catch(reportDownloadError)
  })
}

const checkStartTask = async() => {
  while (canStartDownload() && runingTask.size < appSetting['download.maxDownloadNum']) {
    // Skip cancelled runs that are still settling. Never allocate a copy of the waiting list.
    const next = downloadList.find(item => item.status == DOWNLOAD_STATUS.WAITING && !taskRuns.has(item.id))
    if (!next) return
    await startTask(next)
  }
}

/**
 * 过滤重复任务
 * @param list
 */
const filterTask = (list: LX.Download.ListItem[]) => {
  const set = new Set<string>()
  for (const item of downloadList) set.add(item.id)
  return list.filter(item => {
    if (set.has(item.id)) return false
    markRaw(item.metadata)
    set.add(item.id)
    return true
  })
}
/**
 * 创建下载任务
 * @param list 要下载的歌曲
 * @param quality 下载音质
 */
export const createDownloadTasks = async(list: LX.Download.MusicInfo[], quality: LX.Quality, listId?: string) => {
  list = list.filter(frameworkEnabled).map(item => toRaw(item))
  if (!list.length || !canStartDownload()) return
  const release = acquireDownloadActivity()
  const version = getDownloadGeneration()
  try {
    const qualitys: LX.QualityList = {}
    const strict = appSetting['player.strictQuality']
    const tiers = getQualityOrder(quality, strict)
    await Promise.all([...new Set(list.map(info => info.source))].map(async source => {
      if (source == 'mf') return
      const capabilities = await ensurePrimarySourceCapabilities(source)
      const info = capabilities.sources[source]
      if (!info?.actions.includes('musicUrl')) return
      qualitys[source] = [...info.qualitys]
      const wanted = PREMIUM_QUALITIES.filter(q => tiers.includes(q) && info.qualitys.includes(q))
      if (!wanted.length || !canStartDownload(version)) return
      const { refreshMusicQualityList } = await import('@renderer/utils/musicSdk/qualityDetail')
      await refreshMusicQualityList(list.filter((song): song is LX.Music.MusicInfoOnline => song.source == source), wanted)
    }))
    if (!canStartDownload(version)) return
    await getDownloadList()
    if (!canStartDownload(version)) return
    const tasks = filterTask(await window.lx.worker.download.createDownloadTasks(list, quality,
      appSetting['download.fileName'], qualitys, listId, strict, window.i18n.t('download_status_error_quality')))
    if (!canStartDownload(version)) return
    if (tasks.length) await addTasks(tasks)
    if (!canStartDownload(version)) {
      for (const task of tasks) setStatus(task, DOWNLOAD_STATUS.PAUSE)
      return
    }
    await checkStartTask()
  } finally {
    release()
  }
}

/**
 * 开始下载任务
 * @param list
 */
export const startDownloadTasks = async(list: LX.Download.ListItem[]) => {
  if (!canStartDownload()) return
  for (const downloadInfo of list) {
    switch (downloadInfo.status) {
      case DOWNLOAD_STATUS.PAUSE:
      case DOWNLOAD_STATUS.ERROR: {
        const settlingRun = taskRuns.get(downloadInfo.id)
        if (settlingRun) {
          // startTask cannot begin until the cancelled run is released; releaseTask queues it then.
          settlingRun.restartRequested = true
          setStatus(downloadInfo, DOWNLOAD_STATUS.WAITING)
        } else if (runingTask.size < appSetting['download.maxDownloadNum']) await startTask(downloadInfo)
        else setStatus(downloadInfo, DOWNLOAD_STATUS.WAITING)
        break
      }
      default:
        break
    }
  }
  void checkStartTask()
}

const cancelRun = (run: TaskRun) => {
  if (run.cancelled) return
  run.cancelled = true
  if (run.downloadId) void musicFree('cancelDownload', { downloadId: run.downloadId }).catch(() => {})
}

/**
 * 暂停下载任务
 * @param list
 */
export const pauseDownloadTasks = async(list: LX.Download.ListItem[], remove = false) => {
  const pauses: Array<Promise<void>> = []
  for (const downloadInfo of list) {
    const run = taskRuns.get(downloadInfo.id)
    if (run) {
      run.restartRequested = false
      if (run.finishing) {
        pauses.push(run.finishing)
        continue
      }
      cancelRun(run)
      pauses.push((async() => {
        await run.start.catch(() => {})
        await Promise.allSettled(run.refreshing)
        if (taskRuns.get(downloadInfo.id) !== run) return
        if (run.started) {
          if (remove) await window.lx.worker.download.removeTask(downloadInfo.id)
          else await window.lx.worker.download.pauseTask(downloadInfo.id)
        }
        setStatus(downloadInfo, DOWNLOAD_STATUS.PAUSE)
        releaseTask(run)
      })())
    } else if ([DOWNLOAD_STATUS.RUN, DOWNLOAD_STATUS.WAITING, DOWNLOAD_STATUS.ERROR].some(status => status == downloadInfo.status)) {
      setStatus(downloadInfo, DOWNLOAD_STATUS.PAUSE)
    }
  }
  const results = await Promise.allSettled(pauses)
  const failed = results.find((result): result is PromiseRejectedResult => result.status == 'rejected')
  if (failed) throw failed.reason
  void checkStartTask()
}

/**
 * 移除下载任务
 * @param ids 要移除的任务Id
 */
export const removeDownloadTasks = async(ids: string[]) => {
  const idsSet = new Set<string>(ids)
  await pauseDownloadTasks(downloadList.filter(task => idsSet.has(task.id)), true)
  // Persist pause updates before deletion, so a delayed update cannot recreate a row.
  await flushUpdates()
  await downloadTasksRemove(ids)
  const newList = downloadList.filter(task => !idsSet.has(task.id))
  downloadList.splice(0, downloadList.length)
  arrPush(downloadList, newList)


  void checkStartTask()
  window.app_event.downloadListUpdate()
}

registerDownloadController({
  pauseDisabledSources: async() => {
    await pauseDownloadTasks(downloadList.filter(task =>
      (task.status == DOWNLOAD_STATUS.WAITING || task.status == DOWNLOAD_STATUS.RUN) && !frameworkEnabled(task.metadata.musicInfo),
    ))
  },
  stopScheduling: () => {
    for (const task of downloadList) {
      if (task.status == DOWNLOAD_STATUS.WAITING) setStatus(task, DOWNLOAD_STATUS.PAUSE)
    }
    for (const run of taskRuns.values()) {
      run.restartRequested = false
      // A pending URL is not permission to start a new transfer after this transition.
      if (!run.started) {
        cancelRun(run)
        setStatus(run.info, DOWNLOAD_STATUS.PAUSE)
      }
    }
  },
  pause: async() => { await pauseDownloadTasks([...downloadList]) },
  flush: flushUpdates,
})
