import { createHash } from 'node:crypto'
import { kugouGlobalCollectionId } from '@common/kugouMusic'
import type { KugouApi } from '@common/platform-api/kugou/api'
import { normalizeKugouSong } from '@common/platform-api/kugou/recommend'

const text = (value: unknown) => typeof value == 'string' ? value : undefined
const normalizeInfo = (info?: Record<string, unknown>): LX.KuGouMusic.PlaylistDetailInfo['info'] => ({
  name: text(info?.name),
  img: text(info?.pic)?.replace('{size}', '240'),
  desc: text(info?.intro),
  author: text(info?.list_create_username),
  play_count: undefined,
})

export const createKugouPlaylistDetailService = ({ api, getCookie }: {
  api: Pick<KugouApi, 'playlistTracks'>
  getCookie: () => string
}) => {
  const headers = new Map<string, LX.KuGouMusic.PlaylistDetailInfo['info']>()
  const resolveInfo = (id: string, page: number, cookie: string, raw?: Record<string, unknown>) => {
    const key = `${id}:${createHash('sha256').update(cookie).digest('hex')}`
    if (page == 1) headers.delete(key)
    if (!raw) return headers.get(key)
    const info = normalizeInfo(raw)
    if (Object.values(info).every(value => value == null)) return headers.get(key)

    headers.delete(key)
    if (headers.size >= 100) headers.delete(headers.keys().next().value!)
    headers.set(key, info)
    return info
  }

  const loadPage = async(id: string, page: number, cookie: string) => {
    const response = await api.playlistTracks({ id, page, cookie }).catch(() => null)
    if (!response || Number(response.body?.status) != 1) throw new Error('酷狗歌单详情读取失败')
    return response.body.data
  }

  const getPlaylistDetail = async(id: string, page: number): Promise<LX.KuGouMusic.PlaylistDetailInfo> => {
    const collectionId = kugouGlobalCollectionId(id)
    if (collectionId == null) throw new Error('酷狗歌单详情读取失败')

    const cookie = getCookie()
    const data = await loadPage(collectionId, page, cookie)
    const rows = data?.songs ?? data?.info ?? data?.list
    if (!Array.isArray(rows)) throw new Error('酷狗歌单详情读取失败')

    const total = Number(data.count ?? data.total ?? rows.length)
    let info = resolveInfo(collectionId, page, cookie, data.list_info)
    if (page == 1 && !rows.length && (!info || total != 0)) throw new Error('酷狗歌单详情读取失败')
    if (!info && page > 1) {
      try {
        const first = await loadPage(collectionId, 1, cookie)
        info = resolveInfo(collectionId, 1, cookie, first?.list_info)
      } catch {
        // A missing header must not prevent loading the requested tracks.
      }
    }
    return {
      list: rows.map(normalizeKugouSong),
      page,
      limit: 100,
      total,
      source: 'kg',
      info: info ?? normalizeInfo(),
    }
  }
  return { getPlaylistDetail }
}
