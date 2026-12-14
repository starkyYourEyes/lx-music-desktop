declare namespace LX {
  namespace Netease {
    /* eslint-disable @typescript-eslint/consistent-type-imports -- A top-level import would turn this global declaration into a module. */
    type Profile = import('../platform-api/netease/types').NeteaseProfile
    type LoginQr = import('../platform-api/netease/types').NeteaseLoginQr
    type LoginQrCheck = import('../platform-api/netease/types').NeteaseLoginQrCheck
    type PlaylistDetailParams = import('../platform-api/netease/types').NeteasePlaylistDetailParams
    type PrivateFmModeId = import('../platform-api/netease/types').NeteasePrivateFmModeId
    type PrivateFmParams = import('../platform-api/netease/types').NeteasePrivateFmParams
    type Playlist = import('../platform-api/netease/types').NeteasePlaylist
    type DailySongTag = import('../platform-api/netease/types').NeteaseDailySongTag
    type DailySongCategory = import('../platform-api/netease/types').NeteaseDailySongCategory
    type HomeChartSong = import('../platform-api/netease/types').NeteaseHomeChartSong
    type HomeChart = import('../platform-api/netease/types').NeteaseHomeChart
    type HomeRecommendation = import('../platform-api/netease/types').NeteaseHomeRecommendation
    type PlaylistDetailInfo = import('../platform-api/netease/types').NeteasePlaylistDetailInfo
    /* eslint-enable @typescript-eslint/consistent-type-imports */

    interface AccountStatus {
      isLoggedIn: boolean
      profile: Profile | null
      unavailableReason?: 'credential_undecryptable'
    }

    interface PrivateFmTrashParams {
      musicInfo: LX.Music.MusicInfo
      time?: number
    }

    interface HomeRecommendationParams {
      forceRefresh?: boolean
      playlistLimit?: number
      songLimit?: number
      sections?: LX.RecommendHomeSectionId[]
    }

    interface UserPlaylistSummary extends LX.PlatformPlaylistSummary {
      provider: 'netease'
    }
  }
}
