const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const { pathToFileURL } = require('node:url')
const load = require('../scripts/test-utils/load-ts-module')
const fromSrc = (file, mocks) => load(path.resolve(__dirname, '../src/' + file + '.ts'), mocks)
const headers = fromSrc('common/utils/audioHeader')
const { AudioHeaderProbe } = headers
const flac = (rate, depth) => {
  const buf = Buffer.alloc(42)
  buf.write('fLaC')
  buf[4] = 128
  buf[7] = 34
  buf.writeUInt16BE(4096, 8)
  buf.writeUInt16BE(4096, 10)
  buf.writeUInt32BE(rate * 4096 + 512 + (depth - 1) * 16, 18)
  return buf
}
const mp3 = (index = 14) => {
  const buf = Buffer.alloc(2400)
  buf.set([0xff, 0xfb, index << 4, 0])
  buf.set(buf.subarray(0, 4), Math.floor(144000 * (index == 14 ? 320 : 128) / 44100))
  return buf
}

test('the probe only trusts contiguous bytes from offset zero, even across partial responses', () => {
  const probe = new AudioHeaderProbe()
  const info = flac(44100, 16)
  probe.push(32768, info)
  assert.equal(probe.result, null)
  probe.push(0, info.subarray(0, 8))
  probe.push(10, info.subarray(10))
  assert.equal(probe.result, null)
  probe.push(4, info.subarray(4))
  assert.deepEqual(probe.result, { codec: 'FLAC', sampleRate: 44100, bitDepth: 16, channels: 2 })
  probe.push(0, flac(96000, 24))
  assert.equal(probe.result.bitDepth, 16)
})

test('a byte at a time, Hi-Res STREAMINFO and invalid or truncated headers', () => {
  const probe = new AudioHeaderProbe()
  const data = flac(96000, 24)
  for (let i = 0; i < data.length; i++) probe.push(i, data.subarray(i, i + 1))
  assert.deepEqual(probe.result, { codec: 'FLAC', sampleRate: 96000, bitDepth: 24, channels: 2 })
  const malformed = flac(44100, 16)
  malformed[7] = 35
  for (const input of [malformed, data.subarray(0, 27), flac(0, 16), Buffer.from('not audio'), Buffer.alloc(65536, 255)]) {
    const p = new AudioHeaderProbe()
    p.push(0, input)
    assert.equal(p.result, null)
  }
})

test('MP3 skips ID3 without retaining the tag and validates another frame before reporting CBR', () => {
  const probe = new AudioHeaderProbe()
  const tag = Buffer.from([73, 68, 51, 4, 0, 0, 1, 0, 0, 0])
  probe.push(0, tag)
  assert.equal(probe.nextOffset, 2097162)
  const frames = mp3()
  probe.push(tag.length, Buffer.alloc(65536))
  probe.push(2097162, frames.subarray(0, 400))
  assert.equal(probe.result, null)
  probe.push(2097562, frames.subarray(400))
  assert.deepEqual(probe.result, { codec: 'MP3', sampleRate: 44100, channels: 2, bitrate: 320 })
  const vbr = new AudioHeaderProbe()
  frames.write('Xing', 36)
  vbr.push(0, frames)
  assert.equal(vbr.result.codec, 'MP3')
  assert.equal(vbr.result.bitrate, undefined)
  const invalid = new AudioHeaderProbe()
  invalid.push(0, frames.subarray(0, 900))
  assert.equal(invalid.result, null)
})

test('local cache reads headers only, skips large artwork and ignores URL suffixes', async t => {
  const root = require('./storage/helpers/test-storage-root').createTestStorageRoot('audio-header')
  t.after(() => root.cleanup())
  const file = path.join(root.path, '假后缀 #1.mp3')
  const handle = await fs.open(file, 'w')
  try {
    await handle.write(Buffer.from([73, 68, 51, 4, 0, 0, 1, 0, 0, 0]))
    await handle.write(flac(44100, 16), 0, 42, 2097162)
    await handle.truncate(64 * 1024 * 1024)
  } finally { await handle.close() }
  const { inspectPlaybackHeader } = fromSrc('renderer/core/music/playback/inspectHeader', {
    '@common/utils/audioHeader': headers, '@renderer/utils/ipc': { getStreamAudioHeader: assert.fail },
  })
  assert.equal((await inspectPlaybackHeader(pathToFileURL(file).href)).codec, 'FLAC')
  assert.equal(await inspectPlaybackHeader('https://example.org/music.flac'), null)
  assert.equal(await inspectPlaybackHeader('file://server/share/unknown.wav'), null)
})


const inspector = (getStreamAudioHeader = assert.fail) => fromSrc('renderer/core/music/playback/inspectHeader', {
  '@common/utils/audioHeader': headers, '@renderer/utils/ipc': { getStreamAudioHeader },
})
const resourceEvent = generation => ({ resource: { resourceGeneration: generation }, currentSrc: 'file:///same.mp3' })
const lossless = { codec: 'FLAC', sampleRate: 44100, channels: 2, bitDepth: 16 }

test('quality labels reflect the actual resolution, including VBR, Hi-Res and PCM', () => {
  const { formatAudioHeader } = inspector()
  assert.deepEqual(formatAudioHeader(lossless), { label: 'FLAC', detail: 'FLAC · 16 bit · 44.1 kHz · 2 ch' })
  assert.equal(formatAudioHeader({ ...lossless, bitDepth: 24, sampleRate: 96000 }).label, 'Hi-Res')
  assert.equal(formatAudioHeader({ codec: 'MP3', sampleRate: 48000, channels: 1, bitrate: 320 }).label, '320K')
  assert.equal(formatAudioHeader({ codec: 'MP3', sampleRate: 48000, channels: 1 }).label, 'VBR')
  const wav = Buffer.alloc(36)
  wav.write('RIFF')
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(2, 22)
  wav.writeUInt32LE(48000, 24)
  wav.writeUInt16LE(6, 32)
  wav.writeUInt16LE(24, 34)
  const probe = new AudioHeaderProbe()
  probe.push(0, wav)
  assert.deepEqual(formatAudioHeader(probe.result), { label: 'WAV', detail: 'WAV · 24 bit · 48 kHz · 2 ch' })
})

test('a fragmented ID3 tag and partial frames do not pin the source buffer', () => {
  const data = Buffer.concat([Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 0, 2, 0, 0]), mp3()])
  const probe = new AudioHeaderProbe()
  for (const [start, end] of [[0, 4], [4, 512], [512, data.length]]) {
    probe.push(start, data.subarray(start, end))
    data.fill(0, start, end)
  }
  assert.equal(probe.result.bitrate, 320)
  assert.equal(probe.prefix, undefined)
  for (const invalid of [Buffer.from([73, 68, 51, 3, 0, 0, 255, 0, 0, 1]), Buffer.from([73, 68, 51, 4, 0, 0, 64, 0, 0, 0])]) {
    const p = new AudioHeaderProbe()
    p.push(0, invalid)
    assert.equal(p.finished, true)
    assert.equal(p.result, null)
  }
})

test('only the exact loopback cache URL requests session metadata', async() => {
  const token = 'a'.repeat(32)
  const calls = []
  const { inspectPlaybackHeader } = inspector(async id => { calls.push(id); return lossless })
  const proxy = 'http://127.0.0.1:2424/audio-cache/' + token
  assert.deepEqual(await inspectPlaybackHeader(proxy), lossless)
  for (const url of [proxy + '/extra', proxy + '?foreign', proxy.replace('127.0.0.1', 'other.test'), 'blob:http://example.test/x']) {
    assert.equal(await inspectPlaybackHeader(url), null)
  }
  assert.deepEqual(calls, [token])
})

test('seeking, crossfade, same-URL replay and cleared playback cannot resurrect stale headers', async() => {
  const { createPlaybackQualitySetter } = inspector()
  const pending = []
  const shown = []
  let current = true
  const set = createPlaybackQualitySetter({ isCurrentResourceEvent: () => current }, q => shown.push(q),
    async() => new Promise(resolve => pending.push(resolve)))
  set('unverified', resourceEvent(1))
  set('unverified', resourceEvent(1))
  set('unverified', resourceEvent(2))
  assert.equal(pending.length, 2)
  pending[1](lossless)
  await new Promise(resolve => setImmediate(resolve))
  pending[0]({ ...lossless, bitDepth: 24 })
  set('unverified', resourceEvent(2))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(shown.at(-1).label, 'FLAC')
  assert.equal(shown.length, 3)
  set('320k', resourceEvent(3))
  current = false
  pending[2](lossless)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(shown.at(-1), '320k')
  current = true
  set(null, resourceEvent(4))
  set(null)
  pending[3](lossless)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(shown.at(-1), null)
})

test('unavailable headers preserve the source label and special provider tiers skip inspection', async() => {
  const { createPlaybackQualitySetter } = inspector()
  const shown = []
  let calls = 0
  const set = createPlaybackQualitySetter({ isCurrentResourceEvent: () => true }, q => shown.push(q), async() => {
    if (++calls == 1) throw new Error('missing file')
    return null
  })
  const expected = ['unverified', 'flac', 'master', 'atmos', 'atmos_plus']
  for (const [index, quality] of expected.entries()) {
    set(quality, resourceEvent(index))
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.equal(calls, 2)
  assert.deepEqual(shown, expected)
})

test('WAVE_FORMAT_EXTENSIBLE trusts only PCM/float GUIDs and uses valid bits, not container width', () => {
  const wav = Buffer.from(
    '524946465eca080057415645666d742028000000feff02000077010000b80b00' +
    '0800200016001800030000000100000000001000800000aa00389b71', 'hex')
  const probe = new AudioHeaderProbe()
  probe.push(0, wav.subarray(0, 36))
  assert.equal(probe.result, null)
  probe.push(36, wav.subarray(36))
  assert.deepEqual(probe.result, { codec: 'WAV', sampleRate: 96000, channels: 2, bitDepth: 24 })
  wav[59] = 0
  const unknown = new AudioHeaderProbe()
  unknown.push(0, wav)
  assert.equal(unknown.result, null)
})

const serveAudio = async(t, serve) => {
  const http = require('node:http')
  const server = http.createServer(serve)
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  server.listen(0, '127.0.0.1')
  await require('node:events').once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port + '/wrong.mp3?signature=one'
}

test('a bare direct URL reveals actual FLAC once on canplay, not the requested tier', async t => {
  const requests = []
  const url = await serveAudio(t, (req, res) => {
    requests.push(req.headers.range)
    res.writeHead(206, { 'Content-Type': 'audio/mpeg', 'Content-Range': 'bytes 0-41/42' })
    res.end(flac(44100, 16))
  })
  const { createPlaybackQualitySetter } = inspector()
  const shown = []
  const done = Promise.withResolvers()
  const set = createPlaybackQualitySetter({ isCurrentResourceEvent: () => true }, q => {
    shown.push(q)
    if (q?.label) done.resolve(q)
  })
  const event = { currentSrc: url, resource: { resourceGeneration: 1, url, quality: 'flac24bit' } }
  set('unverified', event)
  set('unverified', event)
  assert.equal((await Promise.race([done.promise, new Promise(resolve => setTimeout(resolve, 600, null))]))?.label, 'FLAC')
  assert.equal(shown.length, 2)
  assert.deepEqual(requests, ['bytes=0-4095'])
  assert.equal(event.resource.reportedQuality, undefined)
})

test('direct header skips embedded artwork with one extra range and detects MP3', async t => {
  const seen = []
  const url = await serveAudio(t, (req, res) => {
    seen.push(req.headers.range)
    if (seen.length == 1) {
      const tag = Buffer.alloc(4096)
      tag.set([73, 68, 51, 4, 0, 0, 1, 0, 0, 0])
      res.writeHead(206, { 'Content-Range': 'bytes 0-4095/3000000' })
      res.end(tag)
    } else {
      res.writeHead(206, { 'Content-Range': 'bytes 2097162-2101257/3000000' })
      res.end(Buffer.concat([mp3(), Buffer.alloc(1696)]))
    }
  })
  const result = await inspector().inspectPlaybackHeader(url, new AbortController().signal)
  assert.equal(result?.bitrate, 320)
  assert.deepEqual(seen, ['bytes=0-4095', 'bytes=2097162-2101257'])
})

test('a direct stream ignoring Range is cancelled after the prefix, without waiting for EOF', async t => {
  const closed = Promise.withResolvers()
  const url = await serveAudio(t, (req, res) => {
    res.on('close', closed.resolve)
    res.writeHead(200, { 'Content-Length': String(512 * 1024 * 1024) })
    res.write(flac(96000, 24))
  })
  const result = await inspector().inspectPlaybackHeader(url, AbortSignal.timeout(1500))
  assert.equal(result?.bitDepth, 24)
  await closed.promise
})

test('direct inspection rejects false range offsets, HTTP errors and unsafe credentials', async t => {
  let calls = 0
  const url = await serveAudio(t, (req, res) => {
    calls++
    res.writeHead(calls == 1 ? 206 : 403, { 'Content-Range': 'bytes 128-169/256' })
    res.end(flac(44100, 16))
  })
  const { inspectPlaybackHeader } = inspector()
  const signal = new AbortController().signal
  for (const src of [url, url, url.replace('http://', 'http://test:secret@'), 'data:audio/mpeg,abcd']) {
    assert.equal(await inspectPlaybackHeader(src, signal), null)
  }
  assert.equal(calls, 2)
})

test('switching and clearing playback abort the previous lookup, explicitly reported direct tiers skip HTTP', async() => {
  const signals = []
  const set = inspector().createPlaybackQualitySetter({ isCurrentResourceEvent: () => true }, () => {}, async(src, signal) => {
    signals.push(signal)
    return null
  })
  const event = id => ({ currentSrc: 'https://media.example/song', resource: { resourceGeneration: id } })
  set('unverified', event(1))
  set('unverified', event(1))
  set('unverified', event(2))
  assert.equal(signals[0]?.aborted, true)
  assert.equal(signals[1]?.aborted, false)
  set(null)
  assert.equal(signals[1].aborted, true)
  set('320k', event(3))
  assert.equal(signals.length, 2)
})

test('WebDAV probes use the exact stream token without a second HTTP request', async() => {
  const token = 'a'.repeat(36)
  const { inspectPlaybackHeader } = fromSrc('renderer/core/music/playback/inspectHeader', {
    '@common/utils/audioHeader': headers,
    '@renderer/utils/ipc': { getWebDAVStreamHeader: async id => id == token ? lossless : null },
  })
  const src = 'http://127.0.0.1:4321/webdav/stream/' + token
  assert.deepEqual(await inspectPlaybackHeader(src), lossless)
})

test('direct audio detects M4A, Opus, Vorbis and ADTS without inventing a bitrate', () => {
  const { formatAudioHeader } = inspector()
  const cases = [
    ['0000001c667479704d344120000002004d34412069736f6d69736f32', 'M4A', 'M4A'],
    ['4f67675300020000000000000000ca22729b000000003699a60f01134f707573486561640102380180bb0000000000',
      'Opus', 'Opus · 48 kHz · 2 ch'],
    ['4f676753000200000000000000004c296cc60000000093253d12011e01766f72626973000000000244ac0000ffffffff00f40100ffffffffb801',
      'Vorbis', 'Vorbis · 44.1 kHz · 2 ch'],
    ['fff15080013ffc0000fff15080013ffc0000', 'AAC', 'AAC · 44.1 kHz · 2 ch'],
  ]
  for (const [hex, label, detail] of cases) {
    const probe = new AudioHeaderProbe()
    const bytes = Buffer.from(hex, 'hex')
    for (let offset = 0; offset < bytes.length; offset++) probe.push(offset, bytes.subarray(offset, offset + 1))
    assert.equal(probe.result?.codec, label)
    assert.deepEqual(formatAudioHeader(probe.result), { label, detail })
  }
  for (const bad of ['0000001c6674797069736f6d000002006d70343269736f6d69736f32', 'fff15080013ffc0000000000000000000000',
    '4f67675300020000000000000000ca22729b000000003699a60f01134f707573486561640100380180bb0000000000']) {
    const probe = new AudioHeaderProbe()
    probe.push(0, Buffer.from(bad, 'hex'))
    assert.equal(probe.result, null)
  }
})
