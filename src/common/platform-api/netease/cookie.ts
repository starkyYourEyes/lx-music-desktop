// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { parseCookie, serializeCookie } from '../cookie'
import { getPlatformRuntime } from '../runtime'

const osver = 'Microsoft-Windows-10-Professional-build-19045-64bit'
const appver = '3.1.17.204416'

const decodeCookieComponent = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export const decodeNeteaseCookie = (cookie: string): Map<string, string> => {
  const data = new Map<string, string>()
  for (const [name, value] of parseCookie(cookie)) {
    data.set(decodeCookieComponent(name), decodeCookieComponent(value))
  }
  return data
}

export const createNeteaseRequestCookie = (cookie: string, rawOptions: {
  uri: string, nuid: string, nmtid: string, now?: number
}): string => {
  const options = rawOptions ?? {}
  const cookies = parseCookie(cookie)
  const nuid = cookies.get('_ntes_nuid') || String(options.nuid ?? '')
  const now = Math.floor(Number(options.now ?? Date.now()) || Date.now())
  const fields = [
    ['__remember_me', 'true'],
    ['_ntes_nuid', nuid],
    ['_ntes_nnid', `${nuid},${now}`],
    ['WEVNSM', '1.0.0'],
    ['osver', osver],
    ['os', 'pc'],
    ['channel', 'netease'],
    ['appver', appver],
  ]
  if (!String(options.uri ?? '').includes('login')) fields.push(['NMTID', String(options.nmtid ?? '')])
  for (const [name, value] of fields) {
    if (!cookies.get(name)) cookies.set(name, value)
  }
  return serializeCookie(cookies)
}

export const createNeteaseEapiHeader = (options: {
  deviceId: string, cookie?: Map<string, string>, now?: number, random?: number
}): Record<string, string> => {
  const now = Math.floor(Number(options.now ?? Date.now()) || Date.now())
  const random = Math.floor(Number(options.random ?? getPlatformRuntime().randomInt(1000)) || 0)
  const header: Record<string, string> = {
    osver,
    deviceId: String(options.deviceId ?? ''),
    os: 'pc',
    appver,
    versioncode: '140',
    mobilename: '',
    buildver: String(now).slice(0, 10),
    resolution: '1920x1080',
    __csrf: '',
    channel: 'netease',
    requestId: `${now}_${String(random).padStart(4, '0')}`,
  }
  for (const name of ['__csrf', 'MUSIC_U', 'MUSIC_A']) {
    const value = options.cookie?.get(name)
    if (value) header[name] = value
  }
  return header
}

export const createNeteaseEapiCookie = (header: Record<string, string>): string => {
  return Object.keys(header).map(key => {
    return `${encodeURIComponent(key)}=${encodeURIComponent(header[key] ?? '')}`
  }).join('; ')
}
