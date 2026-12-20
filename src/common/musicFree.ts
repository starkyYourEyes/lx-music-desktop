export interface PluginInfo {
  id: string
  platform: string
  alias: string
  version: string
  author: string
  sourceUrl: string
  search: boolean
  albumSearch?: boolean
  lyricSearch?: boolean
  charts?: boolean
  categories?: boolean
  lyric: boolean
  importSheet: boolean
  backup: boolean
}

export interface Media {
  url: string
  headers?: Record<string, string>
  quality: LX.Quality
  reportedQuality?: LX.Quality
}

export type BrowseKind = 'charts' | 'chart' | 'categories' | 'category' | 'playlist'

export interface SearchPage {
  songs: LX.Music.MusicInfoMF[]
  isEnd: boolean
  nextCursor?: string | number
  kind?: 'lyric' | 'album' | 'chart' | 'category' | 'playlist' | 'official'
}

export interface MusicFreeCommands {
  list: [undefined, PluginInfo[]]
  install: [{ alias: string, url?: string }, PluginInfo[]]
  update: [{ id: string, local?: boolean }, PluginInfo[]]
  restore: [{ id: string }, PluginInfo[]]
  remove: [{ id: string }, PluginInfo[]]
  search: [{ id: string, text: string, page: number, cursor?: string | number, type?: 'album' | 'lyric' }, SearchPage]
  browse: [{ id: string, kind: BrowseKind, page: number, track?: string }, SearchPage]
  album: [{ id: string, track: string, page: number }, SearchPage]
  sheet: [{ id: string, url: string }, LX.Music.MusicInfoMF[]]
  media: [{ id: string, track: string, quality: LX.Quality, strict: boolean, downloadId?: string }, Media]
  cancelDownload: [{ downloadId: string }, undefined]
  lyric: [{ id: string, track: string }, { lyric: string, tlyric: string, excerpt?: string }]
}

export type Command = keyof MusicFreeCommands
export type Request = { [K in Command]: { action: K, data: MusicFreeCommands[K][0] } }[Command]
export type Response = MusicFreeCommands[Command][1]

// Only open known HTTPS origins on a user's explicit action, never a URL from plugin metadata.
export const getMFSearchPage = (platform: string | undefined, query: string): string | undefined => {
  const text = query.trim().slice(0, 256)
  if (!text) return
  const url = platform == '快手' ? new URL('https://www.kuaishou.com/search/video')
    : platform == '音悦台' ? new URL('https://www.yinyuetai.com/search') : undefined
  if (!url) return
  url.searchParams.set(platform == '快手' ? 'searchKey' : 'keyword', text)
  return url.href
}

export const getMFDetailPage = (song: LX.Music.MusicInfo, provider?: string): string | undefined => {
  if (song.source != 'mf') return
  const { songId } = song.meta
  const platform = provider ?? song.meta.platform
  if (typeof songId != 'string' && typeof songId != 'number') return
  const id = String(songId)
  if (platform == '猫耳FM' && /^[1-9]\d{0,18}$/.test(id)) return 'https://www.missevan.com/sound/player?id=' + id
  if ((platform == 'udio' || platform == 'suno') && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) {
    return (platform == 'udio' ? 'https://www.udio.com/songs/' : 'https://suno.com/song/') + id
  }
  if (platform == 'CCTV听音') {
    try {
      const path = JSON.parse(song.meta.track).__lxProgramPage
      if (typeof path == 'string' && /^\/\d{4}\/\d\d\/\d\d\/VID[a-z\d]+\.shtml\?guid=[\da-f]{32}$/i.test(path)) {
        return 'https://tv.cctv.com' + path
      }
    } catch {}
  }
}
