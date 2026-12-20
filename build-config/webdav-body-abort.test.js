const assert = require('node:assert/strict')
const http = require('node:http')
const path = require('node:path')
const { Readable } = require('node:stream')
const test = require('node:test')
const undici = require('undici')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

// undici's response body turns a destroy() before the end into a RequestAbortedError 'error' event.
// Reading only the head of a file and then dropping the rest must not surface that as an uncaught error.

const webdavPath = path.resolve(__dirname, '../src/main/modules/webdav.ts')
const MiB = 1024 * 1024
const LARGE_FILE_SIZE = 48 * MiB

const id3v23Tag = frames => {
  const body = Buffer.concat(frames.map(([id, data]) => {
    const header = Buffer.alloc(10)
    header.write(id, 0, 'latin1')
    header.writeUInt32BE(data.length, 4)
    return Buffer.concat([header, data])
  }))
  const header = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0])
  for (let i = 9, size = body.length; i >= 6; i--, size >>= 7) header[i] = size & 0x7f
  return Buffer.concat([header, body])
}
const textFrame = (id, text) => [id, Buffer.concat([Buffer.from([0]), Buffer.from(text, 'latin1')])]
const apicFrame = image => ['APIC', Buffer.concat([Buffer.from([0]), Buffer.from('image/jpeg\0', 'latin1'), Buffer.from([3, 0]), image])]
const mpegFrame = () => {
  const frame = Buffer.alloc(417)
  frame.writeUInt32BE(0xFFFB9000, 0)
  return frame
}
const mp3Head = frames => Buffer.concat([id3v23Tag(frames), ...Array.from({ length: 8 }, mpegFrame)])

const propfindXml = entries => '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">' +
  entries.map(({ href, size }) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${size == null
    ? '<d:resourcetype><d:collection/></d:resourcetype>'
    : `<d:resourcetype/><d:getcontentlength>${size}</d:getcontentlength>`}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join('') +
  '</d:multistatus>'

// A WebDAV server that streams each file until the client goes away. It honours a `bytes=start-end` Range
// unless `ignoreRange` is set, as some servers do.
const startServer = async(files, { ignoreRange = false } = {}) => {
  const sockets = new Set()
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (req.method == 'PROPFIND') {
      res.writeHead(207, { 'content-type': 'application/xml' })
      res.end(propfindXml([{ href: '/dav/' }, ...Object.entries(files).map(([name, file]) => ({ href: `/dav/${name}`, size: file.size }))]))
      return
    }
    const file = files[pathname.replace(/^\/dav\//, '')]
    if (!file) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      // Large enough that the client cannot have read all of it when it gives up on the response.
      res.end(Buffer.alloc(MiB))
      return
    }
    if (file.status) {
      res.writeHead(file.status, { 'content-type': 'text/plain' })
      res.end(Buffer.alloc(MiB))
      return
    }
    const range = ignoreRange ? null : /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
    let offset = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]) + 1, file.size) : file.size
    res.writeHead(range ? 206 : 200, {
      'content-type': file.type,
      'content-length': end - offset,
      ...(range ? { 'content-range': `bytes ${offset}-${end - 1}/${file.size}` } : {}),
    })
    const write = () => {
      while (offset < end) {
        const chunk = Buffer.alloc(Math.min(64 * 1024, end - offset))
        if (offset < file.head.length) file.head.copy(chunk, 0, offset)
        offset += chunk.length
        if (!res.write(chunk)) {
          res.once('drain', write)
          return
        }
      }
      res.end()
    }
    write()
  })
  server.on('connection', socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    rootUrl: `http://127.0.0.1:${server.address().port}/dav/`,
    close: () => new Promise(resolve => {
      for (const socket of sockets) socket.destroy()
      server.close(resolve)
    }),
  }
}

// The module starts a local stream proxy that it never closes itself; track it so each test can.
const proxyServers = new Set()
const trackedHttp = {
  ...http,
  createServer: (...args) => {
    const server = http.createServer(...args)
    proxyServers.add(server)
    return server
  },
}
test.afterEach(async() => {
  await Promise.all([...proxyServers].map(server => new Promise(resolve => {
    server.closeAllConnections?.()
    server.close(() => resolve())
  })))
  proxyServers.clear()
})
test.after(() => undici.getGlobalDispatcher().close())

const loadWebDAV = (rootUrl, request = undici.request) => {
  global.lx = {
    credentialVault: { read: () => ({ status: 'available', value: { version: 1, username: 'user', password: 'password' } }) },
    appSetting: { 'webdav.url': rootUrl, 'localMusic.dirs': [] },
  }
  return loadTsModule(webdavPath, {
    '@main/storage/credentials/types': loadTsModule(path.resolve(__dirname, '../src/main/storage/credentials/types.ts')),
    undici: { ...undici, request },
    'node:http': Object.assign(trackedHttp, { default: trackedHttp }),
    jschardet: { detect: () => ({}) },
    'iconv-lite': { encodingExists: () => false, decode: () => '' },
    '@common/utils/lyricUtils/kg': { decodeKrc: () => null },
    '@common/utils/common': loadTsModule(path.resolve(__dirname, '../src/common/utils/common.ts')),
    '@common/utils/localMusicWebdav': { normalizeWebDAVSubDir: value => value, createLocalMusicWebDAVPath: () => '' },
    '@common/utils/localMusicSettings': { normalizeLocalMusicWebDAVDir: value => value, normalizeLocalMusicDirs: value => value },
    '@common/utils/webdavUrl': require('../src/common/utils/webdavUrl'),
  })
}

// Runs `action` and collects every error that escapes as an uncaught exception, including those raised
// a few ticks after the action settles, when a dropped body finishes destroying itself.
const collectUncaught = async action => {
  const uncaught = []
  const onUncaught = err => { uncaught.push(err) }
  const listeners = process.listeners('uncaughtException')
  process.removeAllListeners('uncaughtException')
  process.on('uncaughtException', onUncaught)
  try {
    const result = await action()
    await new Promise(resolve => setTimeout(resolve, 200))
    return { result, uncaught }
  } finally {
    process.removeListener('uncaughtException', onUncaught)
    for (const listener of listeners) process.on('uncaughtException', listener)
  }
}

const describeErrors = errors => errors.map(err => `${err?.name}: ${err?.message}`).join('; ')

for (const ignoreRange of [false, true]) {
  test(`scanning a large file reads its tags without an uncaught abort error (${ignoreRange ? 'Range ignored' : 'Range honoured'})`, async t => {
    const server = await startServer({
      'song.mp3': { head: mp3Head([textFrame('TIT2', 'Song T'), textFrame('TPE1', 'Artist A')]), size: LARGE_FILE_SIZE, type: 'audio/mpeg' },
    }, { ignoreRange })
    t.after(server.close)

    const { result: musics, uncaught } = await collectUncaught(() => loadWebDAV(server.rootUrl).listWebDAVMusics())

    assert.deepEqual(musics.map(music => music.name), ['Song T'])
    assert.deepEqual(uncaught, [], describeErrors(uncaught))
  })
}

test('scanning a file the server refuses falls back to its file name without an uncaught abort error', async t => {
  const server = await startServer({
    'Artist B - Song U.mp3': { status: 403, size: LARGE_FILE_SIZE },
  })
  t.after(server.close)

  const { result: musics, uncaught } = await collectUncaught(() => loadWebDAV(server.rootUrl).listWebDAVMusics())

  assert.equal(musics.length, 1)
  assert.equal(musics[0].interval, null)
  assert.deepEqual(uncaught, [], describeErrors(uncaught))
})

test('loading an embedded cover reads only the tags without an uncaught abort error', async t => {
  const image = Buffer.from('JPEG-COVER-BYTES')
  const server = await startServer({
    'covered.mp3': { head: mp3Head([apicFrame(image)]), size: LARGE_FILE_SIZE, type: 'audio/mpeg' },
  })
  t.after(server.close)
  const webdav = loadWebDAV(server.rootUrl)

  const { result: cover, uncaught } = await collectUncaught(() => webdav.getWebDAVMusicPic({
    id: 'webdav_covered',
    name: 'covered',
    singer: '',
    source: 'webdav',
    interval: null,
    meta: { url: server.rootUrl, path: 'covered.mp3', size: LARGE_FILE_SIZE, hasEmbeddedPic: true },
  }))

  assert.equal(cover, `data:image/jpeg;base64,${image.toString('base64')}`)
  assert.deepEqual(uncaught, [], describeErrors(uncaught))
})

// undici only sometimes adds an 'error' listener of its own before the abort error is emitted, depending
// on timing that a loopback server rarely hits. This body keeps undici's contract (destroying it before the
// end emits an abort error) without that listener, so the scan and cover paths are checked deterministically.
const createAbortingBody = (head, size) => {
  let offset = 0
  return new Readable({
    read() {
      if (offset >= size) return this.push(null)
      const chunk = Buffer.alloc(Math.min(64 * 1024, size - offset))
      if (offset < head.length) head.copy(chunk, 0, offset)
      offset += chunk.length
      this.push(chunk)
    },
    destroy(err, callback) {
      if (!err && !this._readableState.endEmitted) {
        err = Object.assign(new Error('Request aborted'), { name: 'AbortError', code: 'UND_ERR_ABORTED' })
      }
      callback(err)
    },
  })
}

const loadWebDAVWithBodies = files => {
  const rootUrl = 'https://music.example/dav/'
  const request = async(url, options) => {
    if (options.method == 'PROPFIND') {
      const xml = propfindXml([{ href: '/dav/' }, ...Object.entries(files).map(([name, file]) => ({ href: `/dav/${name}`, size: file.size }))])
      return { statusCode: 207, headers: {}, body: { dump: async() => {}, text: async() => xml } }
    }
    const file = files[decodeURIComponent(url.slice(rootUrl.length))]
    return {
      statusCode: file.status ?? 200,
      headers: { 'content-type': file.type ?? 'text/plain' },
      body: createAbortingBody(file.head ?? Buffer.alloc(0), file.size),
    }
  }
  return { rootUrl, webdav: loadWebDAV(rootUrl, request) }
}

for (const [name, file] of Object.entries({
  'a tagged file': { head: mp3Head([textFrame('TIT2', 'Song T')]), size: LARGE_FILE_SIZE, type: 'audio/mpeg' },
  'a file the server refuses': { status: 403, size: MiB },
})) {
  test(`scanning ${name} drops the rest of the body without an uncaught abort error`, async() => {
    const { webdav } = loadWebDAVWithBodies({ 'song.mp3': file })

    const { result: musics, uncaught } = await collectUncaught(() => webdav.listWebDAVMusics())

    assert.equal(musics.length, 1)
    assert.deepEqual(uncaught, [], describeErrors(uncaught))
  })
}

test('loading an embedded cover drops the rest of the body without an uncaught abort error', async() => {
  const image = Buffer.from('JPEG-COVER-BYTES')
  const { rootUrl, webdav } = loadWebDAVWithBodies({ 'covered.mp3': { head: mp3Head([apicFrame(image)]), size: LARGE_FILE_SIZE, type: 'audio/mpeg' } })

  const { result: cover, uncaught } = await collectUncaught(() => webdav.getWebDAVMusicPic({
    id: 'webdav_covered',
    name: 'covered',
    singer: '',
    source: 'webdav',
    interval: null,
    meta: { url: rootUrl, path: 'covered.mp3', size: LARGE_FILE_SIZE, hasEmbeddedPic: true },
  }))

  assert.equal(cover, `data:image/jpeg;base64,${image.toString('base64')}`)
  assert.deepEqual(uncaught, [], describeErrors(uncaught))
})

test('a player that stops a WebDAV stream part way does not raise an uncaught abort error', async t => {
  const server = await startServer({
    'song.mp3': { head: mp3Head([textFrame('TIT2', 'Song T')]), size: LARGE_FILE_SIZE, type: 'audio/mpeg' },
  })
  t.after(server.close)
  const webdav = loadWebDAV(server.rootUrl)

  const { uncaught } = await collectUncaught(async() => {
    const streamUrl = await webdav.getWebDAVMusicUrl({
      id: 'webdav_song',
      name: 'song',
      singer: '',
      source: 'webdav',
      interval: null,
      meta: { url: server.rootUrl, path: 'song.mp3', ext: 'mp3', size: LARGE_FILE_SIZE },
    })
    // Read the first chunk, then hang up, as the player does on a seek, a skip or a stop.
    await new Promise((resolve, reject) => {
      const req = http.get(streamUrl, res => {
        res.once('data', () => {
          req.destroy()
          resolve()
        })
      })
      req.on('error', err => { if (err.code != 'ECONNRESET') reject(err) })
    })
  })

  assert.deepEqual(uncaught, [], describeErrors(uncaught))
})

test('WebDAV reuses playback bytes and ignores nonzero ranges for quality detection', async t => {
  const head = Buffer.alloc(128)
  head.write('fLaC')
  head[7] = 34
  head.writeUInt16BE(4096, 8)
  head.writeUInt16BE(4096, 10)
  head.writeUInt32BE(44100 * 4096 + 512 + 15 * 16, 18)
  const server = await startServer({ 'song.mp3': { head, size: head.length, type: 'audio/mpeg' } })
  t.after(server.close)
  let requests = 0
  const webdav = loadWebDAV(server.rootUrl, async(...args) => {
    requests++
    return undici.request(...args)
  })
  const url = await webdav.getWebDAVMusicUrl({
    id: 'webdav_song',
    source: 'webdav',
    meta: { url: server.rootUrl, path: 'song.mp3', ext: 'mp3' },
  })
  const token = url.split('/').pop()
  const get = async range => {
    const res = await undici.request(url, { headers: { Range: range } })
    await res.body.dump()
  }
  await get('bytes=64-127')
  assert.equal(webdav.getWebDAVStreamHeader?.(token) ?? null, null)
  await get('bytes=0-63')
  assert.deepEqual(webdav.getWebDAVStreamHeader?.(token), { codec: 'FLAC', sampleRate: 44100, bitDepth: 16, channels: 2 })
  assert.equal(requests, 2)
})
