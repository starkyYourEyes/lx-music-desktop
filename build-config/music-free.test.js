const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const fs = require('node:fs')
const load = require('../scripts/test-utils/load-ts-module')
const fromSource = (name, mocks) => load(path.join(__dirname, '../src', name + '.ts'), mocks)
const libraries = Object.fromEntries(['crypto-js/crypto-js.js', 'qs/dist/qs.js', 'dayjs', 'he', 'big-integer/BigInteger.min.js']
  .map(name => [name + '?mfSource', fs.readFileSync(require.resolve(name), 'utf8')]))
libraries['cheerio/slim?mfSource'] = require('./main/mf-source-loader').call({
  resourcePath: require.resolve('cheerio/slim'), addDependency() {},
})
libraries['buffer/index.js?mfSource'] = require('./main/mf-source-loader').call({
  resourcePath: require.resolve('buffer/'), addDependency() {},
})
libraries['./compat.js?mfSource'] = fs.readFileSync(path.join(__dirname, '../src/main/modules/musicFree/compat.js'), 'utf8')
const sandbox = () => fromSource('main/modules/musicFree/sandbox', libraries)
const plugin = `
  const api = require('axios')
  const md5 = require('crypto-js').MD5
  module.exports = { platform: 'Echo', version: '1.0', async search(text, page, type) {
    const {data} = await api.get('https://music.example/', { params: { text, page, type } })
    return { isEnd: true, data: [{ id: 2, title: data.title, artist: 'Artist', duration: 75, hash: md5('abc').toString() }] }
  }, getMediaSource(item, q) { return { url: 'https://audio.example/' + q, quality: '320k' } } }
`

test('MF scripts can use CommonJS, async HTTP and crypto in a fresh isolated context', async() => {
  const { execute } = sandbox()
  const request = async config => {
    assert.deepEqual(config.params, { text: '乐', page: 2, type: 'music' })
    return { data: { title: 'Echo' } }
  }
  const info = await execute(plugin, { method: 'probe' }, request)
  assert.equal(info.platform, 'Echo')
  assert.equal(info.search, true)
  assert.equal(info.lyric, false)
  const result = await execute(plugin, { method: 'search', args: ['乐', 2, 'music'] }, request)
  assert.equal(result.data[0].hash, '900150983cd24fb0d6963f7d28e17f72')
  assert.equal(result.data[0].title, 'Echo')
  await assert.rejects(execute("require('node:fs')", { method: 'probe' }, request), /node:fs/)
  await assert.rejects(execute('process.exit()', { method: 'probe' }, request), /not a function/)
  await assert.rejects(execute('while(true){}', { method: 'probe' }, request, 40), /interrupted|timeout/)
})

test('MF track identity, plugin fields and quality confirmation survive conversion', async() => {
  const { songsFrom, resolveMedia } = fromSource('main/modules/musicFree/adapter')
  const track = { id: 0, title: '乐', artist: 'Singer', duration: 75, hash: 'abc', artwork: 'file:///bad' }
  const [song] = songsFrom('a', [track, track, null])
  assert.equal(song.interval, '01:15')
  assert.equal(song.meta.picUrl, undefined)
  assert.equal(JSON.parse(song.meta.track).hash, 'abc')
  assert.notEqual(song.id, songsFrom('b', [track])[0].id)
  const attempts = []
  const call = async q => {
    attempts.push(q)
    if (q == 'super') return null
    return { url: 'https://music.example/song' }
  }
  const media = await resolveMedia('master', false, call)
  assert.deepEqual(attempts, ['super', 'high'])
  assert.equal(media.reportedQuality, undefined)
  await assert.rejects(resolveMedia('flac', true, call))
  await assert.rejects(resolveMedia('320k', true, async() => ({ url: 'file:///bad', quality: '320k' })))
  await assert.rejects(resolveMedia('flac', true, async() => ({ url: 'https://a', quality: '320k' })))
  const exact = await resolveMedia('320k', true, async() => ({ url: 'https://a', quality: '320k' }))
  assert.equal(exact.reportedQuality, '320k')
})

test('MF host starts on demand, serializes work, prunes obsolete searches and stops on disable or idle', async() => {
  const { EventEmitter } = require('node:events')
  const { createHost } = fromSource('main/modules/musicFree/host')
  const sent = []
  const workers = []
  const host = createHost(() => {
    const worker = Object.assign(new EventEmitter(), {
      postMessage({ command }) { sent.push(command) },
      async terminate() { worker.closed = true },
    })
    workers.push(worker)
    return worker
  }, 15, 150)
  assert.equal(workers.length, 0)
  const first = host.submit({ action: 'list' })
  const old = host.submit({ action: 'search', data: { text: 'old' } })
  const browse = host.submit({ action: 'browse', data: { kind: 'charts', page: 1 } })
  const last = host.submit({ action: 'search', data: { text: 'last' } })
  await assert.rejects(browse, /superseded/)
  await assert.rejects(old, /superseded/)
  assert.equal(sent.length, 1)
  workers[0].emit('message', { result: [] })
  await first
  assert.equal(sent[1].data.text, 'last')
  assert.equal(workers.length, 1)
  const rejected = assert.rejects(last, /stopped/)
  await host.stop()
  await rejected
  assert.equal(workers[0].closed, true)
  const result = host.submit({ action: 'list' })
  workers[1].emit('message', { result: [] })
  await result
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(workers[1].closed, true)
  await assert.rejects(host.submit({ action: 'list' }), /timeout/)
  assert.equal(workers[2].closed, true)
})

test('MF library stores only metadata in list replies and supports stable updates, rollback and removal', async t => {
  const { createTestStorageRoot } = require('./storage/helpers/test-storage-root')
  const fixture = createTestStorageRoot('music-free')
  t.after(() => fixture.cleanup())
  const { execute } = sandbox()
  const http = fromSource('main/modules/musicFree/http')
  const { createService } = fromSource('main/modules/musicFree/service', {
    './adapter': fromSource('main/modules/musicFree/adapter'),
    './http': http,
    './library': fromSource('main/modules/musicFree/library'),
  })
  const file = path.join(fixture.path, 'plugin.js')
  const service = createService(path.join(fixture.path, 'plugins'), async(code, call) =>
    execute(code, call, async() => ({ data: { title: 'Song' } })))
  fs.writeFileSync(file, plugin)
  const install = { action: 'install', data: { alias: '' } }
  const [info] = await service(install, file)
  const { id } = info
  assert.equal(info.version, '1.0')
  assert.ok(!JSON.stringify(info).includes('getMediaSource'))
  await assert.rejects(service(install, file), /duplicate/)
  assert.equal((await service({ action: 'install', data: { alias: 'other' } }, file)).length, 2)
  const { songs } = await service({ action: 'search', data: { id, text: 'Song', page: 1 } })
  assert.equal(songs[0].name, 'Song')
  const media = await service({ action: 'media', data: { id, track: songs[0].meta.track, quality: '320k', strict: true } })
  assert.equal(media.url, 'https://audio.example/standard')
  fs.writeFileSync(file, plugin.replace('1.0', '2.0'))
  const current = list => list.find(item => item.id == id)
  assert.equal(current(await service({ action: 'update', data: { id } }, file)).version, '2.0')
  fs.writeFileSync(file, 'throw new Error("oops")')
  await assert.rejects(service({ action: 'update', data: { id } }, file), /oops/)
  assert.equal(current(await service({ action: 'list' })).version, '2.0')
  assert.equal(current(await service({ action: 'restore', data: { id } })).version, '1.0')
  assert.equal(current(await service({ action: 'remove', data: { id } })), undefined)
  await assert.rejects(service({ action: 'remove', data: { id: '../danger' } }), /invalid/)
  for (const url of ['file:///tmp/x', 'https://127.0.0.1/', 'http://[::1]/', 'http://192.168.0.1/']) {
    await assert.rejects(http.request({ url }, new AbortController().signal), /denied|invalid URL/)
  }
})

test('MF-only mode releases LX renderers even with a primary pin or an active lease, then permits restart', async() => {
  const { createPoolHarness } = require('./test-utils/playback-fallback-harness')
  const h = createPoolHarness({ autoInit: true })
  await h.pool.configureIdlePolicy({ primaryApiId: 'a', idleMinutes: 0 })
  await Promise.all([h.pool.ensure('a'), h.pool.ensure('b')])
  h.pool.acquireLease({ apiIds: ['b'], leaseId: 'preload' }, 9)
  await h.pool.suspend()
  assert.equal(h.pool.getStatus('a').status, false)
  assert.equal(h.pool.getStatus('b').status, false)
  assert.deepEqual(h.clearedSessionIds, [])
  await h.pool.ensure('a')
  assert.deepEqual(h.createdGenerations('a'), [1, 2])
  await h.pool.disposeAll()
})

test('MF songs route directly to their own plugin and remain playable after serialization', async() => {
  const { createMusicFacadeHarness, onlineMusic, webdavMusic } = require('./test-utils/playback-fallback-harness')
  const { songsFrom } = fromSource('main/modules/musicFree/adapter')
  const tools = fromSource('common/utils/tools')
  const { sanitizePlayableTrack } = fromSource('common/storage/playbackValidation')
  const { canStartPlaybackWithRegistry } = fromSource('renderer/core/music/playback/sourceSelectors')
  const [song] = songsFrom('a'.repeat(32), [{ id: 10, title: 'Rain', artist: 'Artist', data: 'abc' }])
  const saved = sanitizePlayableTrack(song)
  assert.deepEqual(saved, song)
  assert.deepEqual(sanitizePlayableTrack(tools.toNewMusicInfo(tools.toOldMusicInfo(song))), song)
  assert.throws(() => sanitizePlayableTrack({ ...song, meta: { ...song.meta, pluginId: '../bad' } }))
  assert.throws(() => sanitizePlayableTrack({ ...song, meta: { ...song.meta, track: 'a'.repeat(8193) } }))
  for (const mode of ['mf', 'lx', 'dual']) {
    const settings = { 'common.sourceFramework': mode, 'common.apiSource': 'a', 'common.apiFallbackSources': [] }
    const allowed = source => canStartPlaybackWithRegistry(source, settings, new Set(['a']))
    assert.equal(allowed('mf'), mode != 'lx')
    assert.equal(allowed('wy'), mode != 'mf')
    assert.equal(allowed('webdav'), true)
    assert.equal(allowed('local'), true)
    const facade = createMusicFacadeHarness({
      framework: () => mode,
      getMFMedia: async song => ({ url: 'https://mf.test/' + song.meta.songId, quality: '320k' }),
    })
    const play = async musicInfo => facade.createPlaybackRequest({ musicInfo, reason: 'initial' })
    if (mode == 'lx') await assert.rejects(play(saved), /disabled/)
    else assert.equal((await play(saved)).resource.url, 'https://mf.test/10')
    if (mode == 'mf') await assert.rejects(play(onlineMusic), /disabled/)
    assert.equal((await play(webdavMusic)).kind, 'direct')
  }
})

test('MF media headers stay scoped to the exact playback URL and never persist with a track', async() => {
  const { resolveMedia, songsFrom } = fromSource('main/modules/musicFree/adapter')
  const headers = { Referer: 'https://music.example/', Cookie: 'private', Host: 'wrong', 'user-agent': 'Demo' }
  const url = 'https://media.example/music?token=a'
  const media = await resolveMedia('320k', false, async() => ({ url, headers }))
  assert.deepEqual(media.headers, { Referer: headers.Referer, 'User-Agent': 'Demo' })
  const [song] = songsFrom('abc', [{ id: 'id', title: 'Title', headers, metadata: { cookie: 'private' } }])
  assert.ok(!song.meta.track.includes('private'))
  const { createMediaHeaders } = fromSource('main/modules/musicFree/mediaHeaders')
  const scope = createMediaHeaders()
  let listener
  const contents = {
    id: 1,
    session: {
      webRequest: {
        onBeforeSendHeaders(filter, callback) { listener = callback },
      },
    },
  }
  const apply = (url, webContentsId = 1) => {
    let result
    listener({ url, webContentsId, requestHeaders: { Range: 'bytes=0-' } }, res => { result = res })
    return result
  }
  scope.set(contents, media)
  assert.deepEqual(apply(url).requestHeaders, { Range: 'bytes=0-', ...media.headers })
  assert.deepEqual(apply(url, 2), {})
  assert.deepEqual(apply(url + '2'), {})
  for (let i = 0; i < 4; i++) scope.set(contents, { ...media, url: url + i })
  assert.deepEqual(apply(url), {})
  scope.clear()
  assert.equal(listener, undefined)
})

test('MF search discards old pages after switching plugins and asks for the playlist an imported sheet goes to', async() => {
  const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
  const vue = require('vue')
  const searchText = vue.ref('demo')
  const searches = []
  const dialogs = []
  const sheets = []
  const plugins = [{ id: 'a', search: true, platform: '猫耳FM', version: '0.1.4' }, { id: 'b', platform: '快手', search: true, importSheet: true }]
  let unmount
  const { default: component } = loadVueSfc(path.resolve(__dirname, '../src/renderer/views/Search/MusicFreeSearch.vue'), {
    '@common/utils/vueTools': { ...vue, onBeforeUnmount: fn => { unmount = fn } },
    '@common/musicFree': fromSource('common/musicFree'),
    '@common/utils/electron': { openUrl: assert.fail },
    '@common/utils/vueRouter': { useRouter() {} },
    '@renderer/store/search/state': { searchText },
    '@renderer/store/search/action': { addHistoryWord() {} },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/plugins/Dialog': { async dialog(message) { dialogs.push(message) } },
    '@renderer/utils/ipc': {
      async musicFree(action, data) {
        if (action == 'list') return plugins
        if (action == 'sheet') return sheets.shift()
        return new Promise(resolve => { searches.push({ ...data, resolve }) })
      },
    },
    './MusicList/useList': { playSearchSong() {} },
  })
  const settle = async() => new Promise(resolve => setImmediate(resolve))
  const scope = vue.effectScope()
  const state = scope.run(() => component.setup({ dual: true }, { expose() {} }))
  await settle()
  assert.equal(searches[0].id, 'a')
  assert.equal(state.hasAlbums.value, true)
  assert.equal(searches[0].type, undefined)
  state.searchType.value = 'album'
  await settle()
  assert.equal(searches[1].type, 'album')
  state.id.value = 'b'
  await settle()
  assert.equal(searches.length, 3)
  assert.equal(searches[2].type, undefined)
  searches[2].resolve({ songs: [{ id: 2 }], isEnd: false, nextCursor: 'next-video' })
  searches[1].resolve({ kind: 'album', songs: [{ id: 3 }], isEnd: true })
  searches[0].resolve({ songs: [{ id: 1 }], isEnd: true })
  await settle()
  assert.deepEqual(state.songs.value, [{ id: 2 }])
  assert.equal(state.isEnd.value, false)
  state.url.value = 'https://example.org/playlist'
  sheets.push([], [{ id: 'b' }])
  await state.importSheet()
  assert.deepEqual([dialogs, state.isShowSheet.value], [['no_item'], false])
  await state.importSheet()
  assert.deepEqual([dialogs.length, state.isShowSheet.value, state.sheetSongs.value], [1, true, [{ id: 'b' }]])
  const next = state.loadPage(2)
  assert.equal(searches[3].page, 2)
  assert.equal(searches[3].cursor, 'next-video')
  assert.equal(state.officialSearch.value, undefined)
  searchText.value = 'other song'
  await settle()
  searches[4].resolve({ songs: [], isEnd: true })
  searches[3].resolve({ songs: [{ id: 3 }], isEnd: true, nextCursor: 'obsolete' })
  await next
  await settle()
  assert.equal(new URL(state.officialSearch.value).searchParams.get('searchKey'), 'other song')
  assert.equal(state.cursors.length, 0)
  const pending = state.loadPage(1)
  unmount()
  scope.stop()
  searches[5].resolve({ songs: [{ id: 5 }], isEnd: true })
  await pending
  assert.deepEqual(state.songs.value, [])
})

test('cancelling active and queued MF downloads preserves other jobs and waits for worker exit', async() => {
  const { EventEmitter } = require('node:events')
  const { createHost } = fromSource('main/modules/musicFree/host')
  const workers = []
  const host = createHost(() => {
    const worker = Object.assign(new EventEmitter(), {
      postMessage({ command }) { worker.job = command },
      async terminate() { worker.closed = true },
    })
    workers.push(worker)
    return worker
  }, 100, 250)
  const download = downloadId => host.submit({ action: 'media', data: { downloadId } })
  const active = assert.rejects(download('first'), /cancelled/)
  const queued = assert.rejects(download('second'), /cancelled/)
  const playback = host.submit({ action: 'media', data: {} })
  await host.cancelDownload('second')
  assert.equal(workers.length, 1)
  await host.cancelDownload('first')
  await Promise.all([active, queued])
  assert.equal(workers[0].closed, true)
  assert.equal(workers.length, 2)
  workers[1].emit('message', { result: { url: 'ok' } })
  assert.equal((await playback).url, 'ok')
  await host.stop()
})

// Catches a skipped song keeping its place in the plugin queue, where it delays the chosen song or gets it refused as busy.
test('MF songs skipped while a plugin is busy are not requested, the chosen song and the next preload are', async() => {
  const { EventEmitter } = require('node:events')
  const { createHost } = fromSource('main/modules/musicFree/host')
  const { songsFrom } = fromSource('main/modules/musicFree/adapter')
  const { createPlaybackResolutionCoordinator } = fromSource('renderer/core/music/playback/coordinator')
  const { createMusicFacadeHarness, createFakeClock } = require('./test-utils/playback-fallback-harness')
  const songs = songsFrom('a'.repeat(32), Array.from({ length: 10 }, (_, id) => ({ id: id + 1, title: 'Song ' + id })))
  const requested = []
  let answer
  const answering = new Promise(resolve => { answer = resolve })
  const worker = Object.assign(new EventEmitter(), {
    postMessage({ command }) {
      const { id } = JSON.parse(command.data.track)
      requested.push(id)
      answering.then(() => worker.emit('message', { result: { url: 'https://media.example/' + id, quality: '320k' } }))
    },
    async terminate() {},
  })
  const host = createHost(() => worker)
  const { getMedia } = fromSource('renderer/core/music/musicFree', {
    '@renderer/utils/ipc': { musicFree: async(action, data) => host.submit({ action, data }) },
    '@renderer/store/setting': { appSetting: { 'player.playQuality': '320k', 'player.strictQuality': false } },
    './utils': { buildLyricInfo: value => value },
  })
  const coordinator = createPlaybackResolutionCoordinator({
    clock: createFakeClock(),
    createRequest: createMusicFacadeHarness({ getMFMedia: getMedia }).createPlaybackRequest,
    createPreloadAudio: () => ({ addEventListener() {}, removeEventListener() {}, removeAttribute() {}, pause() {}, load() {} }),
    detachForegroundResource() {},
  })
  coordinator.setForegroundHandlers({ resource() {}, failure() {} })
  const settle = async() => new Promise(resolve => setImmediate(resolve))
  const skipped = []
  for (const musicInfo of songs.slice(0, 8)) {
    skipped.push(assert.rejects(coordinator.startForeground({ musicInfo, reason: 'initial' }), /cancelled/))
    await settle()
  }
  const chosen = coordinator.startForeground({ musicInfo: songs[8], reason: 'initial' })
  await settle()
  const next = coordinator.startPreload(songs[9])
  await settle()
  answer()
  assert.equal((await chosen).url, 'https://media.example/9')
  assert.equal((await next).url, 'https://media.example/10')
  await Promise.all(skipped)
  assert.deepEqual(requested, [1, 9, 10])
  coordinator.dispose()
  await host.stop()
})

test('MF offline playback respects quality confirmation and missing downloads resolve via their original plugin', async() => {
  const { createMusicFacadeHarness } = require('./test-utils/playback-fallback-harness')
  const { songsFrom } = fromSource('main/modules/musicFree/adapter')
  const [song] = songsFrom('a'.repeat(32), [{ id: 7, title: 'Offline' }])
  const file = { id: 'd1', progress: 100, isComplate: true, metadata: { musicInfo: song, quality: '320k' } }
  const play = async(options, musicInfo = song) => createMusicFacadeHarness({
    framework: () => 'mf',
    downloadList: [file],
    getMFMedia: async() => ({ url: 'https://media.example/live', quality: '320k' }),
    ...options,
  }).createPlaybackRequest({ musicInfo, reason: 'initial' })
  assert.match((await play({})).resource.url, /^encoded:/)
  assert.equal((await play({ strictQuality: true })).resource.url, 'https://media.example/live')
  assert.equal((await play({ downloadedFileExists: false }, file)).resource.url, 'https://media.example/live')
  assert.match((await play({ framework: () => 'lx' }, file)).resource.url, /^encoded:/)
  await assert.rejects(play({ framework: () => 'lx', downloadedFileExists: false }, file), /disabled/)
  for (const quality of ['128k', 'flac']) {
    file.metadata.quality = quality
    const offline = { getMFMedia: async() => { throw new Error('offline') } }
    assert.match((await play(offline)).resource.url, /^encoded:/)
    await assert.rejects(play({ ...offline, strictQuality: true }), /offline/)
  }
})

test('MF plugins use sandbox-only libraries, axios interceptors and nested query strings', async() => {
  const { execute } = sandbox()
  const js = `
    const api = require('axios').create({ baseURL: 'https://music.example/' })
    const dayjs = require('dayjs')
    const he = require('he')
    const qs = require('qs')
    const bigInt = require('big-integer')
    const cheerio = require('cheerio')
    api.interceptors.request.use(config => ({ ...config, params: { q: qs.stringify({ song: { id: 5 } }) } }))
    api.interceptors.response.use(response => response.data)
    module.exports = { platform: 'Demo', async search() {
      const $ = cheerio.load(await api.get('/test'))
      const title = he.decode($('li.track').attr('data-title'))
      return { data: [{ title, year: dayjs('2022-05-01').format('YYYY'), id: bigInt('12345678901234567890').add(1).toString() }] }
    } }
  `
  const result = await execute(js, { method: 'search' }, async config => {
    assert.equal(config.baseURL, 'https://music.example/')
    assert.equal(config.params.q, 'song%5Bid%5D=5')
    return { status: 200, data: '<li class="track" data-title="a &amp;amp; b"></li>' }
  })
  assert.deepEqual(result.data, [{ title: 'a & b', year: '2022', id: '12345678901234567891' }])
  await assert.rejects(execute("require('constructor')", { method: 'probe' }, async() => {}), /unsupported/)
})

test('MF CommonJS compatibility exposes only isolated environment fields and lazy binary helpers', async() => {
  const { execute } = sandbox()
  const code = `
    const md5 = __musicfree_require('crypto-js/md5')
    const { Buffer: Polyfill } = require('buffer')
    module.exports.default = { platform: 'Compat', search(text) {
      const encoded = new TextEncoder().encode(text)
      return [md5('abc').toString(), new TextDecoder().decode(encoded),
        Buffer === Polyfill, Buffer.from(text).toString('base64'), atob(btoa('abc')),
        process.platform === env.os, typeof env.appVersion, env.getUserVariables(),
        typeof process.env.PATH, typeof process.exit, typeof process.binding, typeof process.mainModule]
    } }
  `
  const result = await execute(code, { method: 'search', args: ['音乐'] }, assert.fail)
  assert.deepEqual(result, ['900150983cd24fb0d6963f7d28e17f72', '音乐', true,
    Buffer.from('音乐').toString('base64'), 'abc', true, 'string', {}, 'undefined', 'undefined', 'undefined', 'undefined'])
  await assert.rejects(execute("__musicfree_require('fs')", { method: 'probe' }, assert.fail), /unsupported module/)
})

test('MF form posts, URLs and fetch share the limited transport', async() => {
  const { execute } = sandbox()
  const code = `
    const axios = require('axios')
    module.exports = { async search() {
      const url = new URL('/api?t=1', 'https://music.example')
      url.searchParams.append('t', 'a b')
      const form = new URLSearchParams({ q: '乐 +' })
      const { data } = await axios.post(url.href, form)
      const res = await fetch('https://music.example/list')
      return [url.searchParams.getAll('t'), data, res.ok, await res.json()]
    } }
  `
  const result = await execute(code, { method: 'search' }, async config => {
    if (config.method === 'POST') {
      assert.equal(config.url, 'https://music.example/api?t=1&t=a+b')
      assert.equal(config.data, 'q=%E4%B9%90+%2B')
      assert.match(config.headers['Content-Type'], /application\/x-www-form-urlencoded/)
      return { status: 200, data: 'ok' }
    }
    assert.equal(config.responseType, 'text')
    return { status: 200, data: '{"id":5}' }
  })
  assert.deepEqual(result, [['1', 'a b'], 'ok', true, { id: 5 }])
})

test('MF resolves nested lists, incomplete media, and lyric aliases without keeping details between calls', async t => {
  const fixture = require('./storage/helpers/test-storage-root').createTestStorageRoot('mf-compat')
  t.after(() => fixture.cleanup())
  const { execute } = sandbox()
  const { createService } = fromSource('main/modules/musicFree/service', {
    './adapter': fromSource('main/modules/musicFree/adapter'),
    './http': fromSource('main/modules/musicFree/http'),
    './library': fromSource('main/modules/musicFree/library'),
  })
  let details = 0
  const service = createService(path.join(fixture.path, 'plugins'), async(code, call) =>
    execute(code, call, async config => {
      assert.equal(config.url, 'https://music.example/info')
      return { status: 200, data: { key: ++details } }
    }))
  const file = path.join(fixture.path, 'plugin.js')
  fs.writeFileSync(file, `
    const song = { id: 7, name: 'Song', artists: [{ name: 'A' }, 'B'], album: { name: 'Album' }, duration: '1:03', cover: 'https://music.example/p' }
    module.exports = { platform: 'Test',
      search() { return { data: { list: [song], hasMore: true } } },
      importMusicSheet() { return { data: { musicList: [song] } } },
      async getMusicInfo(item) {
        if (item.platform !== this.platform) throw new Error('missing platform')
        return (await require('axios').get('https://music.example/info')).data
      },
      getMediaSource(item, q) {
        if (!item.key) throw new Error('missing key')
        if (q !== 'standard') return null
        return { data: { url: 'https://music.example/' + item.key, quality: '320k', requestHeaders: { 'User-Agent': 'OK', Cookie: 'private' } } }
      },
      getLyric() { return { lyric: '[00:01]test', tlyric: '[00:01]测试' } }
    }
  `)
  const [{ id }] = await service({ action: 'install', data: { alias: '' } }, file)
  const { songs: [song], isEnd } = await service({ action: 'search', data: { id, text: 'Song', page: 1 } })
  assert.equal(isEnd, false)
  assert.deepEqual([song.name, song.singer, song.interval, song.meta.albumName, song.meta.picUrl],
    ['Song', 'A、B', '01:03', 'Album', 'https://music.example/p'])
  assert.deepEqual(await service({ action: 'sheet', data: { id, url: 'https://music.example/list' } }), [song])
  const data = { id, track: song.meta.track, quality: 'flac24bit', strict: false }
  const media = await service({ action: 'media', data })
  assert.equal(media.url, 'https://music.example/1')
  assert.deepEqual(media.headers, { 'User-Agent': 'OK' })
  assert.equal(details, 1)
  await assert.rejects(service({ action: 'media', data: { ...data, strict: true } }))
  assert.equal(details, 2)
  assert.deepEqual(await service({ action: 'lyric', data }), { lyric: '[00:01]test', tlyric: '[00:01]测试' })
})

test('MF direct links avoid detail calls and raw or embedded lyrics are accepted', async() => {
  const { execute } = sandbox()
  const run = async(method, methods, item) => execute(`module.exports={${methods}}`, { method, args: [item, 'high'] }, assert.fail)
  const direct = await run('getMediaSource', 'getMusicInfo(){throw new Error("unused")}', { qualities: { high: 'https://a/b' } })
  assert.equal(direct.url, 'https://a/b')
  const fallback = await run('getMediaSource', 'getMusicInfo(){return {url:"https://a/c"}}', {})
  assert.equal(fallback.url, 'https://a/c')
  assert.equal((await run('getLyric', 'getLyric(){return "line"}', {})).rawLrc, 'line')
  assert.equal((await run('getLyric', '', { lyric: { rawLrc: 'embedded' } })).rawLrc, 'embedded')
})

test('MF signed URLs retain their original query, and lyrics from URLs use the sandbox transport', async() => {
  const { execute } = sandbox()
  const url = 'https://a.example/?signature=abc%20~&v=1'
  const plugin = 'module.exports={getLyric(){return {url:new URL(' + JSON.stringify(url) + ').href}}}'
  let calls = 0
  const result = await execute(plugin, { method: 'getLyric', args: [{}] }, async config => {
    calls++
    assert.equal(config.url, url)
    return { status: 200, data: '[00:00]LRC' }
  })
  assert.equal(result.rawLrc, '[00:00]LRC')
  assert.equal(calls, 1)
})

test('MF axios uses base paths, custom serializers, form encoding and bounded binary responses', async() => {
  const { EventEmitter } = require('node:events')
  const { Readable } = require('node:stream')
  const { execute } = sandbox()
  const requests = []
  const transport = {
    request(url, options, callback) {
      const req = new EventEmitter()
      req.end = body => {
        requests.push([url.href, body])
        const size = url.pathname.endsWith('big') ? 1024 * 1024 + 1 : 2
        callback(Object.assign(Readable.from([Buffer.alloc(size, 255)]), { statusCode: 200, headers: {} }))
      }
      return req
    },
  }
  const { request } = fromSource('main/modules/musicFree/http', {
    'node:dns/promises': { lookup: async() => ({ address: '8.8.8.8', family: 4 }) },
    'node:https': transport,
  })
  const code = `
    const api = require('axios').create({baseURL:'https://example.com/music/', responseType:'arraybuffer'})
    module.exports = { async search() {
      const res = await api.post('/info', { q: 'a b' }, {
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        params: { x: 2 }, paramsSerializer: params => 's=' + params.x + '%20~'
      })
      return Array.from(new Uint8Array(res.data))
    } }
  `
  assert.deepEqual(await execute(code, { method: 'search' }, request), [255, 255])
  assert.deepEqual(requests, [['https://example.com/music/info?s=2%20~', 'q=a+b']])
  await assert.rejects(execute(code.replace('/info', '/big'), { method: 'search' }, request), /too large/)
  await assert.rejects(fromSource('main/modules/musicFree/http').request({ url: 'http://127.0.0.1' }, new AbortController().signal), /private network/)
})

test('MF distinguishes milliseconds, seconds and protocol-relative artwork on real plugin shapes', () => {
  const { songsFrom } = fromSource('main/modules/musicFree/adapter')
  const songs = songsFrom('test', [
    { id: 1, title: 'Broadcast', duration: 2557174, artwork: '//media.example/p' },
    { id: 2, title: 'Song', duration: 178 },
    { id: 3, title: 'Short', duration: 31.97 },
  ])
  assert.deepEqual(songs.map(s => s.interval), ['42:37', '02:58', '00:31'])
  assert.equal(songs[0].meta.picUrl, 'https://media.example/p')
  assert.equal(JSON.parse(songs[0].meta.track).duration, 2557174)
})

test('MF decodes gzip and deflate with limits on both compressed and expanded payloads', async() => {
  const { EventEmitter } = require('node:events')
  const { Readable } = require('node:stream')
  const { gzipSync, deflateSync } = require('node:zlib')
  let encoding = 'gzip'
  let body = gzipSync('{"title":"春天"}')
  const { request } = fromSource('main/modules/musicFree/http', {
    'node:dns/promises': { lookup: async() => ({ address: '8.8.8.8', family: 4 }) },
    'node:https': {
      request(url, options, callback) {
        const req = new EventEmitter()
        req.end = () => callback(Object.assign(Readable.from([body]), { statusCode: 200, headers: { 'content-encoding': encoding } }))
        return req
      },
    },
  })
  const fetch = async() => request({ url: 'https://music.example' }, new AbortController().signal)
  assert.deepEqual((await fetch()).data, { title: '春天' })
  encoding = 'deflate'
  body = deflateSync('{"count":2}')
  assert.equal((await fetch()).data.count, 2)
  body = deflateSync(Buffer.alloc(2097153))
  await assert.rejects(fetch(), /too large/)
  body = Buffer.alloc(2097153)
  await assert.rejects(fetch(), /too large/)
})

test('MF proxy DNS is opt-in, HTTPS only, exact hostname only and checked again on redirect', async() => {
  const { EventEmitter } = require('node:events')
  const { Readable } = require('node:stream')
  let address = '198.18.0.15'
  let requests = 0
  let redirect = false
  const { configureProxyHosts, request } = fromSource('main/modules/musicFree/http', {
    'node:dns/promises': { lookup: async() => ({ address, family: 4 }) },
    'node:https': {
      request(url, options, callback) {
        requests++
        options.lookup(url.hostname, {}, (_, pinned) => assert.equal(pinned, address))
        const req = new EventEmitter()
        req.end = () => callback(Object.assign(Readable.from([]), redirect
          ? { statusCode: 302, headers: { location: 'https://other.example/path' } }
          : { statusCode: 200, headers: {} }))
        return req
      },
    },
  })
  const fetch = async(url = 'https://api.example') => request({ url }, new AbortController().signal)
  await assert.rejects(fetch(), /Fake-IP.*api.example/)
  configureProxyHosts('API.example, *.example, 198.18.0.15, localhost, dev.local')
  assert.equal((await fetch()).status, 200)
  for (const url of ['http://api.example', 'https://api.example:8888', 'https://other.example', 'https://sub.api.example',
    'https://198.18.0.15', 'https://localhost', 'https://dev.local']) await assert.rejects(fetch(url))
  redirect = true
  await assert.rejects(fetch(), /Fake-IP.*other.example/)
  for (address of ['127.0.0.1', '192.168.0.1', '169.254.169.254', '::ffff:127.0.0.1', '10.0.0.1']) await assert.rejects(fetch(), /private network/)
  assert.equal(requests, 2)
})

const pluginFixture = async(t, source, request = assert.fail) => {
  const fixture = require('./storage/helpers/test-storage-root').createTestStorageRoot('mf-plugin-shapes')
  t.after(() => fixture.cleanup())
  const { execute } = sandbox()
  const { createService } = fromSource('main/modules/musicFree/service', {
    './adapter': fromSource('main/modules/musicFree/adapter'),
    './http': fromSource('main/modules/musicFree/http'),
    './library': fromSource('main/modules/musicFree/library'),
  })
  const calls = []
  const service = createService(path.join(fixture.path, 'plugins'), async(code, call) => {
    calls.push(call.method)
    return execute(code, call, request)
  })
  const file = path.join(fixture.path, 'plugin.js')
  fs.writeFileSync(file, 'module.exports = { platform: "Plugin", ' + source + ' }')
  const [{ id }] = await service({ action: 'install', data: { alias: '' } }, file)
  return { calls, submit: async(action, data) => service({ action, data: { id, ...data } }) }
}

test('MF standard-only sources work at default quality in one VM without claiming 320K or weakening strict mode', async t => {
  const { submit, calls } = await pluginFixture(t, `
    search() { return [] },
    getMediaSource(item, tier) {
      if (tier === 'low' && item.id === 2) throw Error('network failure')
      if (tier === 'low' && item.id === 3) return { url: undefined }
      if (tier !== 'standard') return
      return { url: 'https://audio.example/song', quality: item.quality }
    }
  `)
  const data = { track: '{"id":1}', quality: '128k', strict: false }
  const media = await submit('media', data)
  assert.equal(media.quality, '128k')
  assert.equal(media.reportedQuality, undefined)
  assert.deepEqual(calls, ['probe', 'getMediaSource'])
  await assert.rejects(submit('media', { ...data, strict: true, track: '{"id":1,"quality":"128k"}' }))
  await assert.rejects(submit('media', { ...data, track: '{"id":1,"quality":"320k"}' }))
  await assert.rejects(submit('media', { ...data, track: '{"id":2}' }), /network failure/)
  assert.equal((await submit('media', { ...data, track: '{"id":3}' })).url, 'https://audio.example/song')
})

test('MF lyric-only and album-only plugins use their declared types and load details on demand', async t => {
  const lyrics = await pluginFixture(t, `
    supportedSearchType: ['lyric'],
    search(q, page, type) { if (type === 'lyric') return { data: [{ id: 'a', title: q }] } },
    getLyric(item) { return { rawLrc: item.title } }
  `)
  const query = { text: 'Song', page: 1 }
  const result = await lyrics.submit('search', query)
  assert.equal(result.kind, 'lyric')
  assert.deepEqual(lyrics.calls, ['probe', 'search'])
  assert.equal((await lyrics.submit('lyric', { track: result.songs[0].meta.track })).lyric, 'Song')
  const albums = await pluginFixture(t, `
    supportedSearchType: ['album', 'artist'],
    search(q, page, type) { if (type === 'album') return { isEnd: false, data: [{ id: 9, title: q, extra: 'ok' }] } },
    getAlbumInfo(item, page) { return { musicList: [{ id: page, title: item.extra, artist: item.platform }], isEnd: page === 2 } }
  `)
  const list = await albums.submit('search', query)
  assert.equal(list.kind, 'album')
  assert.equal(list.isEnd, false)
  assert.deepEqual(albums.calls, ['probe', 'search'])
  const page = await albums.submit('album', { track: list.songs[0].meta.track, page: 2 })
  assert.equal(page.songs[0].name, 'ok')
  assert.equal(page.songs[0].singer, 'Plugin')
  assert.equal(page.isEnd, true)
  await assert.rejects(albums.submit('album', { track: 'x'.repeat(8193), page: 2 }), /invalid track/)
  await assert.rejects(albums.submit('album', { track: '{"id":9}', page: 0 }), /invalid query/)
})

test('MF does not send HLS playlists to the audio element or download writer and can try a direct lower tier', async() => {
  const { resolveMedia } = fromSource('main/modules/musicFree/adapter')
  const hls = { url: 'https://media.example/sound/hls.m3u8?token=test', quality: '320k' }
  await assert.rejects(resolveMedia('320k', true, async() => hls), /HLS/)
  const direct = await resolveMedia('320k', false, async tier => tier === 'standard' ? hls : { url: 'https://media.example/music.mp3' })
  assert.equal(direct.url, 'https://media.example/music.mp3')
})

test('MF does not repeat a network lookup when low already queried the provider', async() => {
  let calls = 0
  const { execute } = sandbox()
  const code = `module.exports = { async getMediaSource(song, tier) {
    await require('axios').get('https://music.example/' + tier)
  } }`
  const result = await execute(code, { method: 'getMediaSource', args: [{}, 'low', { allowStandard: true }] }, async() => {
    calls++
    return { status: 200, data: null }
  })
  assert.equal(result.url, undefined)
  assert.equal(calls, 1)
})

test('MF search opens one album page and discards a lyric preview after switching plugins', async() => {
  const { loadVueSfc } = require('../scripts/test-utils/load-vue-sfc')
  const vue = require('vue')
  const dialogs = []
  const calls = []
  let finish
  let unmount
  const text = vue.ref('Song')
  const song = { id: 'item', name: 'Name', meta: { track: '{"id":1}' } }
  const { default: component } = loadVueSfc(path.resolve(__dirname, '../src/renderer/views/Search/MusicFreeSearch.vue'), {
    '@common/utils/vueTools': { ...vue, onBeforeUnmount: fn => { unmount = fn } },
    '@common/musicFree': fromSource('common/musicFree'),
    '@common/utils/electron': { openUrl: assert.fail },
    '@common/utils/vueRouter': { useRouter() {} },
    '@renderer/store/search/state': { searchText: text },
    '@renderer/store/search/action': { addHistoryWord() {} },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/plugins/Dialog': { dialog: async message => dialogs.push(message) },
    '@renderer/utils/ipc': {
      async musicFree(action, data) {
        if (action == 'list') return [{ id: 'album', search: true }, { id: 'lyric', search: true }, { id: 'tags', categories: true }]
        calls.push([action == 'browse' ? data.kind : action, data.page])
        if (action == 'browse') {
          assert.equal(data.text, undefined)
          const kind = { categories: 'category', category: 'playlist' }[data.kind]
          return { kind, songs: [song], isEnd: false }
        }
        if (action == 'search') return { kind: data.id, songs: [song], isEnd: false }
        if (action == 'album') return { songs: [{ ...song, id: 'track' }], isEnd: false }
        if (action == 'lyric') return new Promise(resolve => { finish = resolve })
        assert.fail(action)
      },
    },
    './MusicList/useList': { playSearchSong: assert.fail },
  })
  const scope = vue.effectScope()
  const state = scope.run(() => component.setup({ dual: true }, { expose() {} }))
  const settle = async() => new Promise(resolve => setImmediate(resolve))
  try {
    await settle()
    await state.loadPage(2)
    await state.openResult(song)
    assert.equal(state.kind.value, undefined)
    assert.deepEqual(state.songs.value.map(item => item.id), ['track'])
    await state.loadPage(2)
    await state.backToParent()
    assert.equal(state.kind.value, 'album')
    assert.deepEqual(calls.slice(-3), [['album', 1], ['album', 2], ['search', 2]])
    state.id.value = 'lyric'
    await settle()
    const first = state.openResult(song)
    finish({ lyric: 'words', tlyric: '' })
    await first
    assert.deepEqual(dialogs, [{ message: 'words', selection: true }])
    const snippet = state.openResult(song)
    finish({ lyric: '', tlyric: '', excerpt: 'partial' })
    await snippet
    assert.deepEqual(dialogs[1], { message: 'mf__excerpt\n\npartial', selection: true })
    const pending = state.openResult(song)
    state.id.value = 'album'
    await settle()
    finish({ lyric: 'old', tlyric: '' })
    await pending
    assert.equal(dialogs.length, 2)
    assert.equal(state.parentEntry.value, undefined)
    text.value = ''
    state.id.value = 'tags'
    await settle()
    assert.equal(state.kind.value, 'category')
    await state.openResult(song)
    await state.loadPage(2)
    await state.openResult(song)
    assert.equal(state.kind.value, undefined)
    assert.equal(state.parents.value.length, 2)
    assert.ok(state.parents.value.every(item => !('songs' in item)))
    text.value = 'another'
    await settle()
    await state.backToParent()
    await state.backToParent()
    assert.deepEqual(calls.slice(-6), [
      ['categories', 1], ['category', 1], ['category', 2], ['playlist', 1], ['category', 2], ['categories', 1],
    ])
  } finally {
    unmount()
    scope.stop()
  }
})

test('MF NetEase radio pages keep the playback ID, attach bounded descriptions by song ID and use the real last page', async t => {
  const { submit, calls } = await pluginFixture(t, `
    platform: '网易云电台', version: '0.0.2', supportedSearchType: ['album'],
    async search() {
      const { data } = await require('axios').post('https://music.163.com/weapi/search/get')
      return { data: data.result.djRadios, isEnd: false }
    },
    async getAlbumInfo() {
      const { data } = await require('axios').post('https://music.163.com/weapi/dj/program/byradio')
      return { musicList: data.programs.slice(1).reverse().map(p => p.mainSong), isEnd: false }
    },
    getLyric() { throw Error('wrong ID') }
  `, async({ url }) => ({
    status: 200,
    data: url.endsWith('/get')
      ? { result: { djRadiosCount: 31, djRadios: [{ id: 5, title: 'station' }] } }
      : {
          more: false,
          programs: [
            { mainSong: { id: 6 }, description: 'filtered' },
            { mainSong: { id: 7, title: 'A' }, description: 'https://example.org/text' },
            { mainSong: { id: 8, title: 'B' }, description: '音'.repeat(10000) },
            { mainSong: { id: 9, title: 'C', value: 'x'.repeat(8100) }, description: 'x'.repeat(500) },
          ],
        },
  }))
  assert.equal((await submit('search', { text: 'radio', page: 1 })).isEnd, false)
  const last = await submit('search', { text: 'radio', page: 2 })
  assert.equal(last.isEnd, true)
  const page = await submit('album', { track: last.songs[0].meta.track, page: 1 })
  assert.equal(page.isEnd, true)
  assert.deepEqual(page.songs.map(s => s.meta.songId), [9, 8, 7])
  assert.ok(page.songs.every(s => Buffer.byteLength(s.meta.track) <= 8192))
  assert.equal((await submit('lyric', { track: page.songs[2].meta.track })).lyric, 'https://example.org/text')
  assert.equal((await submit('lyric', { track: page.songs[1].meta.track })).lyric.length, 1024)
  assert.deepEqual(calls, ['probe', 'search', 'search', 'getAlbumInfo'])
})

test('MF legacy lrcgc parses sibling rows and pages once, upgrades canonical links and keeps excerpts out of lyrics', async t => {
  const requests = []
  const row = (id, name) => '<dt><a href="http://www.lrcgc.com/lyric-1-' + id + '.html">' + name +
    '</a></dt><dd><p>short <em>preview</em></p><small>歌手：S</small></dd>'
  const { submit } = await pluginFixture(t, `
    platform: '歌词千寻', version: '0.0.0', supportedSearchType: ['lyric'],
    async search(q) {
      const $ = require('cheerio').load((await require('axios').get('https://so.lrcgc.com/', { params: { q } })).data)
      const link = $('.resultWrap dl dt a').first()
      return { data: [{ title: link.text(), id: link.attr('href') }], isEnd: true }
    },
    async getLyric(item) { return { rawLrc: (await require('axios').get(item.id)).data } }
  `, async({ url, params }) => {
    requests.push({ url, params })
    if (url == 'https://so.lrcgc.com/') {
      return {
        status: 200,
        data: '<div class="resultWrap"><dl>' + row(1, 'A') + '</dl>' + row(2, 'B') +
        row(3, 'C') + row(4, 'D').replace('www.lrcgc.com', 'host.invalid') + '</div><div class="pagination"><a href="/?q=A&amp;p=3">3</a></div>',
      }
    }
    if (url.endsWith('-3.html')) throw Error('unavailable')
    return { status: 200, data: url.endsWith('-1.html') ? 'full lyric' : '' }
  })
  const { songs, isEnd } = await submit('search', { text: 'A', page: 2 })
  assert.deepEqual(songs.map(s => s.name), ['A', 'B', 'C'])
  assert.equal(songs[1].singer, 'S')
  assert.equal(isEnd, false)
  assert.deepEqual(requests[0].params, { q: 'A', p: 2 })
  const lyrics = async i => submit('lyric', { track: songs[i].meta.track })
  assert.deepEqual(await lyrics(0), { lyric: 'full lyric', tlyric: '' })
  for (const i of [1, 2]) assert.deepEqual(await lyrics(i), { lyric: '', tlyric: '', excerpt: 'short preview' })
  assert.equal(requests.length, 4)
  assert.ok(requests.every(r => r.url.startsWith('https://')))
  await submit('lyric', { track: '{"id":"http://www.lrcgc.com/lyric-1-1.html"}' })
  assert.equal(requests.at(-1).url, 'https://www.lrcgc.com/lyric-1-1.html')
})

test('MF music plugins offering albums keep music as the default and open albums only on request', async t => {
  const { submit } = await pluginFixture(t, `
    platform: '猫耳FM', version: '0.1.4', supportedSearchType: ['music', 'album'],
    search(q, page, type) { return { data: [{ id: '24', title: type, duration: 51234 }] } },
    async getAlbumInfo() {
      const response = await require('axios').get('https://www.missevan.com/dramaapi/getdrama')
      return { musicList: response.data.info.episodes.episode.filter(e => e.pay_type === 0).map(e => ({
        id: e.id, title: e.soundstr, duration: e.duration
      })) }
    }
  `, async() => ({
    status: 200,
    data: {
      info: {
        episodes: {
          episode: [
            { id: 2, sound_id: 42, soundstr: 'episode', duration: 42123, pay_type: 0 },
            { id: 3, sound_id: 43, soundstr: 'paid', duration: 80000, pay_type: 1 },
          ],
        },
      },
    },
  }))
  const search = { text: 'audio', page: 1 }
  const music = await submit('search', search)
  assert.equal(music.songs[0].name, 'music')
  assert.equal(music.songs[0].interval, '00:51')
  const albums = await submit('search', { ...search, type: 'album' })
  assert.equal(albums.kind, 'album')
  const episodes = await submit('album', { track: albums.songs[0].meta.track, page: 1 })
  assert.deepEqual(episodes.songs.map(s => s.meta.songId), [42])
  assert.equal(episodes.songs[0].interval, '00:42')
  assert.equal(episodes.songs[0].meta.albumName, 'album')
  assert.equal(fromSource('common/musicFree').getMFDetailPage(episodes.songs[0]), 'https://www.missevan.com/sound/player?id=42')
})

test('MF Udio queries escape JSON, reuse embedded text and only expose fixed official detail links', async t => {
  const uuid = '711c7c5a-5724-427d-a39f-8eabe1f5a5f1'
  const { submit, calls } = await pluginFixture(t, `
    platform: 'udio', version: '0.0.0',
    search(q) {
      const title = JSON.parse('{"text":"' + q + '"}').text
      return [{ id: '${uuid}', title, rawLrc: 'words', url: 'https://media.example/song.mp3' }]
    },
    getLyric() { throw Error('should not call') }
  `)
  const text = 'song "new" \\ query'
  const { songs: [song] } = await submit('search', { text, page: 1 })
  assert.equal(song.name, text)
  assert.deepEqual(await submit('lyric', { track: song.meta.track }), { lyric: 'words', tlyric: '' })
  assert.deepEqual(calls, ['probe', 'search'])
  const { getMFDetailPage } = fromSource('common/musicFree')
  assert.equal(getMFDetailPage(song), 'https://www.udio.com/songs/' + uuid)
  const { sanitizePlayableTrack } = fromSource('common/storage/playbackValidation')
  const { toNewMusicInfo, toOldMusicInfo } = fromSource('common/utils/tools')
  const saved = sanitizePlayableTrack(toNewMusicInfo(toOldMusicInfo(song)))
  assert.equal(getMFDetailPage(saved), getMFDetailPage(song))
  assert.equal(sanitizePlayableTrack({ ...song, meta: { ...song.meta, platform: 'other' } }).meta.platform, undefined)
  const getPage = (platform, songId) => getMFDetailPage({ source: 'mf', meta: { platform, songId } })
  assert.equal(getPage('猫耳FM', '123'), 'https://www.missevan.com/sound/player?id=123')
  assert.equal(getPage('猫耳FM', '123&url=https://other.example'), undefined)
  assert.equal(getPage('udio', uuid + '/..'), undefined)
  assert.equal(getPage('other', uuid), undefined)
  assert.equal(getMFDetailPage({ ...song, source: 'kw' }), undefined)
})

test('MF provider workarounds leave updated plugins in control of lyrics, durations and queries', async t => {
  const dj = await pluginFixture(t, `
    platform: '网易云电台', version: '1.0.0', search() { return [] },
    getLyric() { return 'updated description' }
  `)
  const { lyric } = await dj.submit('lyric', { track: '{"id":7,"__lxDescription":"stale"}' })
  assert.equal(lyric, 'updated description')
  for (const platform of ['猫耳FM', 'udio']) {
    const { submit } = await pluginFixture(t, `
      platform: '${platform}', version: '1.0.0',
      search(q) { return [{ id: 7, title: q, duration: 61 }] }
    `)
    const { songs } = await submit('search', { text: '"song"', page: 1 })
    assert.equal(songs[0].name, '"song"')
    assert.equal(songs[0].interval, '01:01')
  }
})

test('MF charts-only plugins load groups without prefetch and preserve the original detail key', async t => {
  const { submit, calls } = await pluginFixture(t, `
    getTopLists() { return [{ title: 'Daily', data: [{ id: 0, title: 'Top', period: 'A' }] }, { title: 'Empty', data: [] }] },
    getTopListDetail(item, page) {
      if (item.period !== 'A' || item.id !== 0 || item.platform !== 'Plugin') throw Error('bad chart')
      return { musicList: [{ id: 1, title: 'Song ' + page, url: 'https://audio.example/file' }], isEnd: page === 2 }
    }
  `)
  const info = await submit('list')
  assert.equal(info[0].charts, true)
  assert.equal(info[0].search, false)
  const charts = await submit('browse', { kind: 'charts', page: 1 })
  assert.equal(charts.kind, 'chart')
  assert.equal(charts.songs[0].meta.albumName, 'Daily')
  assert.deepEqual(calls, ['probe', 'getTopLists'])
  const track = charts.songs[0].meta.track
  const result = await submit('browse', { kind: 'chart', page: 2, track })
  assert.equal(result.songs[0].name, 'Song 2')
  assert.equal(result.isEnd, true)
  assert.equal(result.kind, undefined)
  await assert.rejects(submit('browse', { kind: 'category', page: 1, track }), /unsupported/)
  await assert.rejects(submit('browse', { kind: 'chart', page: 0, track }), /invalid/)
  await assert.rejects(submit('browse', { kind: 'getMediaSource', page: 1, track }), /unsupported/)
})

test('MF 5sing charts handle omitted tbody and HTTPS on the two legacy public endpoints', async t => {
  const urls = []
  const { submit } = await pluginFixture(t, `
    platform: '5sing', version: '0.0.3',
    getTopLists() { return [{ data: [{ title: 'Original', id: '/' }] }] },
    async getTopListDetail(top) {
      const { data } = await require('axios').get('http://5sing.kugou.com/top' + top.id)
      const $ = require('cheerio').load(data)
      return { musicList: $('.rank_view tbody').children('tr').map((i, row) => ({ id: i, title: $(row).text() })).get() }
    },
    async getLyric() { return (await require('axios').get('http://5sing.kugou.com/fm/m/json/lrc')).data }
  `, async config => {
    urls.push(config.url)
    return { status: 200, data: config.url.endsWith('/lrc') ? 'words' : '<div class="rank_view"><table><tr><td>Song</td></tr></table></div>' }
  })
  const charts = await submit('browse', { kind: 'charts', page: 1 })
  const page = await submit('browse', { kind: 'chart', page: 1, track: charts.songs[0].meta.track })
  assert.equal(page.songs[0].name, 'Song')
  assert.equal((await submit('lyric', { track: page.songs[0].meta.track })).lyric, 'words')
  assert.deepEqual(urls, ['https://5sing.kugou.com/top/', 'https://5sing.kugou.com/fm/m/json/lrc'])
})

test('MF playlist-only plugins navigate categories and pages without retaining grouped lists', async t => {
  const { submit, calls } = await pluginFixture(t, `
    getRecommendSheetTags() {
      const item = { id: 'a', title: 'Tag' }
      return { pinned: [item], data: [{ title: 'Group', data: [item, { id: 'b', title: 'B' }] }] }
    },
    getRecommendSheetsByTag(tag, p) {
      return { data: [{ id: tag.id + p, title: 'Collection', key: 3 }], isEnd: false }
    },
    getMusicSheetInfo(sheet, p) { return { musicList: [{ id: 2, title: sheet.id + '/' + sheet.key + '/' + p }] } }
  `)
  assert.equal((await submit('list'))[0].categories, true)
  const tags = await submit('browse', { kind: 'categories', page: 1 })
  assert.equal(tags.kind, 'category')
  assert.deepEqual(tags.songs.map(s => s.name), ['Tag', 'B'])
  const sheets = await submit('browse', { kind: 'category', page: 2, track: tags.songs[0].meta.track })
  assert.equal(sheets.kind, 'playlist')
  assert.equal(sheets.isEnd, false)
  const page = await submit('browse', { kind: 'playlist', page: 1, track: sheets.songs[0].meta.track })
  assert.equal(page.songs[0].name, 'a2/3/1')
  assert.deepEqual(calls, ['probe', 'getRecommendSheetTags', 'getRecommendSheetsByTag', 'getMusicSheetInfo'])
})

test('MF mixed lyric search is opt-in and QQ lyric detail requests retain their signed query over HTTPS', async t => {
  const { submit } = await pluginFixture(t, `
    platform: 'QQ歌词', version: '0.2.3', supportedSearchType: ['music', 'lyric'],
    search(q, p, type) { return { data: [{ id: 1, title: type }] } },
    async getLyric() { return (await require('axios').get('http://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?mid=a%2Fb')).data }
  `, async({ url }) => ({ status: 200, data: url === 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?mid=a%2Fb' ? 'text' : 'bad' }))
  assert.equal((await submit('list'))[0].lyricSearch, true)
  const query = { text: '晴天', page: 1 }
  assert.equal((await submit('search', query)).songs[0].name, 'music')
  const result = await submit('search', { ...query, type: 'lyric' })
  assert.equal(result.kind, 'lyric')
  assert.equal(result.songs[0].name, 'lyric')
  assert.equal((await submit('lyric', { track: result.songs[0].meta.track })).lyric, 'text')
})

test('MF Suno skips the startup example, reads a requested chart once and never plays a forbidden placeholder', async t => {
  const calls = []
  const key = 'b3142399-f73e-4fc7-b5da-738cf6957e6f'
  const song = { id: key, title: 'Song', rawLrc: 'lyrics', url: 'https://studio-api.prod.suno.com/api/forbidden' }
  const { submit } = await pluginFixture(t, `
    platform: 'suno', version: '0.0.0',
    sample: require('axios').get('https://studio-api.suno.ai/api/playlist/1ac7823f-8faf-474f-b14c-e4f7c7bb373f/?page=0'),
    getTopLists() { return [{ title: 'Hits', data: [{ id: '${key}', title: 'Week' }] }] },
    async getTopListDetail(top) {
      return (await require('axios').get('https://studio-api.suno.ai/api/playlist/' + top.id + '/?page=0', { headers: { Cookie: 'do-not-forward' } })).data
    },
    getLyric() { throw Error('extra call') }
  `, async config => {
    calls.push(config)
    const long = { ...song, id: '1234' + key.slice(4), rawLrc: '歌'.repeat(4000) }
    const unnamed = { ...song, id: '5678' + key.slice(4), title: '' }
    return { status: 200, data: { musicList: [song, long, unnamed] } }
  })
  const charts = await submit('browse', { kind: 'charts', page: 1 })
  assert.equal(calls.length, 0)
  const result = await submit('browse', { kind: 'chart', page: 1, track: charts.songs[0].meta.track })
  assert.equal(result.kind, 'lyric')
  const track = result.songs[0].meta.track
  assert.equal((await submit('lyric', { track })).lyric, 'lyrics')
  assert.equal(result.songs.length, 3)
  assert.ok(result.songs.every(item => Buffer.byteLength(item.meta.track) <= 8192))
  const text = await submit('lyric', { track: result.songs[1].meta.track })
  assert.equal(text.lyric, '')
  assert.equal(text.excerpt, '歌'.repeat(1024))
  assert.match(result.songs[2].name, /5678/)
  await assert.rejects(submit('media', { track, quality: '128k', strict: false }), /audio unavailable/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://studio-api.prod.suno.com/api/playlist/' + key + '/?page=0')
  assert.deepEqual(calls[0].headers, {})
  assert.equal(fromSource('common/musicFree').getMFDetailPage(result.songs[0], 'suno'), 'https://suno.com/song/' + key)
})

test('MF CCTV uses the upstream page counts and accepts only canonical episode links', async t => {
  const path = '/2026/12/14/VIDAabc123.shtml?guid=' + 'a'.repeat(32)
  const { submit } = await pluginFixture(t, `
    platform: 'CCTV听音', version: '0.0.1',
    getRecommendSheetTags() { return { pinned: [{ id: 1, title: '栏目' }], data: [{ id: 2, title: 'Class' }] } },
    async getRecommendSheetsByTag() {
      const r = await require('axios').get('https://api.cntv.cn/newVideoset/getVideoAlbumListByPageIdTvty?p=1')
      return { data: r.data.data.list, isEnd: false }
    },
    async getMusicSheetInfo() {
      const r = await require('axios').get('https://api.cntv.cn/NewVideo/getVideoListByAlbumIdNew?p=2')
      return { musicList: r.data.data.list.map(({ id, title }) => ({ id, title })), isEnd: false }
    }
  `, async({ url }) => ({
    status: 200,
    data: { data: { total: url.endsWith('p=1') ? 1 : 101, list: [{ id: 'video', title: 'Program', length: '00:37:59', brief: 'Intro'.repeat(250), url: 'https://tv.cctv.com' + path }] } },
  }))
  const tags = await submit('browse', { kind: 'categories', page: 1 })
  assert.deepEqual(tags.songs.map(s => s.name), ['Class'])
  const list = await submit('browse', { kind: 'category', page: 1, track: tags.songs[0].meta.track })
  assert.equal(list.isEnd, true)
  const items = await submit('browse', { kind: 'playlist', page: 2, track: list.songs[0].meta.track })
  assert.equal(items.isEnd, true)
  assert.equal(items.kind, 'official')
  const { getMFDetailPage } = fromSource('common/musicFree')
  const song = items.songs[0]
  assert.equal(getMFDetailPage(song, 'CCTV听音'), 'https://tv.cctv.com' + path)
  assert.equal(song.interval, '37:59')
  assert.equal((await submit('lyric', { track: song.meta.track })).lyric, 'Intro'.repeat(250).slice(0, 512))
  song.meta.track = JSON.stringify({ __lxProgramPage: '//other.example' + path })
  assert.equal(getMFDetailPage(song, 'CCTV听音'), undefined)
})

test('MF grouped catalogs cap the selected rows before returning them and reject incomplete providers', async t => {
  const { submit } = await pluginFixture(t, `
    getTopLists() {
      return Array.from({ length: 10 }, (_, i) => ({
        title: 'Group ' + i,
        data: Array.from({ length: 75 }, (_, j) => ({ title: 'Entry ' + j, id: i * 75 + j }))
      }))
    },
    getTopListDetail() { throw Error('unexpected prefetch') }
  `)
  const { songs } = await submit('browse', { kind: 'charts', page: 1 })
  assert.equal(songs.length, 500)
  assert.equal(songs.at(-1).meta.songId, 499)
  assert.ok(songs.every(song => Buffer.byteLength(song.meta.track) < 100))
  await assert.rejects(pluginFixture(t, 'getTopLists() { return [] }'), /unsupported/)
  await assert.rejects(pluginFixture(t, 'getRecommendSheetTags() {}, getRecommendSheetsByTag() {}'), /unsupported/)
})

test('MF 5sing moves just the retired search and album GETs to HTTPS without forwarding credentials', async t => {
  const requests = []
  const { submit } = await pluginFixture(t, `
    platform: '5sing', version: '0.0.3', supportedSearchType: ['music', 'album'],
    getLyric() { return { rawLrc: '无' } },
    async search(keyword, page) {
      return (await require('axios').get('http://search.5sing.kugou.com/home/json', {
        params: { keyword, page, type: 1 }, headers: { Cookie: 'private' },
      })).data
    },
    async getAlbumInfo({ id }) {
      return (await require('axios').get('http://service.5sing.kugou.com/song/getPlayListSong', {
        params: { id }, headers: { Authorization: 'private' },
      })).data
    }
  `, async request => {
    requests.push(request)
    return { status: 200, data: [{ id: 23, title: 'Song' }] }
  })
  const albums = await submit('search', { text: '春天', type: 'album', page: 2 })
  await submit('album', { track: albums.songs[0].meta.track, page: 1 })
  assert.deepEqual(requests.map(r => r.url), ['https://5ssearch.kugou.com/home/json', 'https://5sservice.kugou.com/song/getPlayListSong'])
  assert.deepEqual(requests.map(r => r.params), [{ keyword: '春天', page: 2, type: 1 }, { id: 23 }])
  assert.ok(requests.every(r => !JSON.stringify(r.headers).includes('private')))
  assert.equal((await submit('lyric', { track: '{"id":23}' })).lyric, '')
})

test('MF htqyy returns a single requested chart page and stops the legacy all-pages loop', async t => {
  const requests = []
  const { submit } = await pluginFixture(t, `
    platform: '好听轻音乐', version: '0.1.2',
    getTopLists() { return [] },
    getMediaSource() { throw Error('wrong path') },
    async getTopListDetail({ id }) {
      const musicList = []
      for (let i = 0; i < 3; i++) {
        const url = 'http://www.htqyy.com/top/' + (i ? 'musicList/' + id + '?pageIndex=' + i + '&pageSize=20' : id)
        const res = id === 'gedan' ? await require('axios').post(url, { pageIndex: i, pageSize: 20 }) : await require('axios').get(url)
        const page = res.data || []
        musicList.push(...page)
        if (page.length < 20) break
      }
      return { musicList }
    }
  `, async request => {
    requests.push(request)
    if (request.url === 'http://www.htqyy.com/gedan/play/1') return { status: 200, data: 'var mp3="http://f5.htcyy.com/gedan/play9/1/mp3/15";' }
    const count = request.url.includes('gedan') ? 3 : 20
    return { status: 200, data: Array.from({ length: count }, (_, id) => ({ id, title: 'Song ' + id })) }
  })
  const chart = (id, page) => submit('browse', { kind: 'chart', page, track: JSON.stringify({ id }) })
  assert.equal((await chart('hot', 1)).isEnd, false)
  assert.equal((await chart('hot', 3)).songs.length, 20)
  const gedan = await chart('gedan', 2)
  assert.equal(gedan.isEnd, true)
  assert.deepEqual(requests.map(r => r.url), [
    'http://www.htqyy.com/top/hot',
    'http://www.htqyy.com/top/musicList/hot?pageIndex=2&pageSize=20',
    'http://www.htqyy.com/top/musicList/gedan',
  ])
  assert.equal(requests[2].data.pageIndex, 1)
  assert.equal(requests[2].headers['Content-Type'], 'application/x-www-form-urlencoded')
  const media = await submit('media', { track: gedan.songs[1].meta.track, quality: '128k', strict: false })
  assert.equal(media.url, 'http://f5.htcyy.com/gedan/play9/1/mp3/15')
  const last = await submit('browse', { kind: 'chart', page: 25, track: '{"id":"hot","title":"热播榜 TOP500"}' })
  assert.equal(last.isEnd, true)
})

test('MF Kuaishou uses the returned cursor, drops blocked rows and stores one usable representation', async t => {
  const cursors = []
  const first = 'https://media.example/one.mp4'
  const { submit } = await pluginFixture(t, `
    platform: '快手', version: '0.0.2',
    async search(text, page) {
      const res = await require('axios').post('https://www.kuaishou.com/graphql', { variables: { pcursor: String(page - 1) } })
      const data = res.data.data.visionSearchPhoto
      return { isEnd: data.pcursor === 'no_more', data: data.feeds.map(({ photo, author }) => ({
        id: photo.id, title: photo.caption, artist: author.name, artwork: photo.coverUrl || photo.photoUrl, manifest: photo.manifest,
      })) }
    },
    getMediaSource(item) { return { url: item.manifest.adaptationSet[0].representation[0].url } }
  `, async config => {
    cursors.push(config.data.variables.pcursor)
    const feeds = [
      { photo: { id: 'a', originCaption: 'One', duration: 13000, manifest: JSON.stringify({ padding: 'x'.repeat(9000), adaptationSet: [{ representation: [{}, { url: first }] }] }) } },
      { photo: { id: 'b', caption: 'Two', manifest: 'invalid', photoUrl: 'https://media.example/two.mp4' } },
      { photo: { id: 'blocked', caption: 'Blocked', musicBlocked: true, photoUrl: first } },
      null,
    ]
    return { status: 200, data: { data: { visionSearchPhoto: { feeds, pcursor: cursors.length === 1 ? 'next-42' : 'no_more' } } } }
  })
  const page = await submit('search', { text: 'test', page: 1 })
  assert.deepEqual(page.songs.map(item => item.name), ['One', 'Two'])
  assert.equal(page.songs[0].interval, '00:13')
  assert.equal(page.songs[1].meta.picUrl, undefined)
  assert.ok(page.songs.every(s => s.meta.track.length < 300))
  const media = await submit('media', { track: page.songs[0].meta.track, quality: '128k', strict: false })
  assert.equal(media.url, first)
  const end = await submit('search', { text: 'test', page: 2, cursor: page.nextCursor })
  assert.deepEqual(cursors, ['0', 'next-42'])
  assert.equal(end.nextCursor, undefined)
  assert.equal(end.isEnd, true)
})

test('MF Yinyuetai survives empty responses and passes the last ID across isolated searches', async t => {
  const requests = []
  const { submit } = await pluginFixture(t, `
    platform: '音悦台', version: '0.0.1',
    async search() {
      const res = await require('axios').request({
        url: 'https://search-api.yinyuetai.com/search/get_search_result.json', method: 'post',
        headers: { referrer: 'https://www.yinyuetai.com/' }, data: JSON.stringify({ sinceId: 0 })
      })
      const list = res.data.data
      const last = list[list.length - 1].id
      return { isEnd: false, data: list.map(item => ({ id: item.id, title: item.title, urls: item.fullClip.urls })) }
    },
    getMediaSource(item, tier) {
      return { url: tier === 'standard' ? item.urls.find(v => v.streamType === 5).url : undefined }
    }
  `, async config => {
    requests.push(config)
    const urls = [{ streamType: '5', url: 'https://media.example/song', extra: 'x'.repeat(9000) }]
    const data = requests.length > 1 ? [] : [{ id: 721, title: 'MV', fullClip: { urls } }]
    return { status: 200, data: { data } }
  })
  const page = await submit('search', { text: 'test', page: 1 })
  assert.equal(page.nextCursor, 721)
  assert.equal(requests[0].headers.Referer, 'https://www.yinyuetai.com/')
  const media = await submit('media', { track: page.songs[0].meta.track, quality: '128k', strict: false })
  assert.equal(media.url, 'https://media.example/song')
  const last = await submit('search', { text: 'test', page: 2, cursor: page.nextCursor })
  assert.equal(JSON.parse(requests[1].data).sinceId, 721)
  assert.deepEqual(last, { songs: [], isEnd: true })
  await assert.rejects(submit('search', { text: 'test', page: 2, cursor: 'x'.repeat(129) }), /cursor/)
  assert.equal(requests.length, 2)
})

test('MF search links use only fixed HTTPS origins and treat the search text as a single parameter', () => {
  const { getMFSearchPage } = fromSource('common/musicFree')
  const text = '钢琴 &next=https://other.example/#?'
  const ks = new URL(getMFSearchPage('快手', text))
  assert.equal(ks.origin + ks.pathname, 'https://www.kuaishou.com/search/video')
  assert.deepEqual([...ks.searchParams], [['searchKey', text]])
  const yyt = new URL(getMFSearchPage('音悦台', text))
  assert.equal(yyt.origin + yyt.pathname, 'https://www.yinyuetai.com/search')
  assert.deepEqual([...yyt.searchParams], [['keyword', text]])
  assert.equal(getMFSearchPage('https://other.example/', text), undefined)
  assert.equal(getMFSearchPage('快手', '   '), undefined)
})

test('MF only passes the Yinyuetai app header to the HTTPS search endpoint', async() => {
  const { EventEmitter } = require('node:events')
  const { Readable } = require('node:stream')
  const sent = []
  const { request } = fromSource('main/modules/musicFree/http', {
    'node:dns/promises': { lookup: async() => ({ address: '1.1.1.1', family: 4 }) },
    'node:https': {
      request(url, options, callback) {
        sent.push(options.headers.wua)
        const req = new EventEmitter()
        req.end = () => callback(Object.assign(Readable.from([]), { statusCode: 200, headers: {} }))
        return req
      },
    },
  })
  const path = '/search/get_search_result.json'
  for (const url of ['https://search-api.yinyuetai.com' + path, 'https://other.example' + path, 'https://search-api.yinyuetai.com/other']) {
    await request({ url, method: 'post', headers: { wua: 'WEB' } }, new AbortController().signal)
  }
  await request({ url: 'https://search-api.yinyuetai.com' + path, headers: { wua: 'WEB' } }, new AbortController().signal)
  assert.deepEqual(sent, ['WEB', undefined, undefined, undefined])
})

test('MF passes playback headers only for its own audio range probe, never unrelated fetch calls', () => {
  const scope = fromSource('main/modules/musicFree/mediaHeaders').createMediaHeaders()
  let listener
  let types
  const webRequest = {
    onBeforeSendHeaders(filter, callback) {
      listener = callback
      types = filter?.types
    },
  }
  const url = 'https://media.example/track'
  const headers = { Referer: 'https://music.example/', 'User-Agent': 'Plugin UA' }
  scope.set({ id: 1, session: { webRequest } }, { url, headers })
  const probe = (requestHeaders, src = url, owner = 1) => {
    let result
    if (types.includes('xhr')) listener({ resourceType: 'xhr', url: src, webContentsId: owner, requestHeaders }, r => { result = r })
    return result?.requestHeaders?.Referer
  }
  const range = { accept: 'audio/*', range: 'bytes=0-4095' }
  assert.equal(probe(range), headers.Referer)
  assert.equal(probe({ Accept: 'audio/*', Range: 'bytes=12345-16440' }), headers.Referer)
  assert.equal(probe({ Accept: 'audio/*' }), undefined)
  assert.equal(probe({ ...range, range: 'bytes=0-' }), undefined)
  assert.equal(probe({ ...range, accept: '*/*' }), undefined)
  assert.equal(probe(range, url, 2), undefined)
  assert.equal(probe(range, url + '?different'), undefined)
})
