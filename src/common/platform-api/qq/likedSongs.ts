// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { PlatformRuntimeNotConfiguredError } from '../runtime'
import type { MusicInfoTx } from '../types'
import { getCookieValue } from './auth'
import { createMusicuComm } from './feedback'
import { withQQHeaders } from './headers'
import { normalizeQQMusicTracks, QQMusicAuthError } from './song'

const MUSICU_URL = 'https://u.y.qq.com/cgi-bin/musicu.fcg'
const REQUEST_KEY = 'req_1'
const LIKED_SONGS_ERROR = 'QQ Music liked songs request failed'
const LIKED_INCOMPLETE_ERROR = 'QQ 音乐"我喜欢"未能完整加载，请稍后重试'
const LIKED_DIRID = 201
const PAGE_SIZE = 300
const MAX_PAGES = 200 // 6 万首，只是防止死循环的上限
const RESOLVE_CHUNK = 100

const positiveId = (value: unknown) => typeof value == 'number' && Number.isSafeInteger(value) && value > 0 ? value : null

export const createQQMusicLikedSongService = ({
  fetchImpl = fetch,
  getCookie,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
}: {
  fetchImpl?: typeof fetch
  getCookie: () => string
  setTimeoutImpl?: typeof setTimeout
  clearTimeoutImpl?: typeof clearTimeout
}) => {
  const request = async(module: string, method: string, param: Record<string, unknown>): Promise<any> => {
    const cookie = getCookie()
    if (!cookie) throw new QQMusicAuthError('QQ Music account is not logged in')
    const uin = (getCookieValue(cookie, 'uin') || getCookieValue(cookie, 'qqmusic_uin')).replace(/^o/, '')
    const key = getCookieValue(cookie, 'qqmusic_key') || getCookieValue(cookie, 'qm_keyst')
    if (!uin || !key) throw new QQMusicAuthError('QQ Music account is not logged in')
    const body = JSON.stringify({
      comm: createMusicuComm(cookie, uin, key),
      [REQUEST_KEY]: { module, method, param },
    })
    const controller = new AbortController()
    const timer = setTimeoutImpl(() => {
      controller.abort()
    }, 10_000)
    try {
      const url = new URL(MUSICU_URL)
      const response = await fetchImpl(url, {
        method: 'POST',
        signal: controller.signal,
        headers: withQQHeaders(url, {
          'Content-Type': 'application/json',
          Referer: 'https://y.qq.com/',
          Origin: 'https://y.qq.com',
          Cookie: cookie,
        }),
        body,
      })
      if (!response.ok) throw new Error(LIKED_SONGS_ERROR)
      // Await inside try so the timeout keeps covering (and can abort) the body read.
      const payload = await response.json() as Record<string, any>
      const result = payload?.[REQUEST_KEY]
      if (payload?.code == 1000 || result?.code == 1000) throw new QQMusicAuthError()
      if (payload?.code !== 0 || result?.code !== 0 || !result?.data) throw new Error(LIKED_SONGS_ERROR)
      return result.data
    } catch (error) {
      if (error instanceof PlatformRuntimeNotConfiguredError) throw error
      if ((error as Error | null)?.name == 'QQMusicAuthError') throw error
      throw new Error(LIKED_SONGS_ERROR)
    } finally {
      clearTimeoutImpl(timer)
    }
  }

  const getLikedPage = async(page: number) => {
    const data = await request('music.srfDissInfo.DissInfo', 'CgiGetDiss', {
      disstid: 0,
      dirid: LIKED_DIRID,
      tag: 1,
      song_begin: page * PAGE_SIZE,
      song_num: PAGE_SIZE,
      userinfo: 1,
      orderlist: 1,
      enc_host_uin: '',
    })
    const songlist: unknown = data.songlist ?? []
    if (!Array.isArray(songlist)) throw new Error(LIKED_SONGS_ERROR)
    return { songlist: songlist as unknown[], hasmore: Number(data.hasmore) == 1, total: Number(data.total_song_num) }
  }

  // "我喜欢"遇到空页且 hasmore 不为 1 时，以下两种情况可以结束：
  // 当前是第一页且没报大于 0 的总数，或已取够最近一次大于 0 的 total_song_num。
  // 其余空页重试一次，仍为空就报错，避免同步拿到残缺列表后把平台上还在的歌当成没了。
  const getLikedSongs = async(): Promise<MusicInfoTx[]> => {
    const rows: unknown[] = []
    let knownTotal = 0
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new Error(LIKED_SONGS_ERROR)
      let result = await getLikedPage(page)
      if (result.total > 0) knownTotal = result.total
      if (!result.songlist.length) {
        const emptyList = page == 0 && !result.hasmore && knownTotal == 0
        const complete = knownTotal > 0 && rows.length >= knownTotal && !result.hasmore
        if (emptyList || complete) break
        result = await getLikedPage(page)
        if (result.total > 0) knownTotal = result.total
        if (!result.songlist.length) throw new Error(LIKED_INCOMPLETE_ERROR)
      }
      rows.push(...result.songlist)
      if (!result.hasmore) break
    }
    return normalizeQQMusicTracks(rows)
  }

  // 参数只能有 mids 和 types，多带字段服务端会返回 103901
  const resolveSongIds = async(mids: string[]): Promise<Map<string, { songId: number, songType: number }>> => {
    const unique = [...new Set(mids.filter(Boolean))]
    const resolved = new Map<string, { songId: number, songType: number }>()
    for (let start = 0; start < unique.length; start += RESOLVE_CHUNK) {
      const chunk = unique.slice(start, start + RESOLVE_CHUNK)
      const data = await request('music.trackInfo.UniformRuleCtrl', 'CgiGetTrackInfo', {
        mids: chunk,
        types: chunk.map(() => 0),
      })
      if (!Array.isArray(data.tracks)) throw new Error(LIKED_SONGS_ERROR)
      for (const track of data.tracks) {
        const mid: string = typeof track?.mid == 'string' ? track.mid : ''
        const songId = positiveId(track?.id)
        if (!mid || !songId || resolved.has(mid)) continue
        resolved.set(mid, { songId, songType: Number.isInteger(track?.type) ? track.type : 0 })
      }
    }
    return resolved
  }

  return { getLikedSongs, resolveSongIds }
}
