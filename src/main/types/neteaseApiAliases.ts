// Check the global aliases here because skipLibCheck skips errors in netease.d.ts.
import type {
  NeteaseProfile,
  NeteaseLoginQr,
  NeteaseLoginQrCheck,
  NeteasePlaylistDetailParams,
  NeteasePrivateFmModeId,
  NeteasePrivateFmParams,
  NeteasePlaylist,
  NeteaseDailySongTag,
  NeteaseDailySongCategory,
  NeteaseHomeChartSong,
  NeteaseHomeChart,
  NeteaseHomeRecommendation,
  NeteasePlaylistDetailInfo,
} from '@common/platform-api/netease/types'
import type { Assert, Matches } from './platformApiAliases'

export type NeteaseApiAliasChecks = [
  Assert<Matches<LX.Netease.Profile, NeteaseProfile>>,
  Assert<Matches<LX.Netease.LoginQr, NeteaseLoginQr>>,
  Assert<Matches<LX.Netease.LoginQrCheck, NeteaseLoginQrCheck>>,
  Assert<Matches<LX.Netease.PlaylistDetailParams, NeteasePlaylistDetailParams>>,
  Assert<Matches<LX.Netease.PrivateFmModeId, NeteasePrivateFmModeId>>,
  Assert<Matches<LX.Netease.PrivateFmParams, NeteasePrivateFmParams>>,
  Assert<Matches<LX.Netease.Playlist, NeteasePlaylist>>,
  Assert<Matches<LX.Netease.DailySongTag, NeteaseDailySongTag>>,
  Assert<Matches<LX.Netease.DailySongCategory, NeteaseDailySongCategory>>,
  Assert<Matches<LX.Netease.HomeChartSong, NeteaseHomeChartSong>>,
  Assert<Matches<LX.Netease.HomeChart, NeteaseHomeChart>>,
  Assert<Matches<LX.Netease.HomeRecommendation, NeteaseHomeRecommendation>>,
  Assert<Matches<LX.Netease.PlaylistDetailInfo, NeteasePlaylistDetailInfo>>,
]
