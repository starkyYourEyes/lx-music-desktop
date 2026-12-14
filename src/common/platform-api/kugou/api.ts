// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import type { KugouDevice } from './device'
import { kugouRsaEncrypt, signKugouAndroid, signKugouParamsKey, signKugouWeb } from './sign'

export const KUGOU_REQUEST_FAILED_MESSAGE = 'KuGou HTTPS request failed'

export interface KugouResponse { status: number, body: any, cookie: string[] }
export interface KugouApiOptions {
  fetchImpl?: typeof fetch
  getDevice: () => KugouDevice | Promise<KugouDevice>
  timeoutMs?: number
  setTimeoutImpl?: typeof setTimeout
  clearTimeoutImpl?: typeof clearTimeout
}

type Params = Record<string, any>
type Cookie = string | Params
interface Endpoint {
  path: string
  web?: boolean
  query?: Params
  data?: Params
  router?: string
  tid?: string
}
interface RequestContext {
  cookie: Record<string, string>
  device: KugouDevice
  now: number
  clienttime: number
}

// 接口及签名参数来自 MakcRe/KuGouMusicApi 2934a32，许可见仓库或副本根目录的 LICENSE-kugou.md。
const appid = 1005
const clientver = 20489
const loginPage = 'https://h5.kugou.com/apps/loginQRCode/html/index.html'
export const kugouLoginQrUrl = (key: string): string => `${loginPage}?qrcode=${encodeURIComponent(key)}`

const parseCookie = (value?: Cookie): Record<string, string> => {
  if (value && typeof value == 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.trim(), String(item)]))
  }
  const result: Record<string, string> = {}
  for (const part of (value ?? '').split(';')) {
    const split = part.indexOf('=')
    if (split > 0) result[part.slice(0, split).trim()] = part.slice(split + 1).trim()
  }
  return result
}

const responseCookies = (headers?: Headers): string[] => {
  if (!headers) return []
  const { getSetCookie } = headers as Headers & { getSetCookie?: () => string[] }
  const values = typeof getSetCookie == 'function' ? getSetCookie.call(headers) : [headers.get?.('set-cookie') ?? '']
  return values.map(value => value.split(';', 1)[0].trim()).filter(Boolean)
}

export const createKugouApiClient = ({
  fetchImpl = fetch, getDevice, timeoutMs = 15000,
  setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout,
}: KugouApiOptions) => {
  const send = async(url: URL, headers: Record<string, string>, body: string): Promise<KugouResponse> => {
    const controller = new AbortController()
    const request = async() => {
      const response = await fetchImpl(url.toString(), {
        method: body ? 'POST' : 'GET', headers, ...(body ? { body } : {}),
        redirect: 'error', signal: controller.signal,
      })
      const raw = await response.text()
      let parsed: any = raw
      try { parsed = JSON.parse(raw) } catch {}
      return { status: response.status, body: parsed, cookie: responseCookies(response.headers) }
    }
    // 部分宿主在收到响应头后不再传递取消信号，读取正文也必须受超时限制。
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeoutImpl(() => {
        controller.abort()
        reject(new Error(KUGOU_REQUEST_FAILED_MESSAGE))
      }, timeoutMs)
    })
    try {
      return await Promise.race([request(), timeout])
    } catch {
      throw new Error(KUGOU_REQUEST_FAILED_MESSAGE)
    } finally {
      if (timer != null) clearTimeoutImpl(timer)
    }
  }

  const call = async(value: Cookie | undefined, build: (context: RequestContext) => Endpoint): Promise<KugouResponse> => {
    const device = await getDevice()
    const cookie = parseCookie(value)
    const now = Date.now()
    const clienttime = Math.floor(now / 1000)
    const endpoint = build({ cookie, device, now, clienttime })
    const url = new URL(endpoint.path, endpoint.web ? 'https://login-user.kugou.com' : 'https://gateway.kugou.com')
    if (url.protocol != 'https:') throw new Error('KuGou API requests require HTTPS')

    const dfid = String(cookie.dfid || '-')
    const params: Params = {
      dfid, mid: device.mid, uuid: '-', appid, clientver, clienttime,
      ...(cookie.token ? { token: cookie.token } : {}),
      ...(cookie.userid ? { userid: cookie.userid } : {}),
      ...endpoint.query,
    }
    const body = endpoint.data ? JSON.stringify(endpoint.data) : ''
    params.signature = endpoint.web ? signKugouWeb(params, body) : signKugouAndroid(params, body)
    for (const [key, value] of Object.entries(params)) {
      if (value != null) url.searchParams.set(key, String(value))
    }
    const headers: Record<string, string> = {
      'User-Agent': 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi',
      dfid, mid: device.mid, clienttime: String(clienttime),
      'kg-rc': '1', 'kg-thash': '5d816a0', 'kg-rec': '1', 'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
    }
    if (body) headers['Content-Type'] = 'application/json'
    if (endpoint.router) headers['x-router'] = endpoint.router
    if (endpoint.tid) headers['kg-tid'] = endpoint.tid
    return send(url, headers, body)
  }

  return {
    loginQrKey: (params: Params = {}) => call(params.cookie, () => ({
      path: '/v2/qrcode', web: true,
      query: { appid: 1001, type: 1, plat: 4, qrcode_txt: `${loginPage}?appid=${appid}&`, srcappid: 2919 },
    })),
    loginQrCheck: (params: Params) => call(params.cookie, ({ device }) => ({
      path: '/v2/get_userinfo_qrcode', web: true,
      query: { plat: 4, appid, srcappid: 2919, qrcode: params.key, dev: device.dev },
    })),
    userInfo: (params: Params = {}) => call(params.cookie, ({ cookie, clienttime }) => ({
      path: '/v3/get_my_info', router: 'usercenter.kugou.com', query: { plat: 1 },
      data: {
        visit_time: clienttime, usertype: 1,
        p: kugouRsaEncrypt(JSON.stringify({ token: params.token || cookie.token || '', clienttime })).toUpperCase(),
        userid: Number(params.userid || cookie.userid || 0),
      },
    })),
    userPlaylist: (params: Params = {}) => call(params.cookie, ({ cookie }) => {
      const userid = cookie.userid || params.userid || 0
      const token = cookie.token || params.token || ''
      return {
        path: '/v7/get_all_list', router: 'cloudlist.service.kugou.com',
        query: { plat: 1, userid: Number(userid), token },
        data: { userid, token, total_ver: 979, type: 2, page: params.page || 1, pagesize: params.pagesize || 100 },
      }
    }),
    topPlaylist: (params: Params = {}) => call(params.cookie, ({ cookie, device, now }) => {
      // 这里按上游四舍五入，查询参数的 clienttime 仍向下取整。
      const time = (now / 1000).toFixed(0)
      return {
        path: '/v2/special_recommend', router: 'specialrec.service.kugou.com',
        data: {
          appid, mid: device.mid, clientver, platform: 'android', clienttime: time,
          userid: params.userid || cookie.userid || 0,
          module_id: 1, page: params.page || 1, pagesize: params.pagesize || 30, key: signKugouParamsKey(time),
          special_recommend: { withtag: 1, withsong: 1, sort: 1, ugc: 1, is_selected: 0, withrecommend: 1, area_code: 1, categoryid: 0 },
          req_multi: 1, retrun_min: 5, return_special_falg: 1,
        },
      }
    }),
    rankList: (params: Params = {}) => call(params.cookie, () => ({
      path: '/ocean/v6/rank/list', query: { plat: 2, withsong: 1, parentid: 0 },
    })),
    playlistTracks: (params: Params) => call(params.cookie, () => ({
      path: '/pubsongs/v2/get_other_list_file_nofilt',
      query: {
        area_code: 1, begin_idx: (Number(params.page || 1) - 1) * 100, plat: 1, type: 1, mode: 1, personal_switch: 1,
        extend_fields: 'abtags,hot_cmt,popularization', pagesize: 100, global_collection_id: params.id,
      },
    })),
    rankAudio: (params: Params) => call(params.cookie, () => ({
      path: '/openapi/kmr/v2/rank/audio', tid: '369',
      data: {
        show_portrait_mv: 1, show_type_total: 1, filter_original_remarks: 1, area_code: 1,
        pagesize: params.pagesize || 30, rank_cid: 0, type: 1, page: params.page || 1, rank_id: params.rankid,
      },
    })),
    recommendSongs: (params: Params = {}) => call(params.cookie, ({ cookie }) => ({
      path: '/everyday_song_recommend', router: 'everydayrec.service.kugou.com',
      data: { platform: 'android', userid: params.userid || cookie.userid || '0' },
    })),
    everydayStyleRecommend: (params: Params = {}) => call(params.cookie, () => ({
      path: '/everydayrec.service/everyday_style_recommend', query: { tagids: params.tagids ?? '' }, data: {},
    })),
    fmRecommend: (params: Params = {}) => call(params.cookie, ({ device, now }) => ({
      path: '/v1/rcmd_list', router: 'fm.service.kugou.com',
      data: {
        appid, clientver, clienttime: now, mid: device.mid, key: signKugouParamsKey(now),
        rcmdsongcount: 1, level: 0, area_code: 1, get_tracker: 1, uid: 0,
      },
    })),
    fmSongs: (params: Params) => call(params.cookie, ({ cookie, device, now }) => ({
      path: '/v1/app_song_list_offset', router: 'fm.service.kugou.com',
      data: {
        appid, area_code: 1, clienttime: now, clientver,
        data: String(params.fmid || '').split(',').map(fmid => ({
          fmid, fmtype: params.type || 2, offset: params.offset ?? -1, size: params.size || 20, singername: '',
        })),
        get_tracker: 1, key: signKugouParamsKey(now), mid: device.mid, uid: cookie.userid || params.userid,
      },
    })),
  }
}

export type KugouApi = ReturnType<typeof createKugouApiClient>
