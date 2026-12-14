// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { PlatformPlaylistSummary } from '../types'
import { asObject } from './value'

type NeteaseUserPlaylist = PlatformPlaylistSummary & { provider: 'netease' }
type UserPlaylistOptions = { aliases?: boolean }

export const normalizeNeteaseUserPlaylist = (
  row: any, accountUid: string, options?: UserPlaylistOptions,
): NeteaseUserPlaylist | null => {
  const aliases = options?.aliases
  const id = String(row?.id ?? (aliases ? row?.playlistId : undefined) ?? '')
  if (!id) return null

  const creatorId = aliases ? row.creator?.userId ?? row.user?.userId : row.creator?.userId
  const kind = String(creatorId) == accountUid ? 'created' : 'collected'
  const summary: NeteaseUserPlaylist = {
    provider: 'netease',
    accountKey: accountUid,
    kind,
    id,
    sourceListId: id,
    name: String(row.name ?? ''),
    coverUrl: String(row.coverImgUrl ?? (aliases ? row.picUrl ?? row.coverUrl : undefined) ?? ''),
  }
  if (kind == 'created' && Number(row.specialType) == 5) summary.liked = true
  return summary
}

export const parseNeteaseUserPlaylistPage = (body: unknown, accountUid: string, options?: UserPlaylistOptions) => {
  const { playlist, more } = asObject(body)
  return {
    rows: Array.isArray(playlist) ? playlist.map(row => normalizeNeteaseUserPlaylist(row, accountUid, options)) : null,
    more,
  }
}
