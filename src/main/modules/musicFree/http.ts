import { lookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createInflate } from 'node:zlib'
import ipaddr from 'ipaddr.js'
import type { Http } from './sandbox'

const maxBytes = 2 * 1024 * 1024

// Stored only in the MF worker. A plugin cannot add entries via its request config.
const proxyHosts = new Set<string>()
export const configureProxyHosts = (input: string) => {
  proxyHosts.clear()
  if (typeof input != 'string') return
  for (const host of input.slice(0, 2048).toLowerCase().split(/[\s,，]+/)) {
    if (host.length > 253 || !/^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(host)) continue
    if (/\.(?:local|localhost|internal|lan|home|arpa)$/.test(host)) continue
    proxyHosts.add(host)
  }
}

const checkAddress = (url: URL, host: string, address: string) => {
  if (ipaddr.process(address).range() == 'unicast') return
  // Fake-IP DNS maps names to the benchmarking range. Never accept IP literals,
  // cleartext, arbitrary ports, wildcard domains or private addresses through this exception.
  if (/^198\.(?:18|19)\./.test(address) && !isIP(host) && url.protocol == 'https:' && !url.port) {
    if (proxyHosts.has(host)) return
    throw new Error('MF: Fake-IP DNS — ' + host)
  }
  throw new Error('MF: private network denied')
}

async function * limited(input: AsyncIterable<Buffer>, limit: number) {
  let size = 0
  for await (const chunk of input) {
    size += chunk.length
    if (size > limit) throw new Error('MF: response too large')
    yield chunk
  }
}

const readBody = async(response: http.IncomingMessage, binary: boolean) => {
  // Cap wire bytes and decoded bytes independently, including during inflation.
  const limit = binary ? 1024 * 1024 : maxBytes
  const collect = async(source: AsyncIterable<Buffer>) => {
    const parts: Buffer[] = []
    for await (const part of limited(source, limit)) parts.push(part)
    return Buffer.concat(parts).toString(binary ? 'base64' : 'utf8')
  }
  const encoding = response.headers['content-encoding']?.toLowerCase().trim()
  if (encoding == 'gzip' || encoding == 'x-gzip' || encoding == 'deflate') {
    const decoder = encoding == 'deflate' ? createInflate() : createGunzip()
    return pipeline(limited(response, maxBytes), decoder, collect)
  }
  return collect(response)
}

// Resolve once and pin the checked address, including for redirects. Never share Electron cookies.
export const fetchText = async(
  url: URL,
  signal: AbortSignal,
  method = 'GET',
  headers: Record<string, string> = {},
  body?: string,
  redirects = 3,
  binary = false,
): Promise<{ status: number, text: string, headers: http.IncomingHttpHeaders }> => {
  if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) throw new Error('MF: invalid URL')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const { address, family } = await lookup(host)
  checkAddress(url, host, address)
  const transport = url.protocol == 'https:' ? https : http
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const req = transport.request(url, {
      method,
      headers,
      signal,
      agent: false,
      family,
      lookup: (_host, _opts, cb) => { cb(null, address, family) },
    }, resolve)
    req.on('error', reject)
    req.end(body)
  })
  const status = response.statusCode ?? 0
  if (status >= 300 && status < 400 && response.headers.location) {
    response.destroy()
    if (!redirects || method != 'GET') throw new Error('MF: redirect denied')
    const next = new URL(response.headers.location, url)
    if (next.protocol == 'http:' && url.protocol == 'https:') throw new Error('MF: insecure redirect')
    return fetchText(next, signal, method, next.origin == url.origin ? headers : {}, undefined, redirects - 1, binary)
  }
  return { status, text: await readBody(response, binary), headers: response.headers }
}

export const request: Http = async(config, signal) => {
  const path = String(config.url)
  const url = config.baseURL && !/^(?:[a-z][\w+.-]*:)?\/\//i.test(path)
    ? new URL(String(config.baseURL).replace(/\/+$/, '') + '/' + path.replace(/^\/+/, ''))
    : new URL(path, config.baseURL)
  if (typeof config.params == 'string') {
    if (config.params) url.search += (url.search ? '&' : '?') + config.params
  } else {
    for (const [key, value] of Object.entries(config.params ?? {})) {
      if (value != null) url.searchParams.append(key, String(value))
    }
  }
  const method = String(config.method ?? 'get').toUpperCase()
  if (method != 'GET' && method != 'POST') throw new Error('MF: unsupported HTTP method')
  const headers: Record<string, string> = Object.create(null)
  for (const [key, value] of Object.entries(config.headers ?? {})) {
    if (method == 'POST' && key.toLowerCase() == 'wua' && url.origin == 'https://search-api.yinyuetai.com' && url.pathname == '/search/get_search_result.json') {
      headers.wua = String(value)
    }
    if (/^(?:accept|accept-language|content-type|referer|origin|cookie|authorization|user-agent|x-[\w-]+)$/i.test(key)) {
      headers[key.toLowerCase()] = String(value)
    }
  }
  let body
  if (method == 'POST' && config.data != null) {
    if (typeof config.data == 'string') body = config.data
    else if (headers['content-type']?.toLowerCase().startsWith('application/x-www-form-urlencoded')) {
      body = new URLSearchParams(config.data).toString()
    } else {
      body = JSON.stringify(config.data)
      headers['content-type'] ??= 'application/json'
    }
  }
  if (Number.isInteger(config.timeout) && config.timeout > 0 && config.timeout < 12000) {
    signal = AbortSignal.any([signal, AbortSignal.timeout(config.timeout)])
  }
  const binary = config.responseType == 'arraybuffer'
  const response = await fetchText(url, signal, method, headers, body, 3, binary)
  let data = response.text
  if (!binary && config.responseType != 'text') {
    try { data = JSON.parse(data) } catch {}
  }
  return { data, status: response.status, headers: response.headers }
}
