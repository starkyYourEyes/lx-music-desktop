// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { requestText } from '../http'
import {
  createNeteaseEapiCookie, createNeteaseEapiHeader, createNeteaseRequestCookie, decodeNeteaseCookie,
} from './cookie'
import { eapi as encryptEapi, weapi as encryptWeapi } from './crypto'
import type { NeteaseDevice } from './device'

export const NETEASE_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/3.0.18.203152'

export interface NeteaseResponse { status: number, body: any, setCookie: string[] }
export interface NeteaseRequestOptions { timeoutMs?: number }

export interface NeteaseClient {
  weapi(path: string, data: Record<string, unknown>, cookie?: string, options?: NeteaseRequestOptions): Promise<NeteaseResponse>
  eapi(path: string, data: Record<string, unknown>, cookie?: string, options?: NeteaseRequestOptions): Promise<NeteaseResponse>
  api(path: string, data: Record<string, unknown>, cookie?: string, options?: NeteaseRequestOptions): Promise<NeteaseResponse>
}

export interface NeteaseClientOptions {
  fetchImpl?: typeof fetch
  getDevice: () => NeteaseDevice | Promise<NeteaseDevice>
  timeoutMs?: number
  setTimeoutImpl?: typeof setTimeout
  clearTimeoutImpl?: typeof clearTimeout
}

const origin = 'https://music.163.com'
const webHeaders = (cookie: string) => ({ Cookie: cookie, Referer: `${origin}/`, origin })

const encodeForm = (data: Record<string, unknown>): string => Object.entries(data)
  .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`)
  .join('&')

const parseBody = (text: string) => {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export const createNeteaseClient = ({ getDevice, ...httpOptions }: NeteaseClientOptions): NeteaseClient => {
  const post = async(
    url: string, headers: Record<string, string>, form: Record<string, unknown>, options?: NeteaseRequestOptions,
  ): Promise<NeteaseResponse> => {
    const { status, text, setCookie } = await requestText({
      ...httpOptions,
      timeoutMs: options?.timeoutMs ?? httpOptions.timeoutMs,
      url,
      method: 'POST',
      headers: {
        Accept: 'application/json',
        ...headers,
        'User-Agent': NETEASE_USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: encodeForm(form),
    })
    return { status, body: parseBody(text), setCookie }
  }

  return {
    async weapi(path, data, cookie = '', options) {
      const { nuid, nmtid } = await getDevice()
      const requestCookie = createNeteaseRequestCookie(cookie, { uri: path, nuid, nmtid })
      const form = encryptWeapi({ csrf_token: decodeNeteaseCookie(cookie).get('__csrf') ?? '', ...data })
      return post(`${origin}${path}`, webHeaders(requestCookie), form, options)
    },
    async eapi(path, data, cookie = '', options) {
      const apiPath = path.startsWith('/api/') ? path : `/api/${path.replace(/^\/+/, '')}`
      const { deviceId } = await getDevice()
      const header = createNeteaseEapiHeader({ deviceId, cookie: decodeNeteaseCookie(cookie) })
      // 直接覆盖同名键会保留它原来的位置，先去掉才能保证 header 排在最后。
      const { header: _ignored, ...fields } = data
      const form = encryptEapi(apiPath, { ...fields, header })
      const url = `https://interface.music.163.com/eapi/${apiPath.slice(5)}`
      return post(url, { Cookie: createNeteaseEapiCookie(header) }, form, options)
    },
    async api(path, data, cookie = '', options) {
      return post(`${origin}${path}`, webHeaders(cookie), data, options)
    },
  }
}
