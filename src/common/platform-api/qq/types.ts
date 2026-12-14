// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { MusicInfoTx } from '../types'

export interface QQProfile {
  uin: string
  nickname: string
}

type QQGuessLikeApiVersion = 'new' | 'legacy'
export type QQRadioMode = 'guessLike' | 'brush'

export interface QQGuessLikeRequest {
  continuation?: boolean
  apiVersion?: QQGuessLikeApiVersion
  radioMode?: QQRadioMode
}

export interface QQBrushMode {
  id: '99'
  title: string
  description: string
}

export interface QQRecommendPlaylist {
  id: string
  source: 'tx'
  name: string
  img: string
  description: string
  author: string
  playCount: string
}

export interface QQHomeRecommendation {
  title: string
  brushMode: QQBrushMode | null
  featuredPlaylists: QQRecommendPlaylist[]
  privatePlaylists: QQRecommendPlaylist[]
  relatedSongTitle: string
  relatedSongGroups: MusicInfoTx[][]
  guidePlaylists: QQRecommendPlaylist[]
}

export interface QQPlaylistDetailInfo {
  list: MusicInfoTx[]
  source: 'tx'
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
