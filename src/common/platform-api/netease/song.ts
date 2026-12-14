// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { MusicInfoWy, MusicQualityType, MusicQualityTypeMap, Quality } from '../types'
import type { NeteaseFormat } from './format'
import { asObject, asObjectArray, asOptionalObject } from './value'

export const createNeteaseQualityInfo = (song: any, privilege: any, format: NeteaseFormat) => {
  const qualitys: MusicQualityType[] = []
  const _qualitys: MusicQualityTypeMap = {}
  const add = (type: Quality, size?: number) => {
    const formattedSize = size ? format.size(size) : null
    qualitys.push({ type, size: formattedSize })
    _qualitys[type] = { size: formattedSize }
  }

  if (privilege?.maxBrLevel == 'hires' || song.hr) add('flac24bit', song.hr?.size)
  const maxbr = privilege?.maxbr ?? 320000
  if (maxbr === 999000) add('flac', song.sq?.size)
  if (maxbr === 999000 || maxbr === 320000) add('320k', song.h?.size)
  add('128k', song.l?.size)
  return { qualitys: qualitys.reverse(), _qualitys }
}

const getSinger = (singers?: Array<{ name: string }>) => singers?.map(s => s.name).filter(Boolean).join('、') ?? ''

export const normalizeNeteaseSong = (
  song: any, privilege: any, format: NeteaseFormat, extraMeta: Record<string, unknown> = {},
): MusicInfoWy => {
  const { qualitys, _qualitys } = createNeteaseQualityInfo(song, privilege, format)
  return {
    id: `wy_${song.id}`,
    name: song.name ?? '',
    singer: getSinger(song.ar ?? song.artists),
    source: 'wy',
    interval: typeof song.dt == 'number' ? format.interval(song.dt / 1000) : null,
    meta: {
      songId: song.id,
      albumName: song.al?.name ?? song.album?.name ?? '',
      albumId: song.al?.id ?? song.album?.id,
      picUrl: song.al?.picUrl ?? song.album?.picUrl ?? song.album?.blurPicUrl ?? song.picUrl ?? '',
      qualitys,
      _qualitys,
      ...extraMeta,
    },
  }
}

export const normalizeNeteaseSongs = (
  songs: unknown, privileges: unknown, format: NeteaseFormat,
  extraMeta?: (song: any, index: number) => Record<string, unknown> | undefined,
): MusicInfoWy[] => {
  const rows = asObjectArray(songs)
  const list = asObjectArray(privileges)
  return rows.map((song, index) => normalizeNeteaseSong(song, list[index], format, extraMeta?.(song, index)))
}

export const parseNeteaseSongDetail = (body: unknown): { songs: any[], privileges: any[] } => {
  const data = asObject(body)
  return { songs: asObjectArray(data.songs), privileges: asObjectArray(data.privileges) }
}

export const parseNeteaseNewSongs = (body: unknown, format: NeteaseFormat, limit?: number): MusicInfoWy[] => {
  const songs = asObjectArray(asObject(body).result).map(item => asOptionalObject(item.song) ?? item)
  // 新歌行里内嵌的 privilege 不使用。
  return normalizeNeteaseSongs(songs.slice(0, limit), [], format)
}
