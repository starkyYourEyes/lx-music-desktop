// 由 lx-platform-api 同步生成，请勿手改。到 lx-platform-api 仓库修改后运行 npm run sync。
import { splitSetCookie } from './cookie'
import { PlatformRequestError } from './errors'

export interface HttpResponse { status: number, text: string, setCookie: string[] }

const responseCookies = (headers: Headers): string[] => {
  const { getSetCookie } = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof getSetCookie === 'function') {
    const entries = getSetCookie.call(headers)
    if (Array.isArray(entries) && entries.length) return entries
  }
  const value = headers.get('set-cookie')
  return value ? splitSetCookie(value) : []
}

export const requestText = async({
  fetchImpl = fetch, url, method, headers, body, timeoutMs = 15000,
  setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout,
}: {
  fetchImpl?: typeof fetch
  url: string
  method?: string
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
  setTimeoutImpl?: typeof setTimeout
  clearTimeoutImpl?: typeof clearTimeout
}): Promise<HttpResponse> => {
  const controller = new AbortController()
  const request = async() => {
    const response = await fetchImpl(url, { method, headers, body, credentials: 'omit', signal: controller.signal })
    const text = await response.text()
    return { status: response.status, text, setCookie: responseCookies(response.headers) }
  }

  // 有的宿主收到响应头后不再响应 abort，超时需覆盖整个正文读取过程。
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeoutImpl(() => {
      controller.abort()
      reject()
    }, timeoutMs)
  })
  try {
    return await Promise.race([request(), timeout])
  } catch {
    if (controller.signal.aborted) throw new PlatformRequestError('timeout', 'Request timed out')
    throw new PlatformRequestError('network', 'Network request failed')
  } finally {
    if (timer != null) clearTimeoutImpl(timer)
  }
}
