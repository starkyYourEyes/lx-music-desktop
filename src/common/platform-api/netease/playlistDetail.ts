// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { PlatformRequestError } from '../errors'
import type { MusicInfoWy } from '../types'
import type { NeteaseFormat } from './format'
import { normalizeNeteaseSong } from './song'
import { asObject, asObjectArray, asOptionalObject } from './value'

export const parseNeteasePlaylistTrackIds = (body: unknown, options?: { strict?: boolean }): string[] => {
  const playlist = asObject(body).playlist
  if (options?.strict) {
    if (!playlist) throw new PlatformRequestError('response', 'Playlist not found')
    if (!Array.isArray(playlist.trackIds)) throw new PlatformRequestError('response', 'Invalid playlist track ids')
  }
  return asObjectArray(asObject(playlist).trackIds)
    .map(track => String(track.id))
    .filter(id => /^\d+$/.test(id))
}

export const parseNeteasePlaylistDetail = (body: unknown) => {
  const result = asObject(body)
  const playlist = asOptionalObject(result.playlist)
  const prototype = playlist && Object.getPrototypeOf(playlist)
  const ids: unknown = playlist?.trackIds
  return {
    exists: playlist != null && (prototype == null || prototype === Object.prototype),
    name: playlist?.name,
    coverImgUrl: playlist?.coverImgUrl,
    description: playlist?.description,
    creatorNickname: playlist?.creator?.nickname,
    trackCount: playlist?.trackCount,
    updateFrequency: playlist?.updateFrequency,
    tracks: playlist?.tracks,
    privileges: result.privileges,
    trackIds: parseNeteasePlaylistTrackIds(body),
    assemblyTrackIds: Array.isArray(ids) ? ids.map(track => String(track?.id)).filter(Boolean) : [],
  }
}

const indexById = (rows: unknown, map = new Map<string, Record<string, any>>()) => {
  for (const row of asObjectArray(rows)) {
    if (row.id != null) map.set(String(row.id), row)
  }
  return map
}

// 歌曲拼装保留所有非空字符串 ID，不限于上面提取的纯数字 ID。
const getAssemblyIds = (trackIds: readonly string[]) => trackIds.map(String).filter(Boolean)

export const getNeteaseMissingTrackIds = (trackIds: readonly string[], tracks: unknown): string[] => {
  const trackMap = indexById(tracks)
  return getAssemblyIds(trackIds).filter(id => !trackMap.has(id))
}

export const assembleNeteasePlaylistTracks = (input: {
  trackIds: readonly string[], tracks: unknown, privileges: unknown, detailSongs?: unknown, detailPrivileges?: unknown,
}, format: NeteaseFormat): MusicInfoWy[] => {
  const trackIds = getAssemblyIds(input.trackIds)
  const trackMap = indexById(input.tracks)
  const privilegeMap = indexById(input.privileges)
  if (trackIds.some(id => !trackMap.has(id))) {
    indexById(input.detailSongs, trackMap)
    indexById(input.detailPrivileges, privilegeMap)
  }

  const list: MusicInfoWy[] = []
  for (const id of trackIds.length ? trackIds : trackMap.keys()) {
    const track = trackMap.get(id)
    if (track) list.push(normalizeNeteaseSong(track, privilegeMap.get(id), format))
  }
  return list
}
