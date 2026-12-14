// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { PlatformPlaylistProvider, PlatformPlaylistSummary } from '../types'

export type Provider = PlatformPlaylistProvider

export interface LikedSong {
  id: string
  source: string
  meta: {
    songId?: string | number
    id?: number
    songType?: number
  }
}

export interface LikedEntry<S extends LikedSong = LikedSong> {
  song: S
  handle: string // 删除用的平台编号，wy 用 songId，tx 用 `${songId}:${songType}`
}
export interface LikedFailure<S extends LikedSong = LikedSong> { song: S, error: string }
export interface LikedResult<S extends LikedSong = LikedSong> { done: S[], skipped: S[], failed: Array<LikedFailure<S>> }
export interface LikedService<S extends LikedSong = LikedSong> {
  locate: () => Promise<PlatformPlaylistSummary> // 当前账号的“我喜欢”，找不到就抛错
  list: () => Promise<Array<LikedEntry<S>>> // 按平台顺序完整拉取
  add: (songs: S[]) => Promise<LikedResult<S>> // skipped = 平台上已有
  remove: (songs: S[]) => Promise<LikedResult<S>> // skipped = 平台上没有
}
export type LikedAction = 'add' | 'remove'
export interface LikedReport<S extends LikedSong = LikedSong> { provider: Provider, action: LikedAction, failed: Array<LikedFailure<S>> }
