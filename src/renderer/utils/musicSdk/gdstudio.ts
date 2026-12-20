import { createPlaybackSourceError } from '@common/utils/playbackSourceError'
import { httpFetch } from '../request'

// Public API: https://music-api.gdstudio.xyz/api.php
// Parameter/quality reference: https://github.com/Morpheus799/gdstudio-repo
const API_URL = 'https://music-api.gdstudio.xyz/api.php'
const BITRATES: Partial<Record<LX.Quality, number>> = {
  '128k': 128,
  '192k': 192,
  '320k': 320,
  flac: 740,
  flac24bit: 999,
}
const QUALITY_ORDER: LX.Quality[] = ['flac24bit', 'flac', '320k', '192k', '128k']
const RATE_WINDOW = 5 * 60 * 1000
const RATE_LIMIT = 50

interface HttpRequest {
  promise: Promise<{ statusCode: number, body: unknown }>
  cancelHttp: () => void
}

type Request = (url: string, options: { method: string, timeout: number }) => HttpRequest

const failure = (kind: LX.Playback.SourceFailureKind, message: string, statusCode?: number) => createPlaybackSourceError({
  apiId: 'gdstudio',
  platform: 'wy',
  scope: kind == 'cancelled' ? 'session' : ['rateLimit', 'serverBusy', 'request'].includes(kind) ? 'source' : 'candidate',
  kind,
  message,
  ...(statusCode == null ? {} : { statusCode }),
})

const readResponse = ({ statusCode, body }: { statusCode: number, body: unknown }): Record<string, unknown> => {
  if (statusCode == 429) throw failure('rateLimit', 'GD 音乐台请求过于频繁，请稍后重试', statusCode)
  if (statusCode >= 500) throw failure('serverBusy', 'GD 音乐台服务暂时不可用，请稍后重试', statusCode)
  if (statusCode != 200) throw failure('request', `GD 音乐台请求失败 (HTTP ${statusCode})`, statusCode)
  let data: unknown = body
  if (typeof data == 'string') {
    try {
      data = JSON.parse(data)
    } catch {
      throw failure('request', 'GD 音乐台返回了无效响应，请稍后重试')
    }
  }
  if (!data || typeof data != 'object' || Array.isArray(data)) {
    throw failure('request', 'GD 音乐台返回了无效响应，请稍后重试')
  }
  const result = data as Record<string, unknown>
  const detail = [result.error, result.detail, result.message].find(value => typeof value == 'string' && value)
  if (detail) {
    const message = String(detail).slice(0, 200)
    const kind = /429|too many|rate.?limit|频繁|限流/i.test(message) ? 'rateLimit' : 'request'
    throw failure(kind, `GD 音乐台：${message}`)
  }
  if (!Object.prototype.hasOwnProperty.call(result, 'url')) {
    throw failure('request', 'GD 音乐台未返回播放地址')
  }
  return result
}

const parseUrl = (value: unknown): string | null => {
  if (value == null || value === '') return null
  if (typeof value != 'string') throw failure('request', 'GD 音乐台返回了无效播放地址')
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error('invalid URL')
    return url.href
  } catch {
    throw failure('request', 'GD 音乐台返回了无效播放地址')
  }
}

// The legacy JS request helper adds its promise after constructing the object.
export const createGdStudioApi = (request: Request = httpFetch as unknown as Request, now = Date.now) => {
  const requestedAt: number[] = []

  return {
    getMusicUrl(songInfo: { songmid?: unknown }, quality: LX.Quality | null, strictQuality = false) {
      let currentRequest: HttpRequest | null = null
      let cancelled = false
      let settled = false
      let rejectCancellation: (error: Error) => void
      const cancellation = new Promise<never>((_resolve, reject) => { rejectCancellation = reject })
      const resolveUrl = async() => {
        const id = String(songInfo.songmid ?? '')
        // NetEase IDs come directly from LX's existing search/list entries.
        if (!/^\d+$/.test(id)) throw failure('unsupported', 'GD 音乐台需要有效的网易云歌曲 ID')
        const startIndex = quality == null ? -1 : QUALITY_ORDER.indexOf(quality)
        if (startIndex < 0) throw failure('unsupported', 'GD 音乐台不支持所选音质')

        for (const type of QUALITY_ORDER.slice(startIndex, strictQuality ? startIndex + 1 : undefined)) {
          if (cancelled) throw failure('cancelled', 'GD 音乐台请求已取消')
          const timestamp = now()
          while (requestedAt.length && requestedAt[0] <= timestamp - RATE_WINDOW) requestedAt.shift()
          if (requestedAt.length >= RATE_LIMIT) throw failure('rateLimit', 'GD 音乐台已达到 5 分钟 50 次请求限制，请稍后重试')
          requestedAt.push(timestamp)
          const params = new URLSearchParams({ types: 'url', source: 'netease', id, br: String(BITRATES[type]) })
          const pendingRequest = request(`${API_URL}?${params.toString()}`, { method: 'get', timeout: 8000 })
          currentRequest = pendingRequest
          const data = readResponse(await pendingRequest.promise)
          currentRequest = null
          if (cancelled) throw failure('cancelled', 'GD 音乐台请求已取消')
          const url = parseUrl(data.url)
          if (!url) continue
          const bitrate = Number(data.br)
          // Only documented codes identify a tier. A raw bitrate cannot prove bit depth.
          const actualQuality = QUALITY_ORDER.find(item => bitrate === BITRATES[item])
          if (strictQuality && actualQuality !== quality) throw failure('unsupported', 'GD 音乐台未确认所选音质')
          return { url, ...(actualQuality ? { type: actualQuality } : { resolvedQuality: type }), source: 'wy' as const, persistentCache: false }
        }
        throw failure('emptyUrl', 'GD 音乐台未找到这首歌的可播放地址')
      }
      const promise = Promise.race([resolveUrl(), cancellation]).finally(() => {
        settled = true
        currentRequest = null
      })
      return {
        promise,
        cancelHttp() {
          if (cancelled || settled) return
          cancelled = true
          rejectCancellation(failure('cancelled', 'GD 音乐台请求已取消'))
          currentRequest?.cancelHttp()
        },
      }
    },
  }
}

export default createGdStudioApi()
