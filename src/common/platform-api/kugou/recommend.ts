// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { MusicQualityType, Quality } from '../types'
import { formatPlayTime, sizeFormate } from '../utils'
import type { KugouApi } from './api'

export class KugouAuthError extends Error {
  constructor(message = 'KUGOU_AUTH_REQUIRED') {
    super(message)
    this.name = 'KugouAuthError'
  }
}

export const isKugouAuthError = (error: unknown): boolean => (error as Error | null)?.name === 'KugouAuthError'

const asRecord = (value: unknown): Record<string, any> => value != null && typeof value == 'object' ? value as Record<string, any> : {}
const responseBody = (response: any): Record<string, any> => asRecord(response?.body)
const responseData = (response: any): any => {
  const body = responseBody(response)
  return body.data ?? response?.data ?? body
}
const responseMessage = (response: any): string => {
  const body = responseBody(response)
  return String(body.msg ?? body.message ?? response?.message ?? '')
}
const authCodes = new Set([401, 403, 1001, 2001])
const isAuthMessage = (message: string): boolean => {
  return /\b(?:login|authentication)\s+(?:required|expired|invalid)\b|\b(?:not|please)\s+log(?:ged)?\s+in\b|\btoken\s+(?:expired|invalid)\b|未登录|登录(?:失效|过期|异常)|认证(?:失败|失效|过期)/i.test(message)
}
const isAuthResponse = (response: any): boolean => {
  const body = responseBody(response)
  const codes = [response?.status, body.error_code, body.errcode, body.code, response?.code]
  return codes.some(code => authCodes.has(Number(code))) || isAuthMessage(responseMessage(response))
}
const assertResponse = (response: any, authErrorMessage?: string) => {
  if (isAuthResponse(response)) throw new KugouAuthError(authErrorMessage)
  const body = responseBody(response)
  const codes = [body.error_code, body.errcode, body.code, response?.code]
  for (const value of codes) {
    if (value == null || value === '') continue
    const code = Number(value)
    if (Number.isFinite(code) && code != 0 && code != 200) throw new Error('KuGou recommendation request failed')
  }
  if (body.status != null) {
    const status = Number(body.status)
    if (Number.isFinite(status) && status != 1 && status != 200) throw new Error('KuGou recommendation request failed')
  }
  if (response?.status != null && Number(response.status) >= 400) throw new Error('KuGou recommendation request failed')
}
const normalizeFailure = (error: unknown, authErrorMessage?: string): Error => {
  if (isKugouAuthError(error) || isAuthResponse((error as any)?.response ?? error)) return new KugouAuthError(authErrorMessage)
  return new Error('KuGou recommendation request failed')
}
const arrayAt = (value: any, keys: string[]): any[] => {
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key]
  return Array.isArray(value) ? value : []
}
const first = (...values: any[]): any => values.find(value => value != null && value !== '')
const text = (value: any): string => String(value ?? '').trim()
const artwork = (value: any): string => text(value).replace(/\{size\}/g, '240')
const hasSize = (value: any): boolean => {
  if (typeof value == 'number') return value > 0
  const normalized = text(value)
  return normalized != '' && normalized != '0'
}
const formatSize = (value: any): string | null => {
  if (typeof value == 'number') return sizeFormate(value)
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? sizeFormate(number) : (text(value) || null)
}

type QualityInfo = { size: string | null, hash: string }
type KugouSong = ReturnType<typeof normalizeKugouSong>

export const normalizeKugouSong = (song: any) => {
  const audio = asRecord(song?.audio_info)
  const album = asRecord(song?.album_info)
  const variants = Array.isArray(song?.relate_goods) ? song.relate_goods as Array<Record<string, any>> : []
  const mp3 = variants.find(item => Number(item.bitrate) == 320)
  const flac = variants.find(item => Number(item.level) == 5)
  const hash128 = text(first(audio.hash_128, song?.hash_128, song?.hash, song?.Hash, song?.filehash, song?.audio_hash))
  const hash320 = text(first(audio.hash_320, song?.hash_320, song?.hash320, song?.['320hash'], mp3?.hash))
  const hashFlac = text(first(audio.hash_flac, song?.hash_flac, song?.flac_hash, flac?.hash))
  const hashHigh = text(first(audio.hash_high, song?.hash_high, song?.high_hash))
  const hash = text(first(hash128, hash320, hashFlac, hashHigh))
  const unavailableId = Number(song?.shield) == 1 && song?.fileid != null ? `unavailable_${text(song.fileid)}` : ''
  const id = text(first(song?.audio_id, song?.songid, song?.song_id, song?.mixsongid, hash, unavailableId))
  if (!id) throw new Error('酷狗歌曲资料不完整，请重试')

  let name = text(first(song?.songname, song?.song_name, song?.name, song?.filename))
  if (!name && unavailableId) name = '歌曲已被平台屏蔽'
  let singer = text(first(song?.author_name, song?.singername, song?.singer, song?.artist, song?.authors))
  if (!singer) {
    const filename = /^(.*?)\s+-\s+(.+)$/.exec(name)
    if (filename) {
      singer = filename[1].trim()
      name = filename[2].trim()
    }
  }

  let duration = 0
  if (audio.duration_128 != null) duration = Number(audio.duration_128) / 1000
  else if (song?.time != null) duration = Number(song.time) / 1000
  else if (song?.time_length != null) duration = Number(song.time_length)
  else if (song?.timelength != null) duration = Number(song.timelength) / 1000
  else if (song?.timelen != null) duration = Number(song.timelen) / 1000
  else {
    duration = Number(first(song?.duration, song?.interval))
    if (duration > 1000) duration /= 1000
  }
  if (!Number.isFinite(duration) || duration < 0) duration = 0

  const qualitys: Array<MusicQualityType & { hash: string }> = []
  const _qualitys: Partial<Record<Quality, QualityInfo>> = {}
  const addQuality = (type: Quality, size: any, qualityHash: string) => {
    if (!hasSize(size)) return
    const normalized = { type, size: formatSize(size), hash: qualityHash || hash }
    qualitys.push(normalized)
    _qualitys[type] = { size: normalized.size, hash: normalized.hash }
  }

  const size128 = first(audio.filesize_128, song?.filesize_128, song?.filesize, song?.size)
  const size320 = first(audio.filesize_320, song?.filesize_320, song?.['320size'], mp3?.size)
  const sizeFlac = first(audio.filesize_flac, song?.filesize_flac, song?.flac_filesize, flac?.size)
  const sizeHigh = first(audio.filesize_high, song?.filesize_high, song?.high_filesize)
  addQuality('128k', size128, hash128)
  addQuality('320k', size320, hash320)
  addQuality('flac', sizeFlac, hashFlac)
  addQuality('flac24bit', sizeHigh, hashHigh)
  if (!qualitys.length) {
    const normalized = { type: '128k' as const, size: null, hash }
    qualitys.push(normalized)
    _qualitys['128k'] = { size: null, hash }
  }

  return {
    id: `kg_${id}`,
    name,
    singer,
    source: 'kg' as const,
    interval: duration > 0 ? formatPlayTime(duration) : null,
    meta: {
      songId: id,
      albumName: text(first(album.album_name, song?.albuminfo?.name, song?.album_name, song?.albumname, song?.album, '')),
      albumId: text(first(album.album_id, song?.album_id, song?.albuminfo?.id)),
      picUrl: artwork(first(album.sizable_cover, song?.cover, song?.sizable_cover, song?.album_sizable_cover, song?.album_img, song?.imgurl, song?.pic, '')),
      hash,
      qualitys,
      _qualitys,
    },
  }
}

const normalizeSongs = (items: any[]): KugouSong[] => {
  const seen = new Set<string>()
  const songs: KugouSong[] = []
  for (const item of items) {
    const song = normalizeKugouSong(item)
    const key = song.meta.hash || song.id
    if (seen.has(key)) continue
    seen.add(key)
    songs.push(song)
  }
  return songs
}

const normalizePlaylist = (item: any) => ({
  id: item?.global_collection_id
    ? `https://www.kugou.com/songlist/?global_collection_id=${encodeURIComponent(String(item.global_collection_id))}`
    : `id_${text(first(item?.specialid, item?.listid, item?.id))}`,
  source: 'kg' as const,
  name: text(first(item?.name, item?.specialname, item?.title)),
  img: artwork(first(item?.imgurl, item?.cover, item?.pic, '')),
  description: text(first(item?.intro, item?.description, item?.desc, '')),
  author: text(first(item?.username, item?.nickname, item?.author, '')),
  playCount: text(first(item?.play_count, item?.playcount, item?.count, '')),
})
const normalizeRank = (item: any, songs: KugouSong[] = []) => ({
  id: text(first(item?.rankid, item?.rank_id, item?.id)),
  source: 'kg' as const,
  name: text(first(item?.rankname, item?.name, item?.title)),
  img: artwork(first(item?.imgurl, item?.img, item?.cover, '')),
  description: text(first(item?.intro, item?.description, item?.desc, '')),
  songs,
})

const playlistItems = (response: any): any[] => arrayAt(responseData(response), ['special_list', 'list', 'specials', 'playlist', 'playlists'])
const rankItems = (response: any): any[] => arrayAt(responseData(response), ['info', 'list', 'ranks', 'ranklist'])
const songItems = (response: any): any[] => arrayAt(responseData(response), ['songlist', 'song_list', 'songs', 'data', 'list'])

export const createKugouRecommendationService = ({
  api,
  getCookie,
  onAuthFailure,
  authErrorMessage,
}: {
  api: KugouApi
  getCookie: () => string
  onAuthFailure?: () => Promise<void>
  authErrorMessage?: string
}) => {
  const invalidateAuthentication = async(error: KugouAuthError): Promise<never> => {
    if (onAuthFailure) await onAuthFailure().catch(() => {})
    throw error
  }
  const privateCall = async<T>(fn: (params: Record<string, any>) => Promise<any>, params: Record<string, any> = {}): Promise<T> => {
    const cookie = getCookie()
    if (!cookie) return invalidateAuthentication(new KugouAuthError(authErrorMessage))
    try {
      const response = await fn({ ...params, cookie })
      assertResponse(response, authErrorMessage)
      return response as T
    } catch (error) {
      const failure = normalizeFailure(error, authErrorMessage)
      if (failure instanceof KugouAuthError) return invalidateAuthentication(failure)
      throw failure
    }
  }
  const publicCall = async<T>(fn: (params: Record<string, any>) => Promise<any>, params: Record<string, any> = {}): Promise<T> => {
    try {
      const response = await fn(params)
      assertResponse(response, authErrorMessage)
      return response as T
    } catch (error) {
      throw normalizeFailure(error, authErrorMessage)
    }
  }
  const getPublicRecommendation = async() => {
    const [playlistsResult, ranksResult] = await Promise.allSettled([publicCall(api.topPlaylist), publicCall(api.rankList)])
    if (playlistsResult.status == 'rejected' && ranksResult.status == 'rejected') throw playlistsResult.reason
    return {
      playlists: playlistsResult.status == 'fulfilled' ? playlistItems(playlistsResult.value).map(normalizePlaylist) : [],
      ranks: ranksResult.status == 'fulfilled' ? rankItems(ranksResult.value).map(item => normalizeRank(item)) : [],
    }
  }
  const getPublicPlaylists = async() => playlistItems(await publicCall(api.topPlaylist)).map(normalizePlaylist)
  const getRanks = async() => rankItems(await publicCall(api.rankList)).map(item => normalizeRank(item))
  const getDailyRecommendSongs = async() => normalizeSongs(songItems(await privateCall(api.recommendSongs)))
  const getStyleRecommendation = async() => normalizeSongs(songItems(await privateCall(api.everydayStyleRecommend)))
  const getPrivateFmSongs = async() => {
    const recommend = await privateCall(api.fmRecommend)
    const ids = songItems(recommend).map(item => text(first(item?.fmid, item?.fm_id, item?.id))).filter(Boolean)
    if (!ids.length) return []
    const response = await privateCall(api.fmSongs, { fmid: ids.join(',') })
    const groups = songItems(response)
    const items = groups.flatMap(group => Array.isArray(group?.songs) ? group.songs : [group])
    return normalizeSongs(items)
  }
  const getRankRecommendation = async() => {
    const response = await publicCall(api.rankList)
    const item = rankItems(response)[0]
    if (!item) return { rank: null, songs: [] }
    const songsResponse = await publicCall(api.rankAudio, { rankid: first(item.rankid, item.rank_id, item.id) })
    const songs = normalizeSongs(songItems(songsResponse))
    return { rank: normalizeRank(item, songs), songs }
  }
  return { getPublicRecommendation, getPublicPlaylists, getRanks, getDailyRecommendSongs, getStyleRecommendation, getPrivateFmSongs, getRankRecommendation }
}
