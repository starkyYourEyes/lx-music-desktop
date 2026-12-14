// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { MusicInfoWy } from '../types'
import type { NeteasePlayCountFormat } from './format'
import type { NeteaseHomeChart, NeteasePlaylist } from './types'
import { asObject, asObjectArray } from './value'

export const parseNeteaseToplist = (
  body: unknown, formatPlayCount: NeteasePlayCountFormat, limit: number,
): NeteaseHomeChart[] => {
  return asObjectArray(asObject(body).list).slice(0, limit).map(item => ({
    id: String(item.id),
    name: item.name ?? '',
    img: item.coverImgUrl ?? '',
    desc: item.description ?? item.updateFrequency ?? null,
    play_count: formatPlayCount(Number(item.playCount ?? 0)),
    updateFrequency: item.updateFrequency ?? '',
    source: 'wy',
    songs: asObjectArray(item.tracks).map(track => ({
      name: track.first ?? '',
      singer: track.second ?? '',
    })),
  }))
}

export const NETEASE_HOME_CHART_CONFIGS: ReadonlyArray<{ id: string, name: string }> = [
  { id: '19723756', name: '飙升榜' },
  { id: '3778678', name: '热歌榜' },
  { id: '7785066739', name: '黑胶VIP热歌榜' },
  { id: '5453912201', name: '黑胶VIP爱听榜' },
]

export const buildNeteasePlaylistChart = (input: {
  config: { id: string, name: string }
  toplistRow?: any
  playlist?: NeteasePlaylist | null
  playlistUpdateFrequency?: unknown
  songs?: readonly MusicInfoWy[]
}, formatPlayCount: NeteasePlayCountFormat): NeteaseHomeChart | null => {
  const { config, toplistRow, playlist, playlistUpdateFrequency, songs } = input
  if (!playlist && !toplistRow) return null

  return {
    id: config.id,
    name: playlist?.name ?? toplistRow?.name ?? config.name,
    img: playlist?.img ?? toplistRow?.coverImgUrl ?? '',
    desc: playlist?.desc ?? toplistRow?.description ?? null,
    play_count: playlist?.play_count ?? formatPlayCount(toplistRow?.playCount),
    updateFrequency: toplistRow?.updateFrequency ?? playlistUpdateFrequency ?? '',
    source: 'wy',
    songs: songs?.length
      ? songs.slice(0, 3).map(song => ({ name: song.name, singer: song.singer }))
      : (toplistRow?.tracks ?? []).slice(0, 3).map((song: any) => ({
          name: song.first ?? song.name ?? '',
          singer: song.second ?? song.singer ?? '',
        })),
  }
}

export const parseNeteaseSalesChart = (body: unknown): NeteaseHomeChart | null => {
  const products = asObject(body).products ?? []
  if (!products.length) return null

  return {
    id: 'song_sales_daily',
    name: '歌曲畅销指数榜',
    img: products[0]?.coverUrl ?? '',
    desc: '数字单曲销量趋势',
    play_count: products[0]?.saleNum ? String(products[0].saleNum) : '',
    updateFrequency: '每日更新',
    source: 'wy',
    isSales: true,
    songs: products.slice(0, 3).map((product: any) => ({
      name: product.albumName ?? '',
      singer: product.artistName ?? '',
    })),
  }
}
