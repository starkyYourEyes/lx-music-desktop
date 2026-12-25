const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { PassThrough, Writable } = require('node:stream')
const { EventEmitter } = require('node:events')
const { loadTs, deferred, tick, root } = require('./download-harness')

const loadJs = (file, stubs) => {
  const module = { exports: {} }
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), { module, exports: module.exports, require: id => id in stubs ? stubs[id] : require(id), console, URL })
  return module.exports
}

test('worker metadata operation returns the actual metadata completion promise', async() => {
  const write = deferred()
  const common = loadTs('src/renderer/worker/download/common.ts', {
    '@common/utils/musicMeta': { setMeta: () => write.promise },
    './lrcTool': { buildLyrics: () => 'lyric' },
    './utils': { saveLrc() {} },
  })
  let settled = false
  const done = Promise.resolve(common.writeMeta({ filePath: 'one.mp3' }, { lyric: '' })).then(() => { settled = true })
  await tick()
  assert.equal(settled, false)
  write.resolve(); await done
})

test('metadata dispatcher preserves mp3 and flac completion promises', async() => {
  const write = deferred()
  const api = loadJs('src/common/utils/musicMeta/index.js', { './mp3Meta': () => write.promise, './flacMeta': () => write.promise })
  assert.equal(api.setMeta('one.mp3', {}), write.promise)
  assert.equal(api.setMeta('one.flac', {}), write.promise)
  write.resolve()
})

test('mp3 metadata waits for cover download, tag write, and temporary cover removal', async() => {
  const download = deferred(); const unlink = deferred(); const calls = []
  const write = loadJs('src/common/utils/musicMeta/mp3Meta.js', {
    'node-id3': { create: () => Buffer.from('tag') },
    './rewrite': { tempPath: () => 'cover.tmp', rewrite: async() => { calls.push('tag') } },
    fs: {
      promises: {
        open: async() => ({ read: async() => ({ bytesRead: 0 }), close: async() => {} }),
        unlink: () => { calls.push('unlink'); return unlink.promise },
      },
    },
    './downloader': () => download.promise,
  })
  let settled = false
  const done = Promise.resolve(write('one.mp3', { APIC: 'https://example.test/pic.jpg' })).then(() => { settled = true })
  await tick(); assert.equal(settled, false)
  download.resolve(true); await tick()
  assert.deepEqual(calls, ['tag', 'unlink']); assert.equal(settled, false)
  unlink.resolve(); await done
})

test('flac metadata waits for the output stream and final file replacement', async() => {
  const rename = deferred(); const calls = []
  const reader = new PassThrough()
  const writer = new Writable({ write(_chunk, _encoding, callback) { callback() } })
  class Processor extends PassThrough { writeMeta() {} }
  const rewrite = loadJs('src/common/utils/musicMeta/rewrite.js', {
    fs: {
      promises: {
        open: async() => ({ createWriteStream: () => writer, close: async() => {} }),
        unlink: async() => { calls.push('unlink') },
        rename: () => { calls.push('rename'); return rename.promise },
      },
    },
  })
  const write = loadJs('src/common/utils/musicMeta/flacMeta.js', {
    './rewrite': rewrite,
    fs: { createReadStream: () => reader },
    'image-size': () => ({}),
    './downloader': async() => false,
    './flac-metadata/index': Processor,
  })
  let settled = false
  const done = Promise.resolve(write('one.flac', {})).then(() => { settled = true })
  await tick(); assert.equal(settled, false)
  reader.end(Buffer.from('audio')); await tick()
  assert.deepEqual(calls, ['rename']); assert.equal(settled, false)
  rename.resolve(); await done
})

test('lyric saving resolves only when the file write completes and propagates failure', async() => {
  const write = deferred()
  const api = loadTs('src/renderer/worker/download/utils.ts', {
    '@common/utils/quality': loadTs('src/common/utils/quality.ts'),
    '@common/constants': {},
    '@common/utils/common': {},
    './lrcTool': { buildLyrics: () => 'lyric' },
    '@common/utils/tools': {},
    fs: { promises: { writeFile: () => write.promise }, writeFile() {} },
    'iconv-lite': { encode: () => Buffer.from('lyric') },
  })
  let settled = false
  const done = api.saveLrc({ lyric: 'line' }, { filePath: 'one.lrc', format: 'utf8' }).then(() => { settled = true })
  await tick(); assert.equal(settled, false)
  write.reject(new Error('disk full'))
  await assert.rejects(done, /disk full/)
})

const coverHarness = (options = {}) => {
  const response = new PassThrough()
  response.statusCode = options.status ?? 200
  response.complete = true
  response.on('error', () => {})
  const calls = []
  const request = protocol => () => {
    calls.push(protocol)
    const req = new EventEmitter()
    req.end = () => { queueMicrotask(() => req.emit('response', response)) }
    req.setTimeout = () => req
    return req
  }
  const api = loadJs('src/common/utils/musicMeta/downloader.js', {
    http: { request: request('http') },
    https: { request: request('https') },
    tunnel: {},
    fs: {
      promises: { unlink: options.unlink ?? (async() => {}) },
      createWriteStream: () => {
        const stream = new Writable({ write(_chunk, _encoding, callback) { callback() }, final: options.final ?? (callback => callback()) })
        queueMicrotask(() => stream.emit('open'))
        return stream
      },
    },
  })
  return { api, response, calls }
}

test('cover fetching uses HTTPS and waits for the file stream to finish', async() => {
  let finish
  const h = coverHarness({ final: callback => { finish = callback } })
  let settled = false
  const done = h.api('https://cover.test/cover.jpg', 'cover.jpg').then(value => { settled = true; return value })
  await tick()
  h.response.end('image'); await tick()
  assert.deepEqual(h.calls, ['https'])
  assert.equal(settled, false)
  finish(); assert.equal(await done, true)
})

test('unavailable cover completes without leaving an unresolved download', async() => {
  const h = coverHarness({ status: 404 })
  let result
  const done = h.api('https://cover.test/missing.jpg', 'cover.jpg').then(value => { result = value })
  await tick()
  assert.equal(result, false)
  await done
})

test('failed cover waits for partial-file cleanup before settling', async() => {
  const unlink = deferred()
  const h = coverHarness({ unlink: () => unlink.promise })
  let settled = false
  const done = h.api('https://cover.test/broken.jpg', 'cover.jpg').then(value => { settled = true; return value })
  await tick()
  h.response.destroy(new Error('interrupted'))
  await tick()
  assert.equal(settled, false)
  unlink.resolve()
  assert.equal(await done, false)
})

test('MP3 tagging streams past the previous ID3 header without reading the entire track', async t => {
  const fixture = require('../storage/helpers/test-storage-root').createTestStorageRoot('mf-tags')
  t.after(() => fixture.cleanup())
  const target = path.join(fixture.path, 'sample.mp3')
  const id3 = require('node-id3')
  const audio = Buffer.alloc(512 * 1024, 0x73)
  const previous = id3.create({ title: 'before', artist: 'a'.repeat(40000) })
  fs.writeFileSync(target, Buffer.concat([previous, audio]))
  const tag = require('../../src/common/utils/musicMeta/mp3Meta')
  const read = fs.readFileSync
  const spy = t.mock.method(fs, 'readFileSync', function(file, ...args) {
    assert.notEqual(file, target, 'must not buffer the complete song')
    return read.call(this, file, ...args)
  })
  await tag(target, { title: 'after', lyrics: 'line' })
  spy.mock.restore()
  const result = fs.readFileSync(target)
  assert.equal(id3.read(result).title, 'after')
  assert.equal(id3.read(result).unsynchronisedLyrics.text, 'line')
  assert.deepEqual(result.subarray(-audio.length), audio)
  assert.deepEqual(fs.readdirSync(fixture.path).filter(name => name != path.basename(fixture.ownershipMarkerPath)), ['sample.mp3'])
  const size = result.length
  await tag(target, { title: 'after', lyrics: 'line' })
  assert.equal(fs.statSync(target).size, size)
})

test('oversized covers are discarded without waiting for an unlimited body', async() => {
  const h = coverHarness()
  const done = h.api('https://cover.test/huge.jpg', 'cover.jpg')
  h.response.end(Buffer.alloc(4 * 1024 * 1024 + 1))
  assert.equal(await done, false)
})

test('MP3 rewrite leaves the original file intact when a leading ID3 tag is truncated', async t => {
  const fixture = require('../storage/helpers/test-storage-root').createTestStorageRoot('mf-tag-error')
  t.after(() => fixture.cleanup())
  const file = path.join(fixture.path, 'bad.mp3')
  const original = Buffer.from('4944330300000000100001', 'hex')
  fs.writeFileSync(file, original)
  const files = fs.readdirSync(fixture.path)
  await assert.rejects(require('../../src/common/utils/musicMeta/mp3Meta')(file, { title: 'Test' }), /Incomplete/)
  assert.deepEqual(fs.readFileSync(file), original)
  assert.deepEqual(fs.readdirSync(fixture.path), files)
})

test('tagging leaves MP4 and WebM audio untouched when a source delivers it under an MP3 name', async t => {
  const fixture = require('../storage/helpers/test-storage-root').createTestStorageRoot('mf-container')
  t.after(() => fixture.cleanup())
  const file = path.join(fixture.path, 'song.mp3')
  const { setMeta } = require('../../src/common/utils/musicMeta')
  for (const header of ['000000246674797069736f35', '1a45dfa39f4286810142f781']) {
    const original = Buffer.concat([Buffer.from(header, 'hex'), Buffer.alloc(4096, 7)])
    fs.writeFileSync(file, original)
    const files = fs.readdirSync(fixture.path)
    await setMeta(file, { title: 'Test', artist: 'Artist', album: 'Album', APIC: null, lyrics: 'line' })
    const saved = fs.readFileSync(file)
    assert.equal(saved.subarray(0, 12).toString('hex'), header)
    assert.ok(saved.equals(original))
    assert.deepEqual(fs.readdirSync(fixture.path), files)
  }
})
