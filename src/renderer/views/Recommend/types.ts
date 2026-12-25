export type RecommendCard = Omit<LX.Netease.Playlist, 'source'> & {
  source: 'wy' | 'tx'
  isPrivateFm?: boolean
  isDailyRecommend?: boolean
  isPrivateRadar?: boolean
  isQQGuessLike?: boolean
  isQQDailyRecommend?: boolean
  isQQBrushMode?: boolean
}

/** What a big card at the top of a platform's page shows. */
export interface FeatureCard {
  id: string
  name: string
  img: string
  desc?: string | null
  author?: string
}
