// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { NeteasePlayCountFormat } from './format'
import type { NeteasePlaylist } from './types'
import { asObject, asObjectArray, asOptionalObject } from './value'

export const NETEASE_PRIVATE_RADAR_PLAYLIST_ID = '3136952023'
export const NETEASE_FALLBACK_RADAR_PLAYLIST_IDS: readonly string[] = [
  '2829883282', '5320167908', '5362359247', '5327906368', '5300458264',
]
export const NETEASE_SPECIAL_PLAYLIST_IDS: ReadonlySet<string> = new Set([
  NETEASE_PRIVATE_RADAR_PLAYLIST_ID, ...NETEASE_FALLBACK_RADAR_PLAYLIST_IDS,
])

const getHomepagePlaylistImage = (resource: any): string => {
  const uiElement = resource?.uiElement ?? {}
  const firstImage = Array.isArray(uiElement.images) ? uiElement.images[0] : null
  return uiElement.image?.imageUrl ??
    uiElement.image?.imageWithoutTextUrl ??
    firstImage?.imageUrl ??
    firstImage?.imageWithoutTextUrl ??
    resource?.picUrl ??
    resource?.coverImgUrl ??
    resource?.coverUrl ??
    ''
}

export const normalizeNeteasePlaylist = (resource: any, formatPlayCount: NeteasePlayCountFormat): NeteasePlaylist | null => {
  const id = resource?.resourceId ?? resource?.creativeId ?? resource?.id ?? resource?.playlistId
  if (id == null || Number(id) < 0) return null

  const uiElement = resource?.uiElement ?? {}
  const creator = resource?.resourceExtInfo?.creator ??
    resource?.resourceExtInfo?.users?.[0] ??
    resource?.creator ??
    resource?.user ??
    {}
  const trackCount = resource?.resourceExtInfo?.trackCount ?? resource?.trackCount

  return {
    id: String(id),
    name: uiElement?.mainTitle?.title ?? resource?.name ?? '',
    img: getHomepagePlaylistImage(resource),
    author: creator?.nickname ?? resource?.copywriter ?? '',
    play_count: formatPlayCount(resource?.resourceExtInfo?.playCount ?? resource?.playCount),
    desc: uiElement?.subTitle?.title ?? uiElement?.subTitles?.[0]?.title ?? resource?.copywriter ?? resource?.description ?? null,
    source: 'wy',
    total: trackCount == null ? undefined : String(trackCount),
  }
}

export const mergeNeteasePlaylists = (...lists: NeteasePlaylist[][]): NeteasePlaylist[] => {
  const ids = new Set<string>()
  const merged: NeteasePlaylist[] = []
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    for (const playlist of list) {
      if (!playlist?.id || ids.has(playlist.id)) continue
      ids.add(playlist.id)
      merged.push(playlist)
    }
  }
  return merged
}

export const normalizeNeteasePlaylists = (list: unknown, formatPlayCount: NeteasePlayCountFormat): NeteasePlaylist[] => {
  return mergeNeteasePlaylists(asObjectArray(list)
    .map(resource => normalizeNeteasePlaylist(resource, formatPlayCount))
    .filter((playlist): playlist is NeteasePlaylist => playlist != null))
}

export const applyNeteasePlaylistSummary = (playlist: NeteasePlaylist, summary: NeteasePlaylist | null): NeteasePlaylist => {
  if (!summary) return playlist
  return {
    ...playlist,
    name: playlist.name || summary.name,
    img: playlist.img || summary.img,
    author: playlist.author || summary.author,
    play_count: playlist.play_count || summary.play_count,
    desc: playlist.desc ?? summary.desc,
    total: playlist.total ?? summary.total,
  }
}

export const overrideNeteasePlaylistFromSummary = (playlist: NeteasePlaylist, summary: NeteasePlaylist | null): NeteasePlaylist => ({
  ...playlist,
  name: summary?.name || playlist.name,
  img: summary?.img || playlist.img,
})

export const parseNeteasePersonalizedPlaylists = (body: unknown, formatPlayCount: NeteasePlayCountFormat): NeteasePlaylist[] => {
  const data = asObject(body)
  return normalizeNeteasePlaylists(data.result ?? data.playlists, formatPlayCount)
}

export const parseNeteaseRecommendResource = (body: unknown, formatPlayCount: NeteasePlayCountFormat): NeteasePlaylist[] => {
  return normalizeNeteasePlaylists(asObject(body).recommend, formatPlayCount)
}

export const parseNeteasePlaylistSummary = (body: unknown, formatPlayCount: NeteasePlayCountFormat): NeteasePlaylist | null => {
  const playlist = asOptionalObject(asObject(body).playlist)
  return normalizeNeteasePlaylists(playlist ? [playlist] : [], formatPlayCount)[0] ?? null
}

export const excludeNeteasePrivateRadar = (playlists: NeteasePlaylist[]): NeteasePlaylist[] => {
  return playlists.filter(playlist => playlist.id !== NETEASE_PRIVATE_RADAR_PLAYLIST_ID)
}
