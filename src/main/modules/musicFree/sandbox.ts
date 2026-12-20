import compatSource from './compat.js?mfSource'
import bufferSource from 'buffer/index.js?mfSource'
import cheerioSource from 'cheerio/slim?mfSource'
import dayjsSource from 'dayjs?mfSource'
import heSource from 'he?mfSource'
import bigIntegerSource from 'big-integer/BigInteger.min.js?mfSource'
import qsSource from 'qs/dist/qs.js?mfSource'
import cryptoSource from 'crypto-js/crypto-js.js?mfSource'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import { newQuickJSWASMModuleFromVariant, type QuickJSDeferredPromise, type QuickJSHandle } from 'quickjs-emscripten-core'

export interface Invocation {
  method: 'probe' | 'search' | 'getAlbumInfo' | 'getMediaSource' | 'getLyric' | 'importMusicSheet'
  | 'getTopLists' | 'getTopListDetail' | 'getRecommendSheetTags' | 'getRecommendSheetsByTag' | 'getMusicSheetInfo'
  args?: unknown[]
}

export type Http = (config: Record<string, any>, signal: AbortSignal) => Promise<unknown>

const libraries = new Map([
  ['buffer', bufferSource],
  ['crypto-js', cryptoSource],
  ['cheerio', cheerioSource],
  ['dayjs', dayjsSource],
  ['he', heSource],
  ['big-integer', bigIntegerSource],
  ['qs', qsSource],
])

const engine = newQuickJSWASMModuleFromVariant(variant)

// All code in this string runs inside QuickJS. No Node objects or host require cross the boundary.
const bootstrap = `
const __platform = ${JSON.stringify(process.platform)}
const console = { log() {}, info() {}, warn() {}, error() {}, debug() {} }
// The browser build of htmlparser2 decodes its entity table via atob.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function atob(input) {
  let value = 0, bits = 0, result = ''
  for (const char of String(input).replace(/\\s/g, '').replace(/=+$/, '')) {
    const index = alphabet.indexOf(char)
    if (index < 0) throw new Error('Invalid base64')
    value = (value << 6) | index
    bits += 6
    if (bits >= 8) {
      bits -= 8
      result += String.fromCharCode((value >>> bits) & 255)
    }
  }
  if (bits === 6) throw new Error('Invalid base64')
  return result
}
function interceptors() {
  const handlers = []
  return {
    handlers,
    use: (fulfilled, rejected) => handlers.push({ fulfilled, rejected }) - 1,
    eject: id => { delete handlers[id] },
    clear: () => { handlers.length = 0 }
  }
}
let httpRequests = 0
let invoking = false
function makeClient(defaults = {}) {
  const hooks = { request: interceptors(), response: interceptors() }
  const dispatch = async options => {
    const config = { ...options }
    if (options.data instanceof URLSearchParams) {
      config.data = options.data.toString()
      if (!Object.keys(options.headers).some(key => key.toLowerCase() === 'content-type')) {
        config.headers = { ...options.headers, 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' }
      }
    }
    const serialize = options.paramsSerializer?.serialize ?? options.paramsSerializer
    if (typeof serialize === 'function') config.params = serialize(options.params)
    else if (options.params instanceof URLSearchParams) config.params = options.params.toString()
    httpRequests++
    const response = JSON.parse(await __http(JSON.stringify(config)))
    if (config.responseType === 'arraybuffer') response.data = Buffer.from(response.data, 'base64').buffer
    response.config = options
    const valid = options.validateStatus
    if (valid ? !valid(response.status) : valid !== null && response.status >= 400) {
      throw Object.assign(new Error('HTTP ' + response.status), { response, config: options, isAxiosError: true })
    }
    return response
  }
  const request = (url, config) => {
    const options = typeof url === 'string' ? { ...config, url } : url
    // Suno 0.0.0 invokes its demo playlist at module scope on every call.
    if (!invoking && options.url === 'https://studio-api.suno.ai/api/playlist/1ac7823f-8faf-474f-b14c-e4f7c7bb373f/?page=0') {
      return Promise.reject(new Error('MF: ignored example request'))
    }
    const headers = { ...defaults.headers, ...options.headers }
    const params = options.params instanceof URLSearchParams ? options.params : { ...defaults.params, ...options.params }
    let task = Promise.resolve({ method: 'get', ...defaults, ...options, headers, params })
    hooks.request.handlers.slice().reverse().forEach(h => { task = task.then(h.fulfilled, h.rejected) })
    task = task.then(dispatch)
    hooks.response.handlers.forEach(h => { task = task.then(h.fulfilled, h.rejected) })
    return task
  }
  request.get = (url, options) => request(url, { ...options, method: 'GET' })
  request.post = (url, data, options) => request(url, { ...options, method: 'POST', data })
  request.request = request
  request.create = (config = {}) => makeClient({ ...defaults, ...config, headers: { ...defaults.headers, ...config.headers } })
  request.default = request
  request.defaults = defaults
  request.interceptors = hooks
  request.isAxiosError = error => !!error?.isAxiosError
  return request
}
const axios = makeClient({ headers: {} })
const module = { exports: {} }
const exports = module.exports
const providerCompat = {}
const modules = new Map([['axios', axios]])
const cryptoParts = new Map([
  ['md5', 'MD5'], ['sha1', 'SHA1'], ['sha256', 'SHA256'], ['sha512', 'SHA512'],
  ['hmac-md5', 'HmacMD5'], ['hmac-sha1', 'HmacSHA1'], ['hmac-sha256', 'HmacSHA256'],
  ['aes', 'AES'], ['des', 'DES'], ['tripledes', 'TripleDES'],
  ['enc-base64', 'enc.Base64'], ['enc-utf8', 'enc.Utf8'], ['enc-hex', 'enc.Hex'],
  ['mode-ecb', 'mode.ECB'], ['pad-pkcs7', 'pad.Pkcs7']
])
const require = id => {
  if (typeof id !== 'string') throw new Error('MF: invalid module')
  if (id.startsWith('crypto-js/')) {
    const part = cryptoParts.get(id.slice(10))
    if (part) return part.split('.').reduce((obj, key) => obj[key], require('crypto-js'))
  }
  if (modules.has(id)) return modules.get(id)
  const source = __source(id)
  if (!source) throw new Error('MF: unsupported module ' + id)
  const library = (0, eval)(source)
  const value = id === 'cheerio' ? providerCompat.observeCheerio(library) : library
  modules.set(id, value)
  return value
}
${compatSource}
const unwrap = result => result?.data ?? result
function mediaFrom(value) {
  const media = unwrap(value)
  if (typeof media === 'string') return { url: media }
  return { url: media?.url, quality: media?.quality, headers: media?.headers ?? media?.requestHeaders }
}
async function resolveTrack(plugin, item, tier, { allowDetail = true, allowStandard = false } = {}) {
  const fromTrack = song => {
    const entry = mediaFrom(song.qualities?.[tier])
    return entry.url ? entry : mediaFrom(song)
  }
  const resolve = async song => {
    if (typeof plugin.getMediaSource !== 'function') return fromTrack(song)
    const before = httpRequests
    const result = await plugin.getMediaSource(song, tier)
    // Some MusicFree plugins immediately return nothing for any tier but standard.
    // Reuse this context only if low did not already make a network request.
    const media = mediaFrom(result)
    const empty = result == null || (typeof result === 'object' && 'url' in result && !media.url)
    if (allowStandard && tier === 'low' && empty && before === httpRequests) {
      return mediaFrom(await plugin.getMediaSource(song, 'standard'))
    }
    return media
  }
  if (!allowDetail || typeof plugin.getMusicInfo !== 'function') return resolve(item)
  try {
    const media = await resolve(item)
    if (media.url) return media
  } catch {}
  const info = unwrap(await plugin.getMusicInfo(item))
  if (!info || typeof info !== 'object') return {}
  const detail = { ...item, ...info, id: item.id }
  const direct = fromTrack(detail)
  // Forward only to the current resolution, never to a stored playlist or another request.
  if (direct.url) return { ...direct, detail }
  try { return { ...await resolve(detail), detail } } catch { return { detail } }
}
async function lyricsFrom(value) {
  const lyrics = unwrap(value)
  const raw = typeof lyrics === 'string' ? lyrics : lyrics?.rawLrc ?? lyrics?.lyric ?? lyrics?.lrc ?? lyrics?.url
  const read = async text => {
    if (typeof text !== 'string') return ''
    if (!/^https?:\\/\\//i.test(text)) return text
    const response = await fetch(text)
    return response.ok ? response.text() : ''
  }
  const translation = lyrics?.translation ?? lyrics?.tlyric ?? lyrics?.trans
  return { rawLrc: await read(raw), translation: await read(translation).catch(() => '') }
}
async function invoke(method, args) {
  const plugin = module.exports.default || module.exports
  const has = name => typeof plugin[name] === 'function'
  const types = Array.isArray(plugin.supportedSearchType) ? plugin.supportedSearchType : []
  const album = types.includes('album') && has('getAlbumInfo')
  const lyric = types.includes('lyric') && has('getLyric')
  if (method === 'probe') return JSON.stringify({
    platform: plugin.platform, version: plugin.version, author: plugin.author, sourceUrl: plugin.srcUrl,
    search: has('search'),
    albumSearch: album && (types.includes('music') || lyric),
    lyricSearch: lyric && (types.includes('music') || album),
    charts: has('getTopLists') && has('getTopListDetail'),
    categories: has('getRecommendSheetTags') && has('getRecommendSheetsByTag') && has('getMusicSheetInfo'),
    lyric: has('getLyric'), importSheet: has('importMusicSheet')
  })
  invoking = true
  providerCompat.prepare(plugin, method)
  if (method === 'search' && types.length && (!types.includes('music') || args[2] !== 'music')) {
    const kind = args[2] !== 'album' && lyric ? 'lyric' : album ? 'album' : null
    if (kind) return JSON.stringify({ kind, page: await providerCompat.pluginPage(plugin, method, [args[0], args[1], kind]) })
  }
  if (method === 'getTopLists' || method === 'getRecommendSheetTags') {
    return JSON.stringify(providerCompat.groups(await providerCompat.pluginPage(plugin, method, args), method === 'getRecommendSheetTags'))
  }
  if (['getAlbumInfo', 'getTopListDetail', 'getRecommendSheetsByTag', 'getMusicSheetInfo'].includes(method)) {
    args[0].platform ??= plugin.platform
    if (!has(method)) throw new Error('MF: unsupported method ' + method)
    return JSON.stringify(await providerCompat.pluginPage(plugin, method, args))
  }
  if (method === 'search' && ((plugin.platform === '快手' && plugin.version === '0.0.2') ||
    (plugin.platform === '音悦台' && plugin.version === '0.0.1'))) {
    return JSON.stringify(await providerCompat.videoSearch(plugin, args))
  }
  // Udio 0.0.0 interpolates the query into a JSON string without escaping it.
  if (method === 'search' && plugin.platform === 'udio' && plugin.version === '0.0.0') args[0] = JSON.stringify(args[0]).slice(1, -1)
  if (method === 'getMediaSource' || method === 'getLyric') {
    const [item, tier, options] = args
    item.platform ??= plugin.platform
    if (method === 'getMediaSource') {
      if (plugin.platform === '好听轻音乐' && plugin.version === '0.1.2' && /^gedan-\\d{1,16}$/.test(item.id)) {
        return JSON.stringify(await providerCompat.gedanMedia(item.id.slice(6)))
      }
      return JSON.stringify(await resolveTrack(plugin, item, tier, options))
    }
    const result = has(method) ? await plugin.getLyric(item) : null
    const embedded = typeof item.lyric === 'object' ? item.lyric : { rawLrc: item.rawLrc ?? item.lyric ?? item.lrc, translation: item.translation }
    return JSON.stringify(await lyricsFrom(result ?? embedded))
  }
  if (!has(method)) throw new Error('MF: unsupported method ' + method)
  return JSON.stringify(await plugin[method](...args) ?? null)
}
`

export const execute = async(code: string, call: Invocation, request: Http, timeout = 12000) => {
  const vm = (await engine).newContext()
  const deadline = Date.now() + timeout
  const controller = new AbortController()
  const pending = new Map<QuickJSDeferredPromise, Promise<void>>()
  let count = 0
  vm.runtime.setMemoryLimit(16 * 1024 * 1024)
  vm.runtime.setMaxStackSize(512 * 1024)
  vm.runtime.setInterruptHandler(() => Date.now() >= deadline)
  const expose = (name: string, fn: (arg: QuickJSHandle) => QuickJSHandle) => {
    vm.newFunction(name, fn).consume(handle => { vm.setProp(vm.global, name, handle) })
  }
  try {
    expose('__source', arg => {
      const source = libraries.get(vm.getString(arg))
      return vm.newString(source
        ? '(function(){var module={exports:{}};var exports=module.exports;\n' + source + '\nreturn module.exports})()'
        : '')
    })
    // URL parsing is pure and bounded. Return strings, never host objects or network handles.
    expose('__parseURL', arg => {
      const input = vm.getString(arg)
      if (input.length > 16384) throw new Error('MF: URL too long')
      const args = JSON.parse(input)
      if (args.length === 1) return vm.newString(JSON.stringify([...new URLSearchParams(args[0])]))
      const url = new URL(args[0], args[1] ?? undefined)
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('MF: invalid URL')
      const { origin, host, hostname, protocol, port, pathname, search, hash } = url
      return vm.newString(JSON.stringify({ origin, host, hostname, protocol, port, pathname, search, hash }))
    })
    expose('__http', arg => {
      if (call.method == 'probe' || ++count > 24 || pending.size >= 4) throw new Error('MF: request limit')
      const input = vm.getString(arg)
      if (input.length > 131072) throw new Error('MF: request too large')
      const config = JSON.parse(input)
      const promise = vm.newPromise()
      const task = Promise.resolve().then(async() => request(config, controller.signal)).then(result => {
        if (promise.alive) vm.newString(JSON.stringify(result)).consume(value => { promise.resolve(value) })
      }).catch(err => {
        if (promise.alive) vm.newError(String(err)).consume(value => { promise.reject(value) })
      }).finally(() => {
        pending.delete(promise)
        promise.dispose()
      })
      pending.set(promise, task)
      return promise.handle.dup()
    })
    const run = (source: string) => vm.unwrapResult(vm.evalCode(source))
    run(bootstrap).dispose()
    run(`(function(module, exports, require){\n${code}\n})(module, exports, require)`).dispose()
    const result = run(`invoke(${JSON.stringify(call.method)}, JSON.parse(${JSON.stringify(JSON.stringify(call.args ?? []))}))`)
    try {
      while (Date.now() < deadline) {
        vm.unwrapResult(vm.runtime.executePendingJobs(128))
        const state = vm.getPromiseState(result)
        if (state.type != 'pending') {
          const json = vm.unwrapResult(state).consume(handle => vm.getString(handle))
          if (json.length > 2 * 1024 * 1024) throw new Error('MF: result too large')
          return JSON.parse(json)
        }
        if (vm.runtime.hasPendingJob()) continue
        if (!pending.size) throw new Error('MF: unresolved promise')
        await Promise.race(pending.values())
      }
      throw new Error('MF: timeout')
    } finally { result.dispose() }
  } finally {
    controller.abort()
    for (const promise of pending.keys()) promise.dispose()
    vm.dispose()
  }
}
