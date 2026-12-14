// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { PlatformPlaylistSummary } from '../types'
import { errorMessage } from './errorMessage'
import { likedKeys, likedProvider } from './keys'
import type { LikedEntry, LikedFailure, LikedResult, LikedService, LikedSong } from './types'

const PAGE_LIMIT = 200
const INCOMPLETE_ERROR = '网易云"我喜欢"未能完整加载，请稍后重试'

export interface NeteaseLikedDeps<S extends LikedSong = LikedSong> {
  getUserPlaylists: () => Promise<PlatformPlaylistSummary[]>
  getPlaylistDetail: (id: string, page: number, limit: number) => Promise<{ list: S[], total: number }> // 显示用，带歌曲详情
  getPlaylistTrackIds: (id: string) => Promise<string[]> // 加入和移除只需要数字 ID：一次请求拿全
  like: (song: S) => Promise<void> // 加入
  removeFromPlaylist: (pid: string, songIds: string[]) => Promise<void> // 移除，一次批量
  concurrency?: number // 加入的并发数，默认 3
}

// keys.ts 的网易云键是 `id:<数字>`，没有键说明拿不到数字 ID；别的平台的 id 键不算
const songIdOf = (song: LikedSong) => likedProvider(song) == 'netease' ? likedKeys(song).find(key => key.startsWith('id:'))?.slice(3) ?? null : null

export const createNeteaseLiked = <S extends LikedSong>({ getUserPlaylists, getPlaylistDetail, getPlaylistTrackIds, like, removeFromPlaylist, concurrency = 3 }: NeteaseLikedDeps<S>): LikedService<S> => {
  const locate = async() => {
    const playlist = (await getUserPlaylists()).find(item => item.liked)
    if (!playlist) throw new Error('找不到网易云"我喜欢的音乐"歌单')
    return playlist
  }

  const listOf = async(pid: string) => {
    const entries: LikedEntry<S>[] = []
    let collected = 0
    for (let page = 1; ; page++) {
      let { list, total } = await getPlaylistDetail(pid, page, PAGE_LIMIT)
      // 风控下偶尔整页返回空：还该有歌时重试一次，仍为空就报错，不能把不完整的列表当成全部
      if (!list.length && collected < total) {
        ({ list, total } = await getPlaylistDetail(pid, page, PAGE_LIMIT))
        if (!list.length) throw new Error(INCOMPLETE_ERROR)
      }
      collected += list.length
      for (const song of list) {
        const handle = songIdOf(song)
        if (handle) entries.push({ song, handle })
      }
      // 空页或 total 无效时停止，避免死循环
      if (!list.length || !(page * PAGE_LIMIT < total)) return entries
    }
  }

  const list = async() => listOf((await locate()).id)

  const add = async(songs: S[]): Promise<LikedResult<S>> => {
    const result: LikedResult<S> = { done: [], skipped: [], failed: [] }
    if (!songs.length) return result
    const onPlatform = new Set(await getPlaylistTrackIds((await locate()).id))
    const pending: S[] = []
    for (const song of songs) {
      const id = songIdOf(song)
      if (id && onPlatform.has(id)) result.skipped.push(song)
      else if (id) pending.push(song)
      else result.failed.push({ song, error: '缺少网易云歌曲 ID' })
    }
    let next = 0
    const worker = async() => {
      while (next < pending.length) {
        const song = pending[next++]
        try {
          await like(song)
          result.done.push(song)
        } catch (error) {
          result.failed.push({ song, error: errorMessage(error) })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(Math.max(1, Math.floor(concurrency) || 1), pending.length) }, worker))
    return result
  }

  const remove = async(songs: S[]): Promise<LikedResult<S>> => {
    const result: LikedResult<S> = { done: [], skipped: [], failed: [] }
    if (!songs.length) return result
    const pid = (await locate()).id
    const onPlatform = new Set(await getPlaylistTrackIds(pid))
    const ids = new Set<string>()
    const batch: S[] = []
    for (const song of songs) {
      const id = songIdOf(song)
      if (!id || !onPlatform.has(id)) {
        result.skipped.push(song)
        continue
      }
      ids.add(id)
      batch.push(song)
    }
    if (!batch.length) return result
    try {
      await removeFromPlaylist(pid, [...ids])
      result.done.push(...batch)
    } catch (error) {
      const message = errorMessage(error)
      result.failed.push(...batch.map((song): LikedFailure<S> => ({ song, error: message })))
    }
    return result
  }

  return { locate, list, add, remove }
}
