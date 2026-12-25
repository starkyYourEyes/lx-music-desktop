// import { getSongListSetting } from '@renderer/utils/data'
import { deduplicationList, toNewMusicInfo } from '@renderer/utils'
import musicSdk from '@renderer/utils/musicSdk'
import { getKugouMusicPlaylistDetail, getNeteasePlaylistDetail, getQQMusicPlaylistDetail } from '@renderer/utils/ipc'
import { getKugouMusicAccountKey } from '@renderer/store/kugouMusic'
import { getQQMusicAccountKey } from '@renderer/store/qqMusic'
import { getDailyRecommendPlaylistDetail, loadDailyRecommendSongs } from '@renderer/store/dailyRecommend/action'
import { DAILY_RECOMMEND_TEMP_LIST_ID } from '@renderer/store/dailyRecommend/state'
import { getQQDailyRecommendPlaylistDetail } from '@renderer/store/qqDailyRecommend/action'
import { QQ_DAILY_RECOMMEND_LIST_ID, qqDailyRecommendGeneration } from '@renderer/store/qqDailyRecommend/state'
import { kugouGlobalCollectionId } from '@common/kugouMusic'
import { markRaw, markRawList } from '@common/utils/vueTools'
import { BoundedCache } from '@common/performance/boundedCache'
import { CACHE_IDLE_TTL, getCacheProfile, registerCacheProfile } from '@common/performance/cacheProfile'
import {
  tags,
  listInfo,
  listDetailInfo,
  selectListInfo,
  isVisibleListDetail,
  openSongListInputInfo,
} from './state'
import type {
  ListDetailInfo,
  ListInfoItem,
  ListInfo,
  TagInfo,
} from './state'

const cache = new BoundedCache<string, any>({
  maxEntries: getCacheProfile().onlineEntries,
  maxWeight: getCacheProfile().onlineSongs,
  weight: (result, key) => key.startsWith('slist__') ? 0 : result.list?.length ?? 0,
  ttl: CACHE_IDLE_TTL,
})
registerCacheProfile(profile => { cache.configure({ maxEntries: profile.onlineEntries, maxWeight: profile.onlineSongs }) })
export const clearSongListCache = () => { cache.clear() }
const deleteCacheByPrefix = (prefix: string) => {
  for (const existingKey of [...cache.keys()]) {
    if (existingKey.startsWith(prefix)) cache.delete(existingKey)
  }
}
const neteasePrivateRadarPlaylistId = '3136952023'

const isNeteasePrivateRadarPlaylist = (id: string, source: LX.OnlineSource) => {
  return source == 'wy' && id == neteasePrivateRadarPlaylistId
}

const isNeteaseDailyRecommendPlaylist = (id: string, source: LX.OnlineSource) => {
  return source == 'wy' && id == DAILY_RECOMMEND_TEMP_LIST_ID
}

const isQQDailyRecommendPlaylist = (id: string, source: LX.OnlineSource) => {
  return source == 'tx' && id == QQ_DAILY_RECOMMEND_LIST_ID
}

const shouldUseNeteasePlaylistDetail = (id: string, source: LX.OnlineSource) => {
  return source == 'wy' && !isNeteaseDailyRecommendPlaylist(id, source)
}

const isKugouCollection = (id: string, source: LX.OnlineSource) => {
  return source == 'kg' && kugouGlobalCollectionId(id) != null
}

const getListDetailCachePrefix = (id: string, source: LX.OnlineSource) => {
  if (isKugouCollection(id, source)) return `kg_sdetail__${getKugouMusicAccountKey() ?? 'guest'}__${source}__${id}__`
  const detailType = isQQDailyRecommendPlaylist(id, source)
    ? `qq_daily_recommend__${getQQMusicAccountKey() ?? 'guest'}__${qqDailyRecommendGeneration.value}`
    : isNeteaseDailyRecommendPlaylist(id, source)
      ? 'netease_daily_recommend'
      : shouldUseNeteasePlaylistDetail(id, source)
        ? isNeteasePrivateRadarPlaylist(id, source) ? 'netease_user_sdetail' : 'netease_sdetail'
        : source == 'tx'
          ? `qq_sdetail__${getQQMusicAccountKey() ?? 'guest'}`
          : 'sdetail'
  return `${detailType}__${source}__${id}__`
}

const getListDetailCacheKey = (id: string, source: LX.OnlineSource, page: number) => {
  return `${getListDetailCachePrefix(id, source)}${page}`
}

const normalizeMusicSdkListDetail = (result: ListDetailInfo): ListDetailInfo => {
  result.list = markRawList(deduplicationList(result.list.map(m => toNewMusicInfo(m)) as LX.Music.MusicInfoOnline[]))
  return result
}

const normalizeIpcListDetail = (
  result: LX.Netease.PlaylistDetailInfo | LX.QQMusic.PlaylistDetailInfo | ListDetailInfo,
): ListDetailInfo => {
  return {
    ...result,
    source: result.source,
    info: {
      ...result.info,
      desc: result.info.desc ?? undefined,
    },
    list: markRawList(deduplicationList(result.list)),
  }
}

const loadMusicSdkListDetail = async(id: string, source: LX.OnlineSource, page: number) => {
  return normalizeMusicSdkListDetail(await musicSdk[source]?.songList.getListDetail(id, page))
}

const loadKugouPlaylistDetail = async(id: string, source: LX.OnlineSource, page: number) => {
  if (!isKugouCollection(id, source)) return loadMusicSdkListDetail(id, source, page)

  return getKugouMusicPlaylistDetail(id, page)
    .then(result => normalizeIpcListDetail({ ...result, id, key: null, desc: null, noItemLabel: '' }))
    .catch(async err => {
      // The legacy loader always returns the entire playlist.
      if (page != 1) throw err
      console.warn('Load KuGou playlist detail failed, fallback to source sdk:', err)
      return loadMusicSdkListDetail(id, source, page)
        .then(result => {
          if (!result.list.length) throw err
          return result
        })
        .catch(() => { throw err })
    })
}

const loadNeteasePlaylistDetail = async(id: string, source: LX.OnlineSource, page: number) => {
  if (!shouldUseNeteasePlaylistDetail(id, source)) return loadKugouPlaylistDetail(id, source, page)

  return getNeteasePlaylistDetail(id, page)
    .then(normalizeIpcListDetail)
    .catch(async err => {
      console.warn('Load NetEase playlist detail failed, fallback to source sdk:', err)
      return loadMusicSdkListDetail(id, source, page).catch(() => { throw err })
    })
}

const loadQQMusicPlaylistDetail = async(id: string, source: LX.OnlineSource, page: number) => {
  if (source != 'tx') return loadNeteasePlaylistDetail(id, source, page)

  return getQQMusicPlaylistDetail(id, page)
    .then(normalizeIpcListDetail)
    .catch(async err => {
      console.warn('Load QQ Music playlist detail failed, fallback to source sdk:', err)
      return loadMusicSdkListDetail(id, source, page)
    })
}

const loadListDetail = async(id: string, source: LX.OnlineSource, page: number, isRefresh = false): Promise<ListDetailInfo> => {
  const key = getListDetailCacheKey(id, source, page)
  const isQQDailyRecommend = isQQDailyRecommendPlaylist(id, source)
  const qqAccountKey = isQQDailyRecommend ? getQQMusicAccountKey() : null
  if (isRefresh) deleteCacheByPrefix(getListDetailCachePrefix(id, source))
  if (!isRefresh && cache.has(key)) return cache.get(key)
  const cacheGeneration = cache.generation

  let result: ListDetailInfo
  let qqDailyGeneration: number | null = null
  if (isQQDailyRecommend) {
    const detail = getQQDailyRecommendPlaylistDetail(isRefresh, qqAccountKey)
    qqDailyGeneration = qqDailyRecommendGeneration.value
    result = normalizeIpcListDetail(await detail)
  } else if (isNeteaseDailyRecommendPlaylist(id, source)) {
    result = normalizeIpcListDetail(await getDailyRecommendPlaylistDetail(isRefresh))
  } else {
    result = await loadQQMusicPlaylistDetail(id, source, page)
  }

  const isCurrentQQDailyRecommend = !isQQDailyRecommend || (
    qqAccountKey == getQQMusicAccountKey() &&
    qqDailyGeneration == qqDailyRecommendGeneration.value
  )
  const isCurrentPlaylist = isQQDailyRecommend || key == getListDetailCacheKey(id, source, page)
  if (cacheGeneration == cache.generation && isCurrentQQDailyRecommend && isCurrentPlaylist) {
    cache.set(isQQDailyRecommend ? getListDetailCacheKey(id, source, page) : key, result)
  }
  return result
}

export const setTags = (tagInfo: TagInfo, source: LX.OnlineSource) => {
  tags[source] = markRaw(tagInfo)
}

export const clearList = () => {
  listInfo.list = []
  listInfo.total = 0
  listInfo.noItemLabel = ''
  listInfo.page = 1
  listInfo.key = ''
  clearSongListCache()
}

export const setList = (result: ListInfo, tagId: string, sortId: string, page: number) => {
  listInfo.list = markRaw([...result.list])
  if (page == 1 || (result.total && result.list.length)) listInfo.total = result.total
  else listInfo.total = result.limit * page
  listInfo.limit = result.limit
  listInfo.page = page
  listInfo.source = result.source
  listInfo.tagId = tagId
  listInfo.sortId = sortId
  if (result.list.length) listInfo.noItemLabel = ''
  else if (page == 1) listInfo.noItemLabel = window.i18n.t('no_item')
}
export const setListDetail = (result: ListDetailInfo, id: string, page: number) => {
  listDetailInfo.list = markRaw([...result.list])
  listDetailInfo.id = id
  listDetailInfo.source = result.source
  if (page == 1 || (result.total && result.list.length)) listDetailInfo.total = result.total
  else listDetailInfo.total = result.limit * page
  listDetailInfo.limit = result.limit
  listDetailInfo.page = page
  listDetailInfo.info = markRaw({ ...result.info })
  if (result.list.length) listDetailInfo.noItemLabel = ''
  else if (page == 1) listDetailInfo.noItemLabel = window.i18n.t('no_item')
}

export const setSelectListInfo = (info: ListInfoItem) => {
  selectListInfo.author = info.author
  selectListInfo.desc = info.desc
  selectListInfo.id = info.id
  selectListInfo.img = info.img
  selectListInfo.name = info.name
  selectListInfo.play_count = info.play_count
  selectListInfo.source = info.source
}
export const clearListDetail = () => {
  clearSongListCache()
  listDetailInfo.list = []
  listDetailInfo.id = ''
  listDetailInfo.source = 'kw'
  listDetailInfo.total = 0
  listDetailInfo.limit = 30
  listDetailInfo.page = 1
  listDetailInfo.key = null
  listDetailInfo.info = {}
  listDetailInfo.noItemLabel = ''
}

export const getTags = async<T extends LX.OnlineSource>(source: T) => {
  return musicSdk[source]?.songList.getTags() as Promise<TagInfo<T>>
}


/**
 * 获取歌单列表
 * @param source 歌单源
 * @param tabId 类型id
 * @param sortId 排序
 * @param page 页数
 * @param isRefresh 是否跳过缓存
 * @returns
 */
export const getAndSetList = async(source: LX.OnlineSource, tabId: string, sortId: string, page: number, isRefresh = false) => {
  const prefix = `slist__${source}__${sortId}__${tabId}__`
  if (isRefresh) deleteCacheByPrefix(prefix)
  // let source = rootState.setting.songList.source
  // let tabId = rootState.setting.songList.tagInfo.id
  // let sortId = rootState.setting.songList.sortId
  // console.log(sortId)
  let key = `${prefix}${page}`
  // if (state.list.list.length && state.list.key == key) return
  if (!isRefresh) {
    if (listInfo.key == key && listInfo.list.length) return
    if (cache.has(key)) {
      listInfo.key = key
      setList(cache.get(key), tabId, sortId, page)
      return
    }
  }
  listInfo.noItemLabel = window.i18n.t('list__loading')
  listInfo.key = key
  // clearList()
  const cacheGeneration = cache.generation
  return musicSdk[source]?.songList.getList(sortId, tabId, page).then((result: ListInfo) => {
    if (cacheGeneration == cache.generation) cache.set(key, result)
    if (key != listInfo.key) return
    setList(result, tabId, sortId, page)
  }).catch((error: any) => {
    clearList()
    listInfo.noItemLabel = window.i18n.t('list__load_failed')
    console.log(error)
    throw error
  })
}

/**
 * 获取歌单内单页歌曲
 * @param id 歌单id
 * @param source 歌单源
 * @param isRefresh 是否跳过缓存
 * @returns
 */
export const getListDetail = async(id: string, source: LX.OnlineSource, page: number, isRefresh = false): Promise<ListDetailInfo> => {
  return loadListDetail(id, source, page, isRefresh)
}

/**
 * 获取歌单内全部歌曲
 * @param id 歌单id
 * @param source 歌单源
 * @param isRefresh 是否跳过缓存
 * @returns
 */
export const getListDetailAll = async(id: string, source: LX.OnlineSource, isRefresh = false): Promise<LX.Music.MusicInfoOnline[]> => {
  // console.log(source, id)
  const isQQDaily = isQQDailyRecommendPlaylist(id, source)
  if (isQQDaily || isNeteaseDailyRecommendPlaylist(id, source)) {
    const songs = isQQDaily
      ? (await getQQDailyRecommendPlaylistDetail(isRefresh, getQQMusicAccountKey())).list
      : await loadDailyRecommendSongs(isRefresh)
    // Empty while recommendations are off or the account is logged out. A saved playlist must not be updated with that.
    if (!songs.length) throw new Error('Daily recommendations are unavailable')
    return deduplicationList(songs)
  }

  // eslint-disable-next-line @typescript-eslint/promise-function-async
  const loadData = (id: string, page: number): Promise<ListDetailInfo> => {
    return loadListDetail(id, source, page, isRefresh)
  }
  // eslint-disable-next-line @typescript-eslint/promise-function-async
  return loadData(id, 1).then((result: ListDetailInfo) => {
    if (result.total <= result.limit) return result.list

    let maxPage = Math.ceil(result.total / result.limit)
    // eslint-disable-next-line @typescript-eslint/promise-function-async
    const loadDetail = (loadPage = 2): Promise<ListDetailInfo['list']> => {
      return loadPage == maxPage
        ? loadData(id, loadPage).then((result: ListDetailInfo) => result.list)
        // eslint-disable-next-line @typescript-eslint/promise-function-async
        : loadData(id, loadPage).then((result1: ListDetailInfo) => loadDetail(++loadPage).then((result2: ListDetailInfo['list']) => [...result1.list, ...result2]))
    }
    return loadDetail().then(result2 => [...result.list, ...result2])
  }).then((list: ListDetailInfo['list']) => deduplicationList(list))
}


/**
 * 获取并设置歌单内单页歌曲
 * @param id 歌单id
 * @param source 歌单源
 * @param isRefresh 是否跳过缓存
 * @returns
 */
export const getAndSetListDetail = async(id: string, source: LX.OnlineSource, page: number, isRefresh = false) => {
  let key = getListDetailCacheKey(id, source, page)
  const qqAccountKey = source == 'tx' ? getQQMusicAccountKey() : null
  const isCurrentRequest = () => key == listDetailInfo.key &&
    (source != 'tx' || qqAccountKey == getQQMusicAccountKey()) &&
    (source != 'kg' || key == getListDetailCacheKey(id, source, page))

  if (!isRefresh && listDetailInfo.key == key && listDetailInfo.list.length) return

  listDetailInfo.key = key
  listDetailInfo.noItemLabel = window.i18n.t('list__loading')

  return getListDetail(id, source, page, isRefresh).then((result: ListDetailInfo) => {
    if (!isCurrentRequest()) return
    setListDetail(result, id, page)
  }).catch((error: any) => {
    if (isCurrentRequest()) {
      clearListDetail()
      listDetailInfo.noItemLabel = window.i18n.t('list__load_failed')
      console.log(error)
    }
    throw error
  })
}

export const setVisibleListDetail = (visible: boolean) => {
  isVisibleListDetail.value = visible
}

export const setOpenSongListInputInfo = (text: string, source: string) => {
  openSongListInputInfo.text = text
  openSongListInputInfo.source = source
}
