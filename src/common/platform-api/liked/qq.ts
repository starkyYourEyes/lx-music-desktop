// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { PlatformPlaylistSummary } from '../types'
import { errorMessage } from './errorMessage'
import { likedKeys, likedProvider } from './keys'
import type { LikedEntry, LikedFailure, LikedResult, LikedService, LikedSong } from './types'

export interface QQSongRef { songId: number, songType: number }

export interface QQLikedDeps<S extends LikedSong = LikedSong> {
  getUserPlaylists: () => Promise<PlatformPlaylistSummary[]>
  getLikedSongs: () => Promise<S[]> // dirid 201 的完整列表，顺序和平台一致
  resolveSongIds: (mids: string[]) => Promise<Map<string, QQSongRef>> // songmid → 数字 ID 和原始 type
  addLiked: (items: QQSongRef[]) => Promise<void> // 一次批量
  removeLiked: (items: QQSongRef[]) => Promise<void> // 一次批量
}

const KEPT_SONG_TYPES = new Set([5, 111, 112, 113])

// 0 和 1 都按 0；5、111、112、113 原样；其他整数按 1；缺失按 0
export const qqSongType = (type?: number): number => {
  if (type == null || !Number.isInteger(type)) return 0
  if (type == 0 || type == 1) return 0
  return KEPT_SONG_TYPES.has(type) ? type : 1
}

// 登录失效要交给外层 accountCall 刷新凭据并重试，不能算作单首失败
const isAuthError = (error: unknown) => (error as Error | null)?.name == 'QQMusicAuthError'

const positiveId = (value: unknown) => {
  const id = typeof value == 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof id == 'number' && Number.isSafeInteger(id) && id > 0 ? id : null
}

// 数字 ID 先取 meta.id，其次取能转成数字的 meta.songId（旧数据）
const songIdOf = (song: LikedSong) => positiveId(song.meta.id) ?? positiveId(song.meta.songId)

const refOf = (song: LikedSong): QQSongRef | null => {
  const songId = positiveId(song.meta.id)
  return songId ? { songId, songType: qqSongType(song.meta.songType) } : null
}

// 与 sameLikedSong 同一规则（同平台且有相同的键），先建索引，避免大列表逐对比较
const indexSongs = <S extends LikedSong>(songs: S[]) => {
  const byKey = new Map<string, S>()
  for (const song of songs) {
    if (likedProvider(song) != 'qq_music') continue
    for (const key of likedKeys(song)) if (!byKey.has(key)) byKey.set(key, song)
  }
  return (song: LikedSong) => {
    if (likedProvider(song) != 'qq_music') return null
    for (const key of likedKeys(song)) {
      const found = byKey.get(key)
      if (found) return found
    }
    return null
  }
}

export const createQQLiked = <S extends LikedSong>({ getUserPlaylists, getLikedSongs, resolveSongIds, addLiked, removeLiked }: QQLikedDeps<S>): LikedService<S> => {
  const locate = async() => {
    const playlist = (await getUserPlaylists()).find(item => item.liked)
    if (!playlist) throw new Error('找不到 QQ 音乐"我喜欢"歌单')
    return playlist
  }

  const list = async() => {
    const entries: LikedEntry<S>[] = []
    for (const song of await getLikedSongs()) {
      const ref = refOf(song)
      if (ref) entries.push({ song, handle: `${ref.songId}:${ref.songType}` })
    }
    return entries
  }

  // 同一个 songId 只发一次，对应的本地歌曲一起计入结果
  const runBatch = async(
    result: LikedResult<S>,
    batch: Array<{ song: S, ref: QQSongRef }>,
    send: (items: QQSongRef[]) => Promise<void>,
  ) => {
    if (!batch.length) return
    const refs = new Map<number, QQSongRef>()
    for (const { ref } of batch) if (!refs.has(ref.songId)) refs.set(ref.songId, ref)
    try {
      await send([...refs.values()])
      result.done.push(...batch.map(item => item.song))
    } catch (error) {
      if (isAuthError(error)) throw error
      const message = errorMessage(error)
      result.failed.push(...batch.map(({ song }): LikedFailure<S> => ({ song, error: message })))
    }
  }

  const add = async(songs: S[]): Promise<LikedResult<S>> => {
    const result: LikedResult<S> = { done: [], skipped: [], failed: [] }
    if (!songs.length) return result
    const find = indexSongs(await getLikedSongs())
    const batch: Array<{ song: S, ref: QQSongRef }> = []
    const unresolved: S[] = []
    for (const song of songs) {
      if (find(song)) {
        result.skipped.push(song)
        continue
      }
      if (likedProvider(song) != 'qq_music') {
        result.failed.push({ song, error: '缺少 QQ 音乐歌曲 ID' })
        continue
      }
      const songId = songIdOf(song)
      if (songId) batch.push({ song, ref: { songId, songType: qqSongType(song.meta.songType) } })
      else if (song.meta.songId) unresolved.push(song)
      else result.failed.push({ song, error: '缺少 QQ 音乐歌曲 ID' })
    }
    if (unresolved.length) {
      try {
        const resolved = await resolveSongIds([...new Set(unresolved.map(song => String(song.meta.songId)))])
        for (const song of unresolved) {
          const ref = resolved.get(String(song.meta.songId))
          const songId = positiveId(ref?.songId)
          if (ref && songId) batch.push({ song, ref: { songId, songType: qqSongType(song.meta.songType ?? ref.songType) } })
          else result.failed.push({ song, error: '查不到 QQ 音乐歌曲 ID' })
        }
      } catch (error) {
        if (isAuthError(error)) throw error
        const message = errorMessage(error)
        result.failed.push(...unresolved.map((song): LikedFailure<S> => ({ song, error: message })))
      }
    }
    await runBatch(result, batch, addLiked)
    return result
  }

  const remove = async(songs: S[]): Promise<LikedResult<S>> => {
    const result: LikedResult<S> = { done: [], skipped: [], failed: [] }
    if (!songs.length) return result
    const find = indexSongs(await getLikedSongs())
    const batch: Array<{ song: S, ref: QQSongRef }> = []
    for (const song of songs) {
      const platformSong = find(song)
      if (!platformSong) {
        result.skipped.push(song)
        continue
      }
      // 删除用平台行自己的 id 和 type
      const ref = refOf(platformSong)
      if (ref) batch.push({ song, ref })
      else result.failed.push({ song, error: '缺少 QQ 音乐歌曲 ID' })
    }
    await runBatch(result, batch, removeLiked)
    return result
  }

  return { locate, list, add, remove }
}
