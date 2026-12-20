import type * as CacheTypes from '../storage/cache'

declare global {
  namespace LX {
    namespace Music {
      interface MusicQualityType { // {"type": "128k", size: "3.56M"}
        type: LX.Quality
        size: string | null
      }
      interface MusicQualityTypeKg { // {"type": "128k", size: "3.56M"}
        type: LX.Quality
        size: string | null
        hash: string
      }
    type _MusicQualityType = Partial<Record<Quality, {
      size: string | null
    }>>
    type _MusicQualityTypeKg = Partial<Record<Quality, {
      size: string | null
      hash: string
    }>>


    interface MusicInfoMetaBase {
      songId: string | number // 歌曲ID，mg源为copyrightId，local为文件路径
      albumName: string // 歌曲专辑名称
      picUrl?: string | null // 歌曲图片链接
      toggleMusicInfo?: MusicInfoOnline | null
      recommendTag?: string | null
    }

    interface MusicInfoMeta_online extends MusicInfoMetaBase {
      qualitys: MusicQualityType[]
      _qualitys: _MusicQualityType
      albumId?: string | number // 歌曲专辑ID
    }

    interface MusicInfoMeta_local extends MusicInfoMetaBase {
      filePath: string
      ext: string
    }

    interface MusicInfoMeta_webdav extends MusicInfoMetaBase {
      url: string
      path: string
      fileName: string
      ext: string
      title?: string | null
      artist?: string | null
      album?: string | null
      albumArtist?: string | null
      year?: number | null
      genre?: string[] | null
      hasEmbeddedPic?: boolean
      embeddedLyric?: string | null
      lyricPath?: string | null
      krcPath?: string | null
      picPath?: string | null
      size?: number
      etag?: string
      lastModified?: string
    }


    interface MusicInfoBase<S = LX.Source> {
      id: string
      name: string // 歌曲名
      singer: string // 艺术家名
      source: S // 源
      interval: string | null // 格式化后的歌曲时长，例：03:55
      meta: MusicInfoMetaBase
    }

    interface MusicInfoLocal extends MusicInfoBase<'local'> {
      meta: MusicInfoMeta_local
    }

    interface MusicInfoMF extends MusicInfoBase<'mf'> {
      meta: MusicInfoMetaBase & {
        pluginId: string
        track: string
        platform?: string
      }
    }

    interface MusicInfoWebDAV extends MusicInfoBase<'webdav'> {
      meta: MusicInfoMeta_webdav
    }

    interface MusicInfo_online_common extends MusicInfoBase<'kw' | 'wy'> {
      meta: MusicInfoMeta_online
    }

    interface MusicInfoMeta_kg extends MusicInfoMeta_online {
      qualitys: MusicQualityTypeKg[]
      _qualitys: _MusicQualityTypeKg
      hash: string // 歌曲hash
    }
    interface MusicInfo_kg extends MusicInfoBase<'kg'> {
      meta: MusicInfoMeta_kg
    }

    interface MusicInfoMeta_tx extends MusicInfoMeta_online {
      strMediaMid: string // 歌曲strMediaMid
      id?: number // 歌曲songId
      albumMid?: string // 歌曲albumMid
      songType?: number
    }
    interface MusicInfo_tx extends MusicInfoBase<'tx'> {
      meta: MusicInfoMeta_tx
    }

    interface MusicInfoMeta_mg extends MusicInfoMeta_online {
      copyrightId: string // 歌曲copyrightId
      lrcUrl?: string // 歌曲lrcUrl
      mrcUrl?: string // 歌曲mrcUrl
      trcUrl?: string // 歌曲trcUrl
    }
    interface MusicInfo_mg extends MusicInfoBase<'mg'> {
      meta: MusicInfoMeta_mg
    }

    type MusicInfoOnline = MusicInfo_online_common | MusicInfo_kg | MusicInfo_tx | MusicInfo_mg
    type MusicInfo = MusicInfoOnline | MusicInfoLocal | MusicInfoWebDAV | MusicInfoMF

    interface PlayableMusicUrlResult {
      url: string
      quality?: LX.Quality
      musicInfo?: MusicInfoOnline
    }

    interface MusicUrlResult {
      url: string
      reportedQuality?: LX.Quality
      quality: LX.Quality
      musicInfo: MusicInfoOnline
    }

    interface WebDAVConfig {
      url: string
      username: string
      password: string
    }

    interface WebDAVListMusicParams {
      url?: string
    }

    interface WebDAVCredentialInput {
      username: string
      password: string
    }

    interface WebDAVCredentialStatus {
      configured: boolean
      usernameHint: string | null
      persistence: 'encrypted' | 'memory-only' | 'missing'
      unavailableReason?: 'credential_undecryptable'
    }

    interface WebDAVCredentialSaveResult {
      persistence: 'encrypted' | 'memory-only'
    }

    interface LocalMusicScanParams {
      dirs?: string[]
    }

    interface LocalMusicUploadParams {
      musicInfo: MusicInfoLocal
      webdavDir?: string
    }

    interface LyricInfo {
      // 歌曲歌词
      lyric: string
      // 翻译歌词
      tlyric?: string | null
      // 罗马音歌词
      rlyric?: string | null
      // 逐字歌词
      lxlyric?: string | null
    }

    interface LyricInfoSave {
      id: string
      provider: string
      lyrics: LyricInfo
    }

    interface LyricInfoQuery {
      provider: string
      sourceTrackId: string
      nowMs: number
    }

    interface MusicFileMeta {
      title: string
      artist: string | null
      album: string | null
      APIC: string | null
      lyrics: string | null
    }

    type PersistentMusicUrlProviderV1 = CacheTypes.PersistentMusicUrlProviderV1
    type MusicUrlAuthorizationRequestV1 = CacheTypes.MusicUrlAuthorizationRequestV1
    type MusicUrlAuthorizationV1 = CacheTypes.MusicUrlAuthorizationV1
    type AuthorizedMusicUrlKeyV1 = CacheTypes.AuthorizedMusicUrlKeyV1
    type AuthorizedMusicUrlGetInputV1 = CacheTypes.AuthorizedMusicUrlGetInputV1
    type AuthorizedMusicUrlPutInputV1 = CacheTypes.AuthorizedMusicUrlPutInputV1
    type AuthorizedMusicUrlDeleteInputV1 = CacheTypes.AuthorizedMusicUrlDeleteInputV1
    type TrackIdentityV1 = CacheTypes.TrackIdentityV1
    type OtherSourcesGetInputV1 = CacheTypes.OtherSourcesGetInputV1
    type OtherSourcesPutInputV1 = CacheTypes.OtherSourcesPutInputV1

    }
  }
}
