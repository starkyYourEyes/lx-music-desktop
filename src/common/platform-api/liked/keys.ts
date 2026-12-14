// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { LikedSong, Provider } from './types'

// 这一轮只同步网易云和 QQ；酷狗暂缓，其他来源不属于任何平台
const providerBySource: Map<string, Provider> = new Map([['wy', 'netease'], ['tx', 'qq_music']])

export const likedProvider = (song: LikedSong): Provider | null => providerBySource.get(song.source) ?? null

const neteaseKeys = (song: LikedSong) => {
  const id = String(song.meta.songId || song.id).replace(/^wy_/, '')
  return /^\d+$/.test(id) ? [`id:${id}`] : []
}

// 旧数据的 meta.songId 可能是纯数字的歌曲 ID（qq.ts 加入时也按数字 ID 用），这时同时给出 id 键，才能和平台行对上
const legacyQQId = (mid: string) => {
  if (!/^\d+$/.test(mid)) return null
  const id = Number(mid)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

const qqKeys = (song: LikedSong) => {
  const keys: string[] = []
  const mid = String(song.meta.songId ?? '')
  if (mid) keys.push(`mid:${mid}`)
  const id = song.meta.id
  if (id != null && Number.isInteger(id) && id > 0) keys.push(`id:${id}`)
  const legacy = legacyQQId(mid)
  if (legacy && !keys.includes(`id:${legacy}`)) keys.push(`id:${legacy}`)
  return keys
}

export const likedKeys = (song: LikedSong): string[] => {
  switch (likedProvider(song)) {
    case 'netease': return neteaseKeys(song)
    case 'qq_music': return qqKeys(song)
    default: return []
  }
}

export const sameLikedSong = (a: LikedSong, b: LikedSong): boolean => {
  const provider = likedProvider(a)
  if (!provider || provider != likedProvider(b)) return false
  const keys = new Set(likedKeys(a))
  return likedKeys(b).some(key => keys.has(key))
}
