import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { PluginInfo, Request, Response, SearchPage } from '@common/musicFree'
import { field, httpUrl, resolveMedia, songsFrom, unavailableSuno } from './adapter'
import { fetchText, request } from './http'
import { listPlugins, maxHeaderBytes, maxPlugins, idPattern } from './library'
import type { Invocation } from './sandbox'

const maxScriptBytes = 2 * 1024 * 1024

const readScript = async(file: string, stored = false) => {
  const stat = await fs.stat(file)
  if (!stat.isFile() || stat.size > maxScriptBytes + (stored ? maxHeaderBytes : 0)) throw new Error('MF: invalid or oversized script')
  return fs.readFile(file, 'utf8')
}

const downloadScript = async(input: string) => {
  const url = new URL(input)
  if (url.protocol != 'https:') throw new Error('MF: HTTPS required')
  const { text, status } = await fetchText(url, AbortSignal.timeout(12000))
  if (status != 200) throw new Error(`MF: HTTP ${status}`)
  return text
}

const tracksFrom = (result: any) => {
  const page = result?.data ?? result
  const items = page?.musicList ?? page?.list ?? page?.songs ?? page
  const isEnd = result?.isEnd ?? page?.isEnd
  const hasMore = result?.hasMore ?? page?.hasMore
  return { items, isEnd: isEnd == null ? hasMore !== true : isEnd !== false }
}

const readTrack = (track: string) => {
  if (typeof track != 'string' || Buffer.byteLength(track) > 8192) throw new Error('MF: invalid track')
  const item = JSON.parse(track)
  if (!item || (typeof item.id != 'string' && !Number.isSafeInteger(item.id))) throw new Error('MF: invalid track')
  return item
}

const validCursor = (value: unknown): value is string | number =>
  typeof value == 'string' ? /^[!-~]{1,128}$/.test(value) : Number.isSafeInteger(value) && Number(value) > 0

const searchPage = (id: string, plugin: PluginInfo, result: any): SearchPage => {
  const kind = result?.kind === 'album' || result?.kind === 'lyric' ? result.kind : undefined
  const { items, isEnd } = tracksFrom(kind ? result.page : result)
  if (!Array.isArray(items) || items.length > 500) throw new Error('MF: invalid search page')
  return { songs: songsFrom(id, items, plugin), isEnd: !items.length || isEnd, ...(kind && { kind }) }
}

const run = async(code: string, call: Invocation) => {
  const { execute } = await import(/* webpackChunkName: "music-free.engine" */ './sandbox')
  return execute(code, call, request)
}

export const createService = (root: string, invoke = run) => {
  const file = (id: string) => {
    if (!idPattern.test(id)) throw new Error('MF: invalid plugin ID')
    return path.join(root, id + '.mf')
  }

  const list = async() => listPlugins(root)

  const save = async(id: string, text: string, replace: boolean) => {
    const dest = file(id)
    await fs.mkdir(root, { recursive: true })
    await fs.writeFile(dest + '.tmp', text, { mode: 0o600 })
    if (replace) {
      await fs.copyFile(dest, dest + '.bak.tmp')
      await fs.rename(dest + '.bak.tmp', dest + '.bak')
    }
    await fs.rename(dest + '.tmp', dest)
  }

  return async(command: Request, selectedFile?: string): Promise<Response> => {
    if (command.action == 'list') return list()
    if (command.action == 'install' || command.action == 'update') {
      const plugins = await list()
      const existing = command.action == 'update' ? plugins.find(item => item.id == command.data.id) : undefined
      if (command.action == 'update' && !existing) throw new Error('MF: unknown plugin')
      if (!existing && plugins.length >= maxPlugins) throw new Error('MF: plugin limit')
      const url = command.action == 'install' ? command.data.url : existing?.sourceUrl
      const code = selectedFile ? await readScript(selectedFile) : await downloadScript(url ?? '')
      const info = await invoke(code, { method: 'probe' })
      const platform = field(info?.platform, 80)
      if (!platform || (!info.search && !info.importSheet && !info.charts && !info.categories)) throw new Error('MF: invalid plugin or unsupported functionality')
      if (existing && existing.platform != platform) throw new Error('MF: platform mismatch')
      const alias = command.action == 'install' ? field(command.data.alias, 80) || platform : existing!.alias
      if (!existing && plugins.some(plugin => plugin.alias == alias)) throw new Error('MF: duplicate alias')
      const id = existing?.id ?? createHash('sha256').update(JSON.stringify([platform, alias])).digest('hex').slice(0, 32)
      const sourceUrl = httpUrl(url || info.sourceUrl)
      const metadata: PluginInfo = {
        id,
        alias,
        platform,
        version: field(info.version, 48),
        author: field(info.author, 80),
        sourceUrl: sourceUrl?.startsWith('https:') ? sourceUrl : '',
        search: info.search === true,
        ...(info.albumSearch === true && { albumSearch: true }),
        ...(info.lyricSearch === true && { lyricSearch: true }),
        ...(info.charts === true && { charts: true }),
        ...(info.categories === true && { categories: true }),
        lyric: info.lyric === true,
        importSheet: info.importSheet === true,
        backup: false,
      }
      const header = JSON.stringify(metadata) + '\n'
      if (Buffer.byteLength(header) > maxHeaderBytes) throw new Error('MF: metadata too large')
      await save(id, header + code, !!existing)
      return list()
    }
    if (command.action == 'cancelDownload') return
    const { id } = command.data
    const dest = file(id)
    if (command.action == 'remove') {
      for (const suffix of ['', '.bak', '.tmp', '.bak.tmp']) await fs.rm(dest + suffix, { force: true })
      return list()
    }
    if (command.action == 'restore') {
      const backup = await readScript(dest + '.bak', true)
      await save(id, backup, true)
      return list()
    }
    const source = await readScript(dest, true)
    const end = source.indexOf('\n')
    const plugin: PluginInfo = JSON.parse(source.slice(0, end))
    const code = source.slice(end + 1)
    switch (command.action) {
      case 'search': {
        const { text, page } = command.data
        if (!field(text) || !Number.isSafeInteger(page) || page < 1) throw new Error('MF: invalid query')
        const type = command.data.type
        const video = (plugin.platform == '快手' && plugin.version == '0.0.2') || (plugin.platform == '音悦台' && plugin.version == '0.0.1')
        const args: unknown[] = [field(text), page, type == 'album' || type == 'lyric' ? type : 'music']
        const cursor = command.data.cursor
        if (video && page > 1) {
          if (!validCursor(cursor)) throw new Error('MF: invalid page cursor')
          args.push(cursor)
        }
        const result = await invoke(code, { method: 'search', args })
        const output = searchPage(id, plugin, result)
        if (video && !output.isEnd) {
          if (validCursor(result.nextCursor) && result.nextCursor !== cursor) output.nextCursor = result.nextCursor
          else output.isEnd = true
        }
        return output
      }
      case 'browse': {
        const { kind, track, page } = command.data
        if (!Number.isSafeInteger(page) || page < 1) throw new Error('MF: invalid page')
        // Never accept a plugin method name from the renderer.
        let method: Invocation['method']
        let next: SearchPage['kind']
        if (kind == 'charts' && plugin.charts) {
          method = 'getTopLists'
          next = 'chart'
        } else if (kind == 'chart' && plugin.charts) method = 'getTopListDetail'
        else if (kind == 'categories' && plugin.categories) {
          method = 'getRecommendSheetTags'
          next = 'category'
        } else if (kind == 'category' && plugin.categories) {
          method = 'getRecommendSheetsByTag'
          next = 'playlist'
        } else if (kind == 'playlist' && plugin.categories) method = 'getMusicSheetInfo'
        else throw new Error('MF: unsupported browse mode')
        const args = kind == 'charts' || kind == 'categories' ? [] : [readTrack(track ?? ''), page]
        const content = await invoke(code, { method, args })
        const result = searchPage(id, plugin, content)
        if (next) result.kind = next
        else if (kind == 'playlist' && plugin.platform == 'CCTV听音' && plugin.version == '0.0.1' &&
          content?.musicList?.every((item: any) => item?.__lxProgramPage)) {
          result.kind = 'official'
        } else if (kind == 'chart' && plugin.platform == 'suno' &&
          content?.musicList?.every((item: any) => unavailableSuno(plugin, item))) {
          result.kind = 'lyric'
        }
        return result
      }
      case 'album': {
        const { track, page } = command.data
        if (!Number.isSafeInteger(page) || page < 1) throw new Error('MF: invalid query')
        return searchPage(id, plugin, await invoke(code, { method: 'getAlbumInfo', args: [readTrack(track), page] }))
      }
      case 'sheet': {
        const url = httpUrl(command.data.url)
        if (!url) throw new Error('MF: invalid playlist URL')
        const result = await invoke(code, { method: 'importMusicSheet', args: [url] })
        const { items } = tracksFrom(result)
        if (!Array.isArray(items) || items.length > 2000) throw new Error('MF: invalid playlist')
        return songsFrom(id, items, plugin)
      }
      case 'media':
      case 'lyric': {
        const item = readTrack(command.data.track)
        if (command.action == 'media') {
          if (unavailableSuno(plugin, item)) throw new Error('MF: audio unavailable on Suno')
          const { quality, strict } = command.data
          const allowStandard = !strict && (quality == '128k' || quality == '192k')
          const attempt = { track: item, allowDetail: true }
          return resolveMedia(quality, strict, async tier => {
            const args = [attempt.track, tier, { allowStandard, allowDetail: attempt.allowDetail }]
            attempt.allowDetail = false
            const media = await invoke(code, { method: 'getMediaSource', args })
            if (media?.detail && Buffer.byteLength(JSON.stringify(media.detail)) <= 8192) attempt.track = media.detail
            return media
          })
        }
        // These versions already return the text in search/album results. Treat it
        // as literal text, including descriptions starting with a URL.
        const { platform, version } = plugin
        if (platform == 'CCTV听音' && version == '0.0.1') return { lyric: field(item.__lxDescription, 512), tlyric: '' }
        if ((platform == '网易云电台' && version == '0.0.2') || (platform == '网易专辑' && version == '0.0.1')) {
          return { lyric: field(item.__lxDescription, 1024), tlyric: '' }
        }
        if ((platform == 'udio' || platform == 'suno') && version == '0.0.0') {
          const excerpt = unavailableSuno(plugin, item) && field(item.__lxExcerpt, 1024)
          return { lyric: field(item.rawLrc, 8192), tlyric: '', ...(excerpt && { excerpt }) }
        }
        const legacyLyric = platform == '歌词千寻' && version == '0.0.0'
        if (legacyLyric && /^http:\/\/www\.lrcgc\.com\/lyric-\d+-\d+\.html$/.test(item.id)) {
          item.id = item.id.replace(/^http:/, 'https:')
        }
        const excerpt = legacyLyric && field(item.__lxExcerpt, 512)
        const result = await invoke(code, { method: 'getLyric', args: [item] }).catch(err => {
          if (!excerpt) throw err
        })
        let lyric = field(result?.rawLrc, 262144)
        if (platform == '5sing' && version == '0.0.3' && lyric == '无') lyric = ''
        const tlyric = field(result?.translation, 262144)
        return { lyric, tlyric, ...(excerpt && !lyric && !tlyric && { excerpt }) }
      }
      default: throw new Error('MF: unknown command')
    }
  }
}
