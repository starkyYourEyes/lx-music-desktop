// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { MusicInfoWy } from '../types'
import type { NeteaseFormat, NeteasePlayCountFormat } from './format'
import { mergeNeteasePlaylists, normalizeNeteasePlaylist } from './playlist'
import { assertNeteaseOk } from './response'
import { normalizeNeteaseSong } from './song'
import type { NeteasePlaylist } from './types'
import { asObject, asObjectArray, asOptionalObject } from './value'

export const NETEASE_HOME_BLOCK_CODES = {
  radarPlaylists: 'PC_CUSTOMIZE_PLAYLIST_SLIDE_PAPE',
  styleSongs: 'HOMEPAGE_BLOCK_STYLE_RCMD',
  similarSongs: 'HOMEPAGE_BLOCK_RED_SIMILAR_SONG',
  legacyRadarPlaylists: 'HOMEPAGE_BLOCK_MGC_PLAYLIST',
  legacyRecommendPlaylists: 'HOMEPAGE_BLOCK_PLAYLIST_RCMD',
}

export const parseNeteaseHomeBlocks = (body: unknown): any[] => asObjectArray(asObject(body).data?.blocks)

export const parseNeteaseBatchBlocks = (body: unknown, apiPath: string, fallback: string): any[] => {
  const result = asObject(body)
  const response = asObject(result[apiPath] ?? result)
  assertNeteaseOk(response, fallback)
  return parseNeteaseHomeBlocks(response)
}

export const findNeteaseHomeBlock = (
  blocks: readonly any[], code: string, options?: { matchShowType?: boolean },
): any | undefined => {
  return blocks.find(block => block?.blockCode == code || (options?.matchShowType && block?.showType == code))
}

export const getNeteaseHomeBlockTitle = (block: any, options?: { fallbacks?: 'subTitle' | 'all' }): string => {
  const title = block?.uiElement?.subTitle?.title
  if (options?.fallbacks != 'all') return title ?? ''
  return title ?? block?.uiElement?.mainTitle?.title ?? block?.subTitle?.title ?? block?.title ?? ''
}

export const getNeteaseHomeBlockResources = (block: any, options?: { inheritCreative?: boolean }): any[] => {
  if (!options?.inheritCreative) {
    return asObjectArray(block?.creatives).flatMap(creative => {
      const resources = asObjectArray(creative.resources)
      return resources.length ? resources : [creative]
    })
  }

  // 继承创意字段时区分缺少 resources 和空数组，并优先用资源自身的 ID。
  if (!Array.isArray(block?.creatives)) return []
  const resources: any[] = []
  for (const creative of block.creatives) {
    if (Array.isArray(creative?.resources)) {
      for (const resource of creative.resources) {
        resources.push({
          ...resource,
          creativeId: resource?.resourceId ?? creative.creativeId,
          uiElement: resource?.uiElement ?? creative.uiElement,
        })
      }
    } else if (creative) resources.push(creative)
  }
  return resources
}

export const parseNeteaseHomePlaylistBlock = (
  block: any, formatPlayCount: NeteasePlayCountFormat, options: { requireImage: boolean, inheritCreative?: boolean },
): NeteasePlaylist[] => {
  const playlists = getNeteaseHomeBlockResources(block, options)
    .map(resource => normalizeNeteasePlaylist(resource, formatPlayCount))
    .filter((playlist): playlist is NeteasePlaylist => !!playlist?.name && (!options.requireImage || !!playlist.img))
  return mergeNeteasePlaylists(playlists)
}

const isHomepageSongData = (value: any) => !!(
  value.id != null && value.name && !value.resourceId && !value.resourceType &&
  (Array.isArray(value.ar) || Array.isArray(value.artists)) && (value.al || value.album)
)

const getHomeSongRecommendTag = (value: any): string | null => {
  const subTitle = value.uiElement?.subTitle ?? value.subTitle ?? value.resourceExtInfo?.uiElement?.subTitle
  return subTitle?.title && subTitle.titleType == 'songRcmdTag' ? subTitle.title : null
}

export const collectNeteaseHomeSongs = (
  block: any, format: NeteaseFormat, options?: { inheritCreative?: boolean, limit?: number },
): MusicInfoWy[] => {
  const songs: MusicInfoWy[] = []
  const ids = new Set<string>()
  const addSong = (song: any, privilege: unknown, recommendTag: string | null) => {
    if (!song.id || !song.name || ids.has(String(song.id))) return
    ids.add(String(song.id))
    songs.push(normalizeNeteaseSong(song, privilege, format, { recommendTag }))
  }

  const collect = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) collect(item)
      return
    }
    const data = asOptionalObject(value)
    if (!data) return
    const ext = data.resourceExtInfo
    const recommendTag = getHomeSongRecommendTag(data)
    const embeddedSongs = asObjectArray(data.songDatas ?? data.songs ?? ext?.songDatas ?? ext?.songs)
    if (embeddedSongs.length) {
      const privileges = asObjectArray(data.privileges ?? data.songPrivileges ?? ext?.songPrivileges ?? ext?.privileges)
      const before = songs.length
      embeddedSongs.forEach((song, index) => addSong(song, privileges[index], recommendTag))
      // 数组里全是无效或重复歌曲时，仍需尝试同一资源里的单曲。
      if (songs.length > before) return
    }

    const embeddedSong = asOptionalObject(data.songData ?? data.song ?? ext?.songData ?? ext?.song)
    if (embeddedSong) {
      addSong(embeddedSong, asOptionalObject(data.privilege ?? ext?.songPrivilege ?? ext?.privilege), recommendTag)
      return
    }
    if (isHomepageSongData(data)) {
      addSong(data, asOptionalObject(data.privilege), recommendTag)
      return
    }
    for (const child of Object.values(data)) collect(child)
  }

  const limit = options?.limit
  for (const resource of getNeteaseHomeBlockResources(block, options)) {
    collect(resource)
    if (limit !== undefined && songs.length >= limit) break
  }
  return limit === undefined ? songs : songs.slice(0, limit)
}
