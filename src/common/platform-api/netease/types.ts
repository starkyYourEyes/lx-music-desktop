// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { MusicInfoOnline } from '../types'

export interface NeteaseProfile {
  userId: number
  nickname: string
  avatarUrl: string
  backgroundUrl?: string
  signature?: string
}

// 宿主可用 unavailableReason 记录账号不可用的原因。
export interface NeteaseAccountStatus {
  isLoggedIn: boolean
  profile: NeteaseProfile | null
}

export interface NeteaseLoginQr {
  key: string
  qrurl: string
  qrimg: string
}

// 登录凭据由宿主从响应头提取并保存。
export interface NeteaseLoginQrCheck {
  code: number
  message?: string
  isLoggedIn: boolean
  profile: NeteaseProfile | null
}

export interface NeteasePlaylistDetailParams {
  id: string
  page?: number
}

type RecommendHomeSectionId = 'radarPlaylists' | 'styleSongs' | 'dailySongCategories' | 'similarSongs' | 'recommendPlaylists' | 'charts'

export interface NeteaseHomeRecommendationParams {
  forceRefresh?: boolean
  playlistLimit?: number
  songLimit?: number
  sections?: RecommendHomeSectionId[]
}

export type NeteasePrivateFmModeId = 'DEFAULT' | 'FAMILIAR' | 'EXPLORE' | 'EXERCISE' | 'FOCUS' | 'NIGHT_EMO'

export interface NeteasePrivateFmParams {
  mode?: NeteasePrivateFmModeId
  limit?: number
}

export interface NeteasePlaylist {
  play_count: string
  id: string
  author: string
  name: string
  time?: string
  img: string
  desc: string | null
  source: 'wy'
  total?: string
}

export interface NeteaseDailySongTag {
  categoryId: string
  categoryName: string
  tagId: string
  tagName: string
}

export interface NeteaseDailySongCategory {
  categoryId: string
  categoryName: string
  tags: NeteaseDailySongTag[]
}

export interface NeteaseHomeChartSong {
  name: string
  singer: string
}

export interface NeteaseHomeChart {
  id: string
  name: string
  img: string
  desc: string | null
  play_count: string
  updateFrequency: string
  source: 'wy'
  isSales?: boolean
  songs: NeteaseHomeChartSong[]
}

// 缓存更新时间 updatedAt 由宿主记录。
export interface NeteaseHomeRecommendation {
  radarPlaylists: NeteasePlaylist[]
  styleSongsTitle: string
  styleSongs: MusicInfoOnline[]
  dailySongCategoryPlaylists: NeteasePlaylist[]
  similarSongs: MusicInfoOnline[]
  recommendPlaylists: NeteasePlaylist[]
  charts: NeteaseHomeChart[]
}

export interface NeteasePlaylistDetailInfo {
  list: MusicInfoOnline[]
  source: 'wy'
  desc: string | null
  total: number
  page: number
  limit: number
  key: string | null
  id: string
  info: {
    name?: string
    img?: string
    desc?: string | null
    author?: string
    play_count?: string
  }
  noItemLabel: string
}
