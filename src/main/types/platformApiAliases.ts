// 这里报 TS2305（找不到导出）说明共享库改了名，src/common/types/ 下 qq_music.d.ts、list.d.ts 或 platform_liked.d.ts 里对应的别名也要一起改。
import type { LikedAction, LikedFailure, LikedResult, LikedReport } from '@common/platform-api/liked/types'
import type {
  QQProfile,
  QQRadioMode,
  QQGuessLikeRequest,
  QQBrushMode,
  QQRecommendPlaylist,
  QQHomeRecommendation,
  QQPlaylistDetailInfo,
  PlatformPlaylistProvider,
  PlatformPlaylistKind,
  PlatformPlaylistSummary,
} from '@common/platform-api/types'

// skipLibCheck 会跳过 .d.ts 里的错误，所以在普通 .ts 中检查这些别名。
export type Assert<T extends true> = T

// 增减可选字段仍可能双向可赋值，用条件类型再比较一次形状。
type SameShape<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false

// 用元组排除 any 和 .d.ts 导入解析失败产生的错误类型，再双向检查，避免联合类型分发。
export type Matches<Alias, Shared> = [0] extends [1 & Alias]
  ? false
  : [Alias, Shared] extends [Shared, Alias] ? SameShape<Alias, Shared> : false

export type PlatformApiAliasChecks = [
  Assert<Matches<LX.QQMusic.Profile, QQProfile>>,
  Assert<Matches<LX.QQMusic.RadioMode, QQRadioMode>>,
  Assert<Matches<LX.QQMusic.GuessLikeRequest, QQGuessLikeRequest>>,
  Assert<Matches<LX.QQMusic.BrushMode, QQBrushMode>>,
  Assert<Matches<LX.QQMusic.RecommendPlaylist, QQRecommendPlaylist>>,
  Assert<Matches<LX.QQMusic.HomeRecommendation, QQHomeRecommendation>>,
  Assert<Matches<LX.QQMusic.PlaylistDetailInfo, QQPlaylistDetailInfo>>,
  Assert<Matches<LX.PlatformPlaylistProvider, PlatformPlaylistProvider>>,
  Assert<Matches<LX.PlatformPlaylistKind, PlatformPlaylistKind>>,
  Assert<Matches<LX.PlatformPlaylistSummary, PlatformPlaylistSummary>>,
  Assert<Matches<LX.PlatformLiked.Action, LikedAction>>,
  Assert<Matches<LX.PlatformLiked.Failure, LikedFailure<LX.Music.MusicInfo>>>,
  Assert<Matches<LX.PlatformLiked.Result, LikedResult<LX.Music.MusicInfo>>>,
  Assert<Matches<LX.PlatformLiked.Report, LikedReport<LX.Music.MusicInfo>>>,
]
