import { MF_TIERS, getQualityOrder, matchesQuality, normalizeQuality } from '@common/utils/quality'
import type { Media, PluginInfo } from '@common/musicFree'

export const httpUrl = (value: unknown): string | undefined => {
  if (typeof value != 'string' || value.length > 4096) return
  try {
    const url = new URL(value.startsWith('//') ? 'https:' + value : value)
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch {}
}

export const field = (value: unknown, limit = 256) => typeof value == 'string' ? value.trim().slice(0, limit) : ''

const label = (value: any) => field(value?.name ?? value?.title ?? value)
const artistName = (value: unknown) => Array.isArray(value)
  ? field(value.slice(0, 16).map(label).filter(Boolean).join('、'))
  : label(value)

const durationSeconds = (value: unknown) => {
  const time = typeof value == 'string' && /^(?:\d{1,2}:)?\d{1,2}:[0-5]\d$/.test(value)
    ? value.split(':').reduce((total, part) => total * 60 + Number(part), 0)
    : Number(value)
  // Some broadcast APIs return milliseconds. Only convert values beyond the supported day.
  return Math.floor(time >= 86400 ? time / 1000 : time)
}

const serialize = (song: unknown) => JSON.stringify(song, (key, value) =>
  /^(?:headers|requestHeaders|cookie|cookies|authorization|password|accessToken|refreshToken|__proto__|constructor|prototype)$/i.test(key)
    ? undefined
    : value,
)

export const unavailableSuno = (plugin: PluginInfo, item: any) =>
  plugin.platform == 'suno' && plugin.version == '0.0.0' && item?.url === 'https://studio-api.prod.suno.com/api/forbidden'

export const songsFrom = (pluginId: string, items: unknown, plugin?: PluginInfo): LX.Music.MusicInfoMF[] => {
  if (!Array.isArray(items)) throw new Error('MF: invalid track list')
  const songs: LX.Music.MusicInfoMF[] = []
  const seen = new Set<string>()
  const platform = plugin?.platform
  const milliseconds = platform == '猫耳FM' && plugin?.version == '0.1.4'
  for (const item of items) {
    if (!item || (typeof item.id != 'string' && !Number.isSafeInteger(item.id))) continue
    const preview = plugin && unavailableSuno(plugin, item)
    const name = field(item.title) || field(item.name) || (preview ? 'Suno · ' + String(item.id).slice(0, 8) : '')
    if (!name || !String(item.id) || String(item.id).length > 512) continue
    const id = `mf_${pluginId}_${item.id}`
    if (seen.has(id)) continue
    // Keep provider-specific fields for later playback, never a plugin or a result-page cache.
    // A restricted Suno preview needs only the ID, restriction marker and text.
    let track = serialize(preview ? { id: item.id, url: item.url, rawLrc: item.rawLrc } : item)
    if (Buffer.byteLength(track) > 8192) {
      if (preview) track = serialize({ id: item.id, url: item.url, __lxExcerpt: field(item.rawLrc, 1024) })
      else if (item.__lxDescription != null) track = serialize({ ...item, __lxDescription: undefined })
      else continue
      if (Buffer.byteLength(track) > 8192) continue
    }
    const seconds = milliseconds ? Math.floor(Number(item.duration) / 1000) : durationSeconds(item.duration)
    const interval = seconds > 0 && seconds < 86400
      ? [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
      : null
    const picUrl = httpUrl(item.artwork ?? item.cover ?? item.picUrl)
    seen.add(id)
    songs.push({
      source: 'mf',
      id,
      name,
      singer: artistName(item.artist ?? item.artists ?? item.singer),
      interval,
      meta: {
        pluginId,
        track,
        songId: item.id,
        albumName: label(item.album),
        ...(picUrl && { picUrl }),
        ...((platform == '猫耳FM' || platform == 'udio') && { platform }),
      },
    })
  }
  return songs
}

const audioHeaders = (headers: unknown) => {
  if (headers == null || typeof headers != 'object') return
  const result: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value != 'string' || !/^[ -~]{1,1024}$/.test(value)) continue
    if (name.toLowerCase() == 'user-agent') result['User-Agent'] = value
    if (name.toLowerCase() == 'referer' && httpUrl(value)) result.Referer = value
  }
  return Object.keys(result).length ? result : undefined
}

// A MusicFree tier expresses a preference. Only a concrete codec or bitrate confirms quality.
export const resolveMedia = async(
  requested: LX.Quality,
  strict: boolean,
  call: (tier: string) => Promise<{ url?: string, quality?: string, headers?: unknown } | null>,
): Promise<Media> => {
  let failure: unknown
  for (const quality of getQualityOrder(requested, strict)) {
    const tier = MF_TIERS[quality]
    if (!tier) continue
    try {
      const result = await call(tier)
      const url = httpUrl(result?.url)
      if (url && /\.m3u8$/i.test(new URL(url).pathname)) throw new Error('MF: HLS playlists are not supported')
      const reportedQuality = normalizeQuality(result?.quality)
      if (url && matchesQuality(requested, reportedQuality, strict)) {
        const headers = audioHeaders(result?.headers)
        return { url, quality: reportedQuality ?? quality, ...(reportedQuality && { reportedQuality }), ...(headers && { headers }) }
      }
    } catch (err) { failure = err }
  }
  if (failure instanceof Error) throw failure
  throw new Error('MF: no playable URL for requested quality')
}
