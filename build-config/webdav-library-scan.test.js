const assert = require('node:assert/strict')
const path = require('node:path')
const { Readable } = require('node:stream')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const webdavPath = path.resolve(__dirname, '../src/main/modules/webdav.ts')
const rootUrl = 'https://music.example/dav/library/'
const MiB = 1024 * 1024
const LARGE_FILE_SIZE = 48 * MiB
// Far below the file size, with room for the stream's read-ahead past the scan's own limit.
const READ_BUDGET = 4 * MiB

const box = (type, ...payloads) => {
  const body = Buffer.concat(payloads)
  const header = Buffer.alloc(8)
  header.writeUInt32BE(8 + body.length, 0)
  header.write(type, 4, 'latin1')
  return Buffer.concat([header, body])
}

const id3v23Tag = frames => {
  const body = Buffer.concat(frames.map(([id, text]) => {
    const data = Buffer.concat([Buffer.from([0]), Buffer.from(text, 'latin1')])
    const header = Buffer.alloc(10)
    header.write(id, 0, 'latin1')
    header.writeUInt32BE(data.length, 4)
    return Buffer.concat([header, data])
  }))
  const header = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0])
  for (let i = 9, size = body.length; i >= 6; i--, size >>= 7) header[i] = size & 0x7f
  return Buffer.concat([header, body])
}

// MPEG-1 Layer III at 44.1 kHz: 128 kbit/s is a 417-byte frame, 160 kbit/s 522 bytes, 192 kbit/s 626 bytes.
const mpegFrame = (header = 0xFFFB9000, length = 417) => {
  const frame = Buffer.alloc(length)
  frame.writeUInt32BE(header, 0)
  return frame
}
// Varying bit rates and no Xing header: only counting every frame gives the duration.
const vbrFrames = () => Buffer.concat([mpegFrame(0xFFFB9000, 417), mpegFrame(0xFFFBA000, 522), mpegFrame(0xFFFBB000, 626)])

const taggedCbrMp3Head = () => Buffer.concat([
  id3v23Tag([['TIT2', 'Song T'], ['TPE1', 'Artist A']]),
  ...Array.from({ length: 8 }, () => mpegFrame()),
])

const pcmWavHead = size => {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0, 'latin1')
  head.writeUInt32LE(size - 8, 4)
  head.write('WAVEfmt ', 8, 'latin1')
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(2, 22)
  head.writeUInt32LE(44100, 24)
  head.writeUInt32LE(44100 * 4, 28)
  head.writeUInt16LE(4, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36, 'latin1')
  head.writeUInt32LE(size - 44, 40)
  return head
}

// Tags sit in moov before the media data, as in files written with "faststart".
const faststartM4aHead = size => {
  const textItem = (type, text) => box(type, box('data', Buffer.from([0, 0, 0, 1, 0, 0, 0, 0]), Buffer.from(text, 'utf8')))
  const ftyp = box('ftyp', Buffer.from('M4A '), Buffer.alloc(4), Buffer.from('M4A isom'))
  const moov = box('moov', box('udta', box('meta', Buffer.alloc(4), box('ilst', textItem('\xa9nam', 'Song T'), textItem('\xa9ART', 'Artist A')))))
  const mdatHeader = Buffer.alloc(8)
  mdatHeader.writeUInt32BE(size - ftyp.length - moov.length, 0)
  mdatHeader.write('mdat', 4, 'latin1')
  return Buffer.concat([ftyp, moov, mdatHeader])
}

const propfindXml = entries => '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">' +
  entries.map(({ href, size }) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${size == null
    ? '<d:resourcetype><d:collection/></d:resourcetype>'
    : `<d:resourcetype/><d:getcontentlength>${size}</d:getcontentlength>`}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join('') +
  '</d:multistatus>'

// Serves `head`, then `fill` repeated (zero bytes by default) up to `size`, ignoring any Range header,
// and counts what is pulled.
const createBody = (head, size, fill) => {
  let offset = 0
  const byteAt = position => {
    if (position < head.length) return head[position]
    return fill ? fill[(position - head.length) % fill.length] : 0
  }
  const body = new Readable({
    read() {
      if (offset >= size) {
        this.push(null)
        return
      }
      const chunk = Buffer.alloc(Math.min(64 * 1024, size - offset))
      if (fill || offset < head.length) for (let i = 0; i < chunk.length; i++) chunk[i] = byteAt(offset + i)
      offset += chunk.length
      this.push(chunk)
    },
  })
  return { body, pulled: () => offset }
}

const createServer = ({ dirs, files }) => {
  const requests = []
  const bodies = new Map()
  const request = async(url, options) => {
    requests.push({ url, method: options.method, headers: options.headers })
    if (options.method == 'PROPFIND') {
      if (dirs[url] == null) return { statusCode: 404, headers: {}, body: { dump: async() => {}, text: async() => '' } }
      return { statusCode: 207, headers: {}, body: { dump: async() => {}, text: async() => dirs[url] } }
    }
    const file = files[url]
    if (!file) return { statusCode: 404, headers: {}, body: Readable.from([]) }
    const served = createBody(file.head, file.size, file.fill)
    bodies.set(url, served)
    return { statusCode: 200, headers: { 'content-type': file.type }, body: served.body }
  }
  return { request, requests, pulled: url => bodies.get(url)?.pulled() }
}

const loadWebDAV = request => {
  global.lx = {
    credentialVault: { read: () => ({ status: 'available', value: { version: 1, username: 'user', password: 'password' } }) },
    appSetting: { 'webdav.url': rootUrl, 'localMusic.dirs': [] },
  }
  return loadTsModule(webdavPath, {
    '@main/storage/credentials/types': loadTsModule(path.resolve(__dirname, '../src/main/storage/credentials/types.ts')),
    undici: { request },
    jschardet: { detect: () => ({}) },
    'iconv-lite': { encodingExists: () => false, decode: () => '' },
    '@common/utils/lyricUtils/kg': { decodeKrc: () => null },
    '@common/utils/common': loadTsModule(path.resolve(__dirname, '../src/common/utils/common.ts')),
    '@common/utils/localMusicWebdav': { normalizeWebDAVSubDir: value => value, createLocalMusicWebDAVPath: () => '' },
    '@common/utils/localMusicSettings': { normalizeLocalMusicWebDAVDir: value => value, normalizeLocalMusicDirs: value => value },
    '@common/utils/webdavUrl': require('../src/common/utils/webdavUrl'),
  })
}

const scanSingleFile = async(fileName, file) => {
  const server = createServer({
    dirs: { [rootUrl]: propfindXml([{ href: '/dav/library/' }, { href: `/dav/library/${fileName}`, size: file.size }]) },
    files: { [`${rootUrl}${fileName}`]: file },
  })
  const musics = await loadWebDAV(server.request).listWebDAVMusics()
  return { musics, server, pulled: server.pulled(`${rootUrl}${fileName}`) }
}

test('the library scan reads the tags of a large MP3 without downloading the whole file', async() => {
  const { musics, pulled } = await scanSingleFile('track01.mp3', { head: taggedCbrMp3Head(), size: LARGE_FILE_SIZE, type: 'audio/mpeg' })

  assert.equal(musics.length, 1)
  assert.equal(musics[0].name, 'Song T')
  assert.equal(musics[0].singer, 'Artist A')
  // A constant bit rate duration comes from the file size, so it survives the bounded read.
  assert.match(musics[0].interval, /^\d{2}:\d{2}$/)
  assert.ok(pulled <= READ_BUDGET, `pulled ${pulled} bytes of a ${LARGE_FILE_SIZE}-byte file`)
})

test('the library scan stops reading a large file at its byte limit even when the server ignores Range', async() => {
  const { musics, pulled, server } = await scanSingleFile('take.wav', { head: pcmWavHead(LARGE_FILE_SIZE), size: LARGE_FILE_SIZE, type: 'audio/wav' })

  assert.equal(musics.length, 1)
  assert.equal(musics[0].interval, '04:45')
  assert.ok(pulled <= READ_BUDGET, `pulled ${pulled} bytes of a ${LARGE_FILE_SIZE}-byte file`)
  const get = server.requests.find(request => request.method == 'GET')
  const range = /^bytes=0-(\d+)$/.exec(get.headers.Range ?? '')
  assert.ok(range && Number(range[1]) < READ_BUDGET, `requested range ${get.headers.Range}`)
})

test('the library scan leaves a duration unknown rather than guessing it from the part it read', async() => {
  const { musics, pulled } = await scanSingleFile('track03.mp3', {
    head: id3v23Tag([['TIT2', 'Song T'], ['TPE1', 'Artist A']]),
    fill: vbrFrames(),
    size: LARGE_FILE_SIZE,
    type: 'audio/mpeg',
  })

  assert.equal(musics.length, 1)
  assert.equal(musics[0].name, 'Song T')
  assert.equal(musics[0].interval, null)
  assert.ok(pulled <= READ_BUDGET, `pulled ${pulled} bytes of a ${LARGE_FILE_SIZE}-byte file`)
})

test('the library scan keeps the tags read before its byte limit cut through MP4 media data', async() => {
  const { musics, pulled } = await scanSingleFile('track02.m4a', { head: faststartM4aHead(LARGE_FILE_SIZE), size: LARGE_FILE_SIZE, type: 'audio/mp4' })

  assert.equal(musics.length, 1)
  assert.equal(musics[0].name, 'Song T')
  assert.equal(musics[0].singer, 'Artist A')
  assert.ok(pulled <= READ_BUDGET, `pulled ${pulled} bytes of a ${LARGE_FILE_SIZE}-byte file`)
})

test('a folder whose own href is percent-encoded differently is scanned once', async() => {
  const song = { head: taggedCbrMp3Head(), size: 4096, type: 'audio/mpeg' }
  const albumUrl = `${rootUrl}%E4%B8%93%E8%BE%91/`
  const server = createServer({
    dirs: {
      [rootUrl]: propfindXml([{ href: '/dav/library/' }, { href: '/dav/library/%E4%B8%93%E8%BE%91/' }]),
      // The server lists the folder with upper-case escapes but reports the folder itself in lower case.
      [albumUrl]: propfindXml([{ href: '/dav/library/%e4%b8%93%e8%be%91/' }, { href: '/dav/library/%E4%B8%93%E8%BE%91/song.mp3', size: song.size }]),
      [`${rootUrl}%e4%b8%93%e8%be%91/`]: propfindXml([{ href: '/dav/library/%e4%b8%93%e8%be%91/' }, { href: '/dav/library/%e4%b8%93%e8%be%91/song.mp3', size: song.size }]),
    },
    files: {
      [`${albumUrl}song.mp3`]: song,
      [`${rootUrl}%e4%b8%93%e8%be%91/song.mp3`]: song,
    },
  })

  const musics = await loadWebDAV(server.request).listWebDAVMusics()

  assert.deepEqual(musics.map(music => music.meta.path), ['专辑/song.mp3'])
  assert.equal(server.requests.filter(request => request.method == 'PROPFIND').length, 2)
})

// An ID3v2.3 APIC frame: text encoding, MIME type, picture type (front cover), empty description, image bytes.
const apicFrame = image => {
  const data = Buffer.concat([Buffer.from([0]), Buffer.from('image/jpeg\0', 'latin1'), Buffer.from([3, 0]), image])
  const header = Buffer.alloc(10)
  header.write('APIC', 0, 'latin1')
  header.writeUInt32BE(data.length, 4)
  return Buffer.concat([header, data])
}

const coveredMp3Head = image => {
  const body = apicFrame(image)
  const header = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0])
  for (let i = 9, size = body.length; i >= 6; i--, size >>= 7) header[i] = size & 0x7f
  return Buffer.concat([header, body, ...Array.from({ length: 8 }, () => mpegFrame())])
}

test('loading an embedded cover reads the tags without downloading the whole file', async() => {
  const image = Buffer.from('JPEG-COVER-BYTES')
  const fileUrl = `${rootUrl}covered.mp3`
  const server = createServer({ dirs: {}, files: { [fileUrl]: { head: coveredMp3Head(image), size: LARGE_FILE_SIZE, type: 'audio/mpeg' } } })
  const webdav = loadWebDAV(server.request)

  const cover = await webdav.getWebDAVMusicPic({
    id: 'webdav_covered',
    name: 'covered',
    singer: '',
    source: 'webdav',
    interval: null,
    meta: { url: rootUrl, path: 'covered.mp3', size: LARGE_FILE_SIZE, hasEmbeddedPic: true },
  })

  assert.equal(cover, `data:image/jpeg;base64,${image.toString('base64')}`)
  const pulled = server.pulled(fileUrl)
  assert.ok(pulled <= READ_BUDGET, `pulled ${pulled} bytes of a ${LARGE_FILE_SIZE}-byte file`)
  const get = server.requests.find(request => request.method == 'GET')
  assert.match(get.headers.Range ?? '', /^bytes=0-\d+$/)
})
