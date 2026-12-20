/* global __parseURL, __platform, axios, providerCompat */
// Loaded as source text and evaluated only inside the plugin's QuickJS context.
function installCompat(sandbox) {
  sandbox.__musicfree_require = require
  sandbox.env = Object.freeze({
    getUserVariables: () => ({}),
    os: __platform,
    appVersion: 'lx-music-desktop',
    lang: 'zh-CN',
  })
  sandbox.process = Object.freeze({ platform: __platform, env: sandbox.env })

  // These all use the same lazily evaluated browser polyfill. No Node buffers cross the VM boundary.
  Object.defineProperty(sandbox, 'Buffer', { configurable: true, get: () => require('buffer').Buffer })
  sandbox.btoa = value => Buffer.from(String(value), 'latin1').toString('base64')
  sandbox.TextEncoder = class {
    encode(value = '') { return Buffer.from(String(value), 'utf8') }
  }
  sandbox.TextDecoder = class {
    constructor(encoding = 'utf-8') {
      this.encoding = encoding
    }

    decode(value = []) { return Buffer.from(value).toString(this.encoding) }
  }

  const encodeForm = value => encodeURIComponent(value).replace(/%20/g, '+').replace(/[!'()~]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  sandbox.URLSearchParams = class {
    constructor(input = '') {
      if (typeof input == 'string') {
        this.pairs = JSON.parse(__parseURL(JSON.stringify([input])))
      } else {
        const entries = input[Symbol.iterator] ? input : Object.entries(input)
        this.pairs = Array.from(entries, ([key, value]) => [String(key), String(value)])
      }
    }

    append(key, value) {
      this.modified = true
      this.pairs.push([String(key), String(value)])
    }

    delete(key) {
      this.modified = true
      this.pairs = this.pairs.filter(([name]) => name !== String(key))
    }

    get(key) { return this.pairs.find(([name]) => name === String(key))?.[1] ?? null }
    getAll(key) { return this.pairs.filter(([name]) => name === String(key)).map(([, value]) => value) }
    has(key) { return this.get(key) !== null }
    set(key, value) {
      const i = this.pairs.findIndex(([name]) => name === String(key))
      this.delete(key)
      this.pairs.splice(i < 0 ? this.pairs.length : i, 0, [String(key), String(value)])
    }

    entries() { return this.pairs[Symbol.iterator]() }
    [Symbol.iterator]() { return this.entries() }
    forEach(fn, ctx) { for (const [key, value] of this) fn.call(ctx, value, key, this) }
    toString() { return this.pairs.map(([key, value]) => encodeForm(key) + '=' + encodeForm(value)).join('&') }
  }

  sandbox.URL = class {
    constructor(input, base) {
      const { search, ...parts } = JSON.parse(__parseURL(JSON.stringify([String(input), base == null ? null : String(base)])))
      Object.assign(this, parts)
      this.search = search
    }

    set search(value) {
      this.original = value && !value.startsWith('?') ? '?' + value : value
      this.searchParams = new URLSearchParams(value)
    }

    get search() {
      // Re-encoding an untouched query can invalidate a signature.
      if (!this.searchParams.modified) return this.original
      const query = this.searchParams.toString()
      return query ? '?' + query : ''
    }

    get href() { return this.origin + this.pathname + this.search + this.hash }
    toString() { return this.href }
    toJSON() { return this.href }
  }

  sandbox.fetch = async(input, options = {}) => {
    const response = await axios(String(input), {
      method: options.method ?? 'GET',
      headers: options.headers,
      data: options.body,
      responseType: 'text',
      validateStatus: null,
    })
    return {
      status: response.status,
      ok: response.status >= 200 && response.status < 300,
      headers: { get: key => response.headers?.[key.toLowerCase()] ?? null },
      text: async() => response.data,
      json: async() => JSON.parse(response.data),
    }
  }
}
installCompat(globalThis)

// Hooks live for one invocation. Reuse the plugin's Cheerio document instead of
// parsing or retaining another copy of the HTML in the host.
let onDocument
providerCompat.observeCheerio = cheerio => {
  return {
    ...cheerio,
    load(...args) {
      const $ = cheerio.load(...args)
      onDocument?.($)
      return $
    },
  }
}

function lrcgcPage(page) {
  let results
  axios.interceptors.request.use(config => {
    if (config.url === 'https://so.lrcgc.com/') {
      if (page > 1) config.params.p = page
      onDocument = $ => {
        const data = []
        // Only the first dt/dd pair is inside a dl on the current search page.
        $('.resultWrap dt').slice(0, 50).each((_, row) => {
          const link = $(row).children('a').first()
          const href = link.attr('href')
          if (!/^https?:\/\/www\.lrcgc\.com\/lyric-\d+-\d+\.html$/.test(href)) return
          const info = $(row).next('dd')
          const title = link.text().trim()
          const [artist, album] = info.children('small').first().text().replace(/\s+/g, '').replace(/^歌手[:：]/, '').replace(/感谢.*$/, '').split(/专辑[:：]/)
          data.push({
            id: href.replace(/^http:/, 'https:'),
            title: artist && title.startsWith(artist + ' - ') ? title.slice(artist.length + 3) : title,
            artist,
            album,
            __lxExcerpt: info.children('p').first().text().trim().slice(0, 512),
          })
        })
        const next = $('.pagination a').toArray().some(link => {
          const match = /[?&]p=(\d+)(?:&|$)/.exec($(link).attr('href'))
          return match && Number(match[1]) === page + 1
        })
        results = { data, isEnd: !next }
      }
    }
    return config
  })
  return result => results ?? result
}

function radioPage(page) {
  const descriptions = new Map()
  let isEnd
  axios.interceptors.response.use(response => {
    const { config, data } = response
    if (config.url === 'https://music.163.com/weapi/search/get' && Number.isSafeInteger(data?.result?.djRadiosCount)) {
      isEnd = data.result.djRadiosCount <= page * 30
    } else if (config.url === 'https://music.163.com/weapi/dj/program/byradio' && Array.isArray(data?.programs)) {
      if (typeof data.more === 'boolean') isEnd = !data.more
      // This version requests 30 programs and filters some before returning them.
      for (const program of data.programs.slice(0, 30)) {
        if (program?.mainSong?.id == null) continue
        descriptions.set(String(program.mainSong.id), typeof program.description === 'string' ? program.description.slice(0, 1024) : '')
      }
    }
    return response
  })
  return result => {
    if (result && isEnd != null) result.isEnd = isEnd
    if (Array.isArray(result?.musicList)) {
      for (const item of result.musicList) {
        const description = descriptions.get(String(item?.id))
        if (description != null) item.__lxDescription = description
      }
    }
    return result
  }
}

function maoerEpisodes(album) {
  axios.interceptors.response.use(response => {
    const episodes = response.data?.info?.episodes?.episode
    if (response.config.url === 'https://www.missevan.com/dramaapi/getdrama' && Array.isArray(episodes)) {
      // The plugin maps the row ID, but /sound/getsound and the player page both
      // require sound_id. Leave filtering and the rest of the mapping to the plugin.
      for (const episode of episodes) {
        if (Number.isSafeInteger(episode?.sound_id) && episode.sound_id > 0) episode.id = episode.sound_id
      }
    }
    return response
  })
  return result => {
    if (Array.isArray(result?.musicList)) {
      for (const track of result.musicList) track.album ??= album.title
    }
    return result
  }
}

// 0.1.2 always starts from zero and reads until it sees a short page. Feed
// the existing parser just the requested page, then terminate its loop locally.
function htqyyChart({ id, title }, page) {
  if (!/^(?:hot|new|recommend|latest|gedan)$/.test(id)) return
  const root = 'http://www.htqyy.com/top/'
  const list = root + 'musicList/' + id
  const verb = id === 'gedan' ? 'post' : 'get'
  const request = axios[verb]
  let started = false
  axios[verb] = async(url, ...args) => {
    if (started && url === list + '?pageIndex=1&pageSize=20') return { data: '' }
    if (url !== root + id) return request(url, ...args)
    started = true
    if (verb === 'post') {
      if (page === 1) return axios.get(url, args[1])
      const headers = { ...args[1]?.headers, 'Content-Type': 'application/x-www-form-urlencoded' }
      return request(list, { pageIndex: page - 1, pageSize: 20, cateId: '' }, { headers })
    }
    return request(page === 1 ? url : list + '?pageIndex=' + (page - 1) + '&pageSize=20', ...args)
  }
  return result => {
    if (started && Array.isArray(result?.musicList)) {
      const count = Number(/TOP\s*(\d+)\s*$/i.exec(title)?.[1])
      result.isEnd = result.musicList.length < 20 || page * 20 >= count
      if (id === 'gedan') {
        // /gedan/play/N and /play/N are different songs with overlapping IDs.
        for (const track of result.musicList) track.id = 'gedan-' + track.id
      }
    }
    return result
  }
}

providerCompat.gedanMedia = async id => {
  const headers = { Referer: 'http://www.htqyy.com/' }
  const { data } = await axios.get('http://www.htqyy.com/gedan/play/' + id, { headers })
  const url = /var\s+mp3\s*=\s*"(https?:\/\/f\d+\.htcyy\.com\/gedan\/play\d+\/(\d+)\/mp3\/\d+)"/.exec(data)
  if (url?.[2] === id) return { url: url[1], headers }
  return {}
}

providerCompat.pluginPage = async(plugin, method, args) => {
  let finish
  if ((plugin.platform === '网易云电台' && plugin.version === '0.0.2') ||
      (plugin.platform === '网易专辑' && plugin.version === '0.0.1')) finish = radioPage(args[1])
  if (plugin.platform === 'CCTV听音' && plugin.version === '0.0.1') finish = cctvPage(args[1])
  if (plugin.platform === '歌词千寻' && plugin.version === '0.0.0' && args[2] === 'lyric') finish = lrcgcPage(args[1])
  if (plugin.platform === '猫耳FM' && plugin.version === '0.1.4' && method === 'getAlbumInfo') finish = maoerEpisodes(args[0])
  if (plugin.platform === '好听轻音乐' && plugin.version === '0.1.2' && method === 'getTopListDetail') finish = htqyyChart(args[0], args[1])
  const result = await plugin[method](...args)
  if (plugin.platform === 'CCTV听音' && plugin.version === '0.0.1' && method === 'getRecommendSheetTags') {
    // The pinned "栏目" entry is just a heading.
    result.pinned = []
  }
  return finish ? finish(result) : result
}

// Flatten only navigable entries before crossing the QuickJS boundary. Keep
// provider fields such as chart periods, never embed the parent group.
providerCompat.groups = (result, tags) => {
  const items = []
  const add = (row, group) => {
    if (row?.id == null || items.length >= 500) return
    items.push(group && !row.album ? { ...row, album: group } : row)
  }
  if (tags && Array.isArray(result?.pinned)) {
    for (const row of result.pinned.slice(0, 500)) add(row)
  }
  const groups = Array.isArray(result) ? result : result?.data
  if (!Array.isArray(groups)) throw new Error('MF: invalid groups')
  for (const group of groups) {
    if (items.length >= 500) break
    if (Array.isArray(group?.data)) {
      for (const row of group.data) {
        if (items.length >= 500) break
        add(row, group.title)
      }
    } else add(group)
  }
  return items
}

providerCompat.prepare = (plugin, method) => {
  const five = plugin.platform === '5sing' && plugin.version === '0.0.3'
  const qq = plugin.platform === 'QQ歌词' && plugin.version === '0.2.3'
  const suno = plugin.platform === 'suno' && plugin.version === '0.0.0'
  if (five && method === 'getTopListDetail') {
    // Cheerio slim does not insert the implicit tbody expected by this plugin.
    onDocument = $ => {
      $('.rank_view table').each((_, table) => {
        const rows = $(table).children('tr')
        if (rows.length) rows.wrapAll('<tbody></tbody>')
      })
    }
  }
  if (five && method === 'getMediaSource') {
    axios.interceptors.response.use(response => {
      if (response.config.url.startsWith('https://5sservice.kugou.com/song/getsongurl?') && response.data?.success === false) {
        throw new Error('MF: 5sing audio unavailable')
      }
      return response
    })
  }
  if (!five && !qq && !suno) return
  axios.interceptors.request.use(config => {
    if (config.method.toUpperCase() !== 'GET') return config
    const url = config.url
    if ((five && /^http:\/\/5sing\.kugou\.com\/(?:top\/(?:fc|bz)?|fm\/m\/json\/lrc)(?:\?|$)/.test(url)) ||
        (qq && /^http:\/\/c\.y\.qq\.com\/lyric\/fcgi-bin\/fcg_query_lyric_new\.fcg\?/.test(url))) {
      config.url = url.replace(/^http:/, 'https:')
    }
    if (five && url === 'http://search.5sing.kugou.com/home/json') {
      config.url = 'https://5ssearch.kugou.com/home/json'
      config.headers = { Referer: 'https://5ssearch.kugou.com/home/index' }
    }
    if (five && url === 'http://service.5sing.kugou.com/song/getPlayListSong') {
      config.url = 'https://5sservice.kugou.com/song/getPlayListSong'
      config.headers = {}
    }
    if (suno && /^https:\/\/studio-api\.suno\.ai\/api\/playlist\/[a-f0-9-]{36}\/\?page=\d+$/.test(url)) {
      config.url = url.replace('studio-api.suno.ai', 'studio-api.prod.suno.com')
      config.headers = {}
    }
    return config
  })
}

function cctvPage(page) {
  let isEnd
  const episodes = new Map()
  axios.interceptors.response.use(response => {
    const url = response.config.url
    const data = response.data?.data
    if (!Array.isArray(data?.list)) return response
    if (url.startsWith('https://api.cntv.cn/newVideoset/getVideoAlbumListByPageIdTvty?')) {
      if (Number.isSafeInteger(data.total)) isEnd = page * 20 >= data.total
    } else if (url.startsWith('https://api.cntv.cn/NewVideo/getVideoListByAlbumIdNew?')) {
      if (Number.isSafeInteger(data.total)) isEnd = page * 100 >= data.total
      for (const row of data.list.slice(0, 100)) {
        const path = /^https?:\/\/tv\.cctv\.com(\/\d{4}\/\d\d\/\d\d\/VID[A-Za-z0-9]+\.shtml\?guid=[\da-f]{32})$/i.exec(row?.url)?.[1]
        if (!path) continue
        episodes.set(row.id, {
          __lxProgramPage: path,
          duration: typeof row.length === 'string' ? row.length.slice(0, 8) : undefined,
          __lxDescription: typeof row.brief === 'string' ? row.brief.slice(0, 512) : undefined,
        })
      }
    }
    return response
  })
  return result => {
    if (result && isEnd != null) result.isEnd = isEnd
    if (Array.isArray(result?.musicList)) {
      for (const item of result.musicList) {
        const episode = episodes.get(item.id)
        if (episode) Object.assign(item, episode)
      }
    }
    return result
  }
}

const videoUrl = value => typeof value === 'string' && value.length <= 4096 && /^https?:\/\/[^/?#@\s]+\/\S+$/i.test(value)

function kuaishouUrl(photo) {
  let manifest = photo.manifest
  if (typeof manifest === 'string' && manifest.length <= 65536) {
    try { manifest = JSON.parse(manifest) } catch {}
  }
  if (Array.isArray(manifest?.adaptationSet)) {
    for (const set of manifest.adaptationSet) {
      const stream = Array.isArray(set?.representation) && set.representation.find(item => videoUrl(item?.url))
      if (stream) return stream.url
    }
  }
  if (videoUrl(photo.photoUrl)) return photo.photoUrl
}

// Only keep the representation consumed by 0.0.2, before serialization and
// the per-track byte limit. Never store a video URL as an image.
function kuaishouFeeds(feeds, durations) {
  const rows = []
  for (const entry of feeds) {
    const photo = entry?.photo
    if (photo?.id == null || photo.musicBlocked) continue
    const url = kuaishouUrl(photo)
    if (!url) continue
    photo.caption = photo.caption || photo.originCaption
    photo.photoUrl = undefined
    photo.manifest = { adaptationSet: [{ representation: [{ url }] }] }
    entry.author ??= { name: '' }
    if (Number.isFinite(photo.duration)) durations.set(photo.id, Math.floor(photo.duration / 1000))
    rows.push(entry)
    if (rows.length >= 50) break
  }
  return rows
}

function yinyuetaiUrls(urls) {
  if (!Array.isArray(urls)) return []
  const list = []
  for (const streamType of [5, 1]) {
    const stream = urls.find(item => Number(item?.streamType) === streamType && videoUrl(item.url))
    if (stream) list.push({ streamType, url: stream.url })
  }
  return list
}

providerCompat.videoSearch = async(plugin, [text, page, type, cursor]) => {
  const ks = plugin.platform === '快手'
  const endpoint = ks ? 'https://www.kuaishou.com/graphql' : 'https://search-api.yinyuetai.com/search/get_search_result.json'
  const durations = new Map()
  let nextCursor
  const empty = new Error('Empty results')
  axios.interceptors.request.use(config => {
    if (config.url !== endpoint || config.method.toUpperCase() !== 'POST') return config
    if (ks) {
      if (cursor != null && config.data?.variables) config.data.variables.pcursor = String(cursor)
    } else {
      config.headers.Referer = 'https://www.yinyuetai.com/'
      if (cursor != null) config.data = JSON.stringify({ ...JSON.parse(config.data), sinceId: cursor })
    }
    return config
  })
  axios.interceptors.response.use(response => {
    if (response.config.url !== endpoint) return response
    const data = response.data?.data
    if (ks) {
      const search = data?.visionSearchPhoto
      if (Array.isArray(search?.feeds)) {
        search.feeds = kuaishouFeeds(search.feeds, durations)
        if (search.pcursor !== 'no_more') nextCursor = search.pcursor
      }
    } else if (Array.isArray(data)) {
      // 0.0.1 dereferences the last row even when the result is empty.
      if (!data.length) throw empty
      nextCursor = data[data.length - 1]?.id
      for (const item of data) {
        if (item?.fullClip) item.fullClip.urls = yinyuetaiUrls(item.fullClip.urls)
      }
    }
    return response
  })
  try {
    const result = await plugin.search(text, page, type)
    if (Array.isArray(result?.data)) {
      if (durations.size) {
        for (const item of result.data) item.duration = durations.get(item.id)
      }
      result.nextCursor = nextCursor
    }
    return result
  } catch (err) {
    if (err === empty) return { data: [], isEnd: true }
    throw err
  }
}
