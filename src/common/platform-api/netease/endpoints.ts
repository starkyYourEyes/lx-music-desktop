// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { NeteaseClient, NeteaseRequestOptions, NeteaseResponse } from './request'
import { isNeteaseDuplicateTrackError } from './response'

export const getNeteaseLoginStatus = (
  client: NeteaseClient, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/w/nuser/account/get', {}, cookie, options)

export const logoutNetease = (
  client: NeteaseClient, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/logout', {}, cookie, options)

export const createNeteaseLoginQrKey = (
  client: NeteaseClient, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.eapi('/api/login/qrcode/unikey', { type: 3 }, '', options)

export const checkNeteaseLoginQr = (
  client: NeteaseClient, key: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.eapi('/api/login/qrcode/client/login', { key, type: 3 }, '', options)

export const getNeteaseUserPlaylistPage = (
  client: NeteaseClient, { uid, limit, offset }: { uid: string, limit: number, offset: number },
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/user/playlist', { uid, limit, offset, includeVideo: true }, cookie, options)

export const getNeteaseRecommendSongs = (
  client: NeteaseClient, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/v3/discovery/recommend/songs', { total: true }, cookie, options)

export const getNeteasePersonalFm = (
  client: NeteaseClient, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/v1/radio/get', {}, cookie, options)

export const getNeteasePersonalFmByMode = (
  client: NeteaseClient, { mode, limit }: { mode: string, limit: number },
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/v1/radio/get', { mode, limit }, cookie, options)

export const getNeteasePersonalFmBySubMode = (
  client: NeteaseClient, { mode, subMode, limit }: { mode: string, subMode?: string, limit: number },
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.eapi('/api/v1/radio/get', { mode, subMode, limit }, cookie, options)

export const trashNeteasePersonalFmSong = (
  client: NeteaseClient, { songId, time }: { songId: string | number, time: number },
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi(`/weapi/radio/trash/add?alg=RT&songId=${songId}&time=${time}`, {}, cookie, options)

export const trashNeteasePersonalFmSongInBody = (
  client: NeteaseClient, { songId, time }: { songId: string | number, time: number },
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/radio/trash/add', { songId, alg: 'RT', time }, cookie, options)

export const likeNeteaseSong = (
  client: NeteaseClient, { trackId, like }: { trackId: string, like: boolean },
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/radio/like', { alg: 'itembased', trackId, like, time: '3' }, cookie, options)

interface PlaylistTracks { pid: string, ids: string[] }

const removePlaylistTracks = async(
  client: NeteaseClient, mode: 'weapi' | 'eapi', { pid, ids }: PlaylistTracks,
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => {
  const path = mode == 'weapi' ? '/weapi/playlist/manipulate/tracks' : '/api/playlist/manipulate/tracks'
  const request = (trackIds: string[]) => client[mode](path, {
    op: 'del', pid, trackIds: JSON.stringify(trackIds), imme: 'true',
  }, cookie, options)
  const result = await request(ids)
  if (isNeteaseDuplicateTrackError(result.body)) return request([...ids, ...ids])
  return result
}

export const removeNeteasePlaylistTracks = (
  client: NeteaseClient, tracks: PlaylistTracks, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => removePlaylistTracks(client, 'weapi', tracks, cookie, options)

export const removeNeteasePlaylistTracksEapi = (
  client: NeteaseClient, tracks: PlaylistTracks, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => removePlaylistTracks(client, 'eapi', tracks, cookie, options)

export const getNeteasePlaylistDetailV3 = (
  client: NeteaseClient, { id, n, s }: { id: string, n: number, s: number },
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/v3/playlist/detail', { id, n, s }, cookie, options)

export const getNeteasePlaylistTracksV3 = (
  client: NeteaseClient, id: string, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => getNeteasePlaylistDetailV3(client, { id, n: 1000, s: 8 }, cookie, options)

export const getNeteasePlaylistTrackIdsV3 = (
  client: NeteaseClient, id: string, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => getNeteasePlaylistDetailV3(client, { id, n: 0, s: 8 }, cookie, options)

export const getNeteasePlaylistSummaryV3 = (
  client: NeteaseClient, id: string, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => getNeteasePlaylistDetailV3(client, { id, n: 1, s: 0 }, cookie, options)

export const getNeteasePlaylistDetailV6 = (
  client: NeteaseClient, id: string, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.eapi('/api/v6/playlist/detail', { id, n: 100000, s: 8 }, cookie, options)

export const NETEASE_SONG_DETAIL_LIMIT = 1000

export const getNeteaseSongDetail = async(
  client: NeteaseClient, ids: string[], cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => {
  if (ids.length > NETEASE_SONG_DETAIL_LIMIT) throw new Error('Too many song ids')
  return client.weapi('/weapi/v3/song/detail', {
    c: `[${ids.map(id => `{"id":${id}}`).join(',')}]`,
    ids: `[${ids.join(',')}]`,
  }, cookie, options)
}

export const getNeteaseDailySongCategoryConfig = (
  client: NeteaseClient, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/homepage/daily/song/config/get', { limit: 20 }, cookie, options)

export const formatNeteaseClientTime = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, '0')
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join('-') + ' ' + [
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join(':')
}

export const getNeteaseDailyRcmdBlock = (
  client: NeteaseClient, clientTime: string, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.api('/api/pc/daily/rcmd/block', { clientTime }, cookie, options)

export const getNeteaseDailySongCategorySongs = (
  client: NeteaseClient, seed: { categoryId: string, tagId: string, songId: string } | undefined,
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/homepage/category/daily/song/list', seed ? {
  source: 'homepage',
  categoryId: seed.categoryId,
  tagId: seed.tagId,
  songId: seed.songId,
} : {}, cookie, options)

export const saveNeteaseDailySongCategoryTag = (
  client: NeteaseClient, tag: { categoryId: string, tagId: string },
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/homepage/daily/song/tag/save', {
  tags: JSON.stringify({
    categoryId: Number.isFinite(Number(tag.categoryId)) ? Number(tag.categoryId) : tag.categoryId,
    tagIds: [Number.isFinite(Number(tag.tagId)) ? Number(tag.tagId) : tag.tagId],
  }),
}, cookie, options)

const homepageExtInfo = JSON.stringify({ abInfo: { 'hp-new-homepageV3.1': 't3' } })
const homepageCursor = (blockCodes: string[]) => JSON.stringify({ offset: 0, blockCodeOrderList: blockCodes })

// 单独请求时 newStyle 用字符串，批量请求时用布尔值，且始终带 cursor。
export const getNeteaseHomepageBlockPage = (
  client: NeteaseClient, { blockCodes, refresh }: { blockCodes?: string[], refresh: boolean },
  cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/homepage/block/page', {
  refresh,
  cursor: blockCodes?.length ? homepageCursor(blockCodes) : undefined,
  extInfo: homepageExtInfo,
  newStyle: 'true',
}, cookie, options)

export const NETEASE_HOMEPAGE_BATCH_API = '/api/homepage/block/page'
export const NETEASE_PC_CUSTOMIZE_BATCH_API = '/api/pc/customize/block/page'

export const createNeteaseHomepageBlockPageBatchEntry = (blockCodes: string[], refresh: boolean): string => JSON.stringify({
  refresh,
  cursor: homepageCursor(blockCodes),
  extInfo: homepageExtInfo,
  newStyle: true,
})

export const createNeteasePcCustomizeBlockPageBatchEntry = (refresh: boolean, showType?: string): string => JSON.stringify(showType
  ? { showType, refresh, offset: 0, limit: 20 }
  : { newStyle: true, refresh })

export const getNeteaseBatch = (
  client: NeteaseClient, entries: Record<string, string>, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => {
  const data: Record<string, string> = {}
  for (const key of Object.keys(entries)) {
    if (key.startsWith('/api/')) data[key] = entries[key]
  }
  return client.eapi('/api/batch', data, cookie, options)
}

export const getNeteaseRecommendResource = (
  client: NeteaseClient, timestamp: number, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/v1/discovery/recommend/resource', { timestamp }, cookie, options)

export const getNeteasePersonalizedPlaylists = (
  client: NeteaseClient, limit: number, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/personalized/playlist', { limit, total: true }, cookie, options)

export const getNeteasePersonalizedNewSongs = (
  client: NeteaseClient, limit: number, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/personalized/newsong', { limit, areaId: 0, total: true }, cookie, options)

export const getNeteaseToplistDetail = (
  client: NeteaseClient, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/toplist/detail', {}, cookie, options)

export const getNeteaseSongSaleBoard = (
  client: NeteaseClient, cookie: string, options?: NeteaseRequestOptions,
): Promise<NeteaseResponse> => client.weapi('/weapi/feealbum/songsaleboard/daily/type', { albumType: 1 }, cookie, options)
