import type { Media } from '@common/musicFree'
import { HEADER_BYTES } from '@common/utils/audioHeader'

// Chromium classifies the renderer's bounded fetch as XHR rather than media.
const isHeaderProbe = (headers: Record<string, string>) => {
  const accept = headers.Accept ?? headers.accept
  const range = /^bytes=(\d+)-(\d+)$/.exec(headers.Range ?? headers.range ?? '')
  return accept == 'audio/*' && range != null && Number(range[2]) - Number(range[1]) == HEADER_BYTES - 1
}

// Keep only recent streams (current track, transition and preload). Never send headers to redirects.
export const createMediaHeaders = () => {
  const streams = new Map<string, Record<string, string>>()
  let owner: number | undefined
  let webRequest: Electron.WebRequest | undefined
  const clear = () => {
    streams.clear()
    webRequest?.onBeforeSendHeaders(null)
    webRequest = undefined
    owner = undefined
  }
  const set = (contents: Electron.WebContents, { url, headers }: Media) => {
    if (owner != null && owner != contents.id) clear()
    const key = url.split('#')[0]
    streams.delete(key)
    if (!headers) {
      if (!streams.size) clear()
      return
    }
    streams.set(key, headers)
    if (streams.size > 3) streams.delete(streams.keys().next().value!)
    if (webRequest) return
    owner = contents.id
    webRequest = contents.session.webRequest
    webRequest.onBeforeSendHeaders({ urls: ['https://*/*', 'http://*/*'], types: ['media', 'xhr'] }, (details, done) => {
      const entry = details.webContentsId == owner ? streams.get(details.url) : undefined
      if (!entry || (details.resourceType == 'xhr' && !isHeaderProbe(details.requestHeaders))) {
        done({})
        return
      }
      const requestHeaders = details.requestHeaders
      for (const key of Object.keys(requestHeaders)) {
        if (Object.keys(entry).some(name => name.toLowerCase() == key.toLowerCase())) Reflect.deleteProperty(requestHeaders, key)
      }
      done({ requestHeaders: { ...requestHeaders, ...entry } })
    })
  }
  return { set, clear }
}
