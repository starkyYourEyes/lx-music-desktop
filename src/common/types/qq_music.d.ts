declare namespace LX {
  namespace QQMusic {
    /* eslint-disable @typescript-eslint/consistent-type-imports -- A top-level import would turn this global declaration into a module. */
    type Profile = import('../platform-api/types').QQProfile
    type RadioMode = import('../platform-api/types').QQRadioMode
    type GuessLikeRequest = import('../platform-api/types').QQGuessLikeRequest
    type BrushMode = import('../platform-api/types').QQBrushMode
    type RecommendPlaylist = import('../platform-api/types').QQRecommendPlaylist
    type HomeRecommendation = import('../platform-api/types').QQHomeRecommendation
    type PlaylistDetailInfo = import('../platform-api/types').QQPlaylistDetailInfo
    /* eslint-enable @typescript-eslint/consistent-type-imports */

    interface AccountStatus {
      isLoggedIn: boolean
      profile: Profile | null
      unavailableReason?: 'credential_undecryptable'
    }

    interface LoginQr {
      key: string
      qrimg: string
    }

    type LoginQrState = 'waiting' | 'scanned' | 'expired' | 'success'

    interface LoginQrCheck extends AccountStatus {
      state: LoginQrState
      message: string
    }

    type GuessLikeApiVersion = 'new' | 'legacy'

    interface PlaylistDetailParams {
      id: string
      page: number
    }

  }
}
