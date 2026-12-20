const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const http = require('node:http')
const path = require('node:path')
const { afterEach, describe, it } = require('node:test')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')
const { createTestStorageRoot } = require('./helpers/test-storage-root.js')

const root = path.resolve(__dirname, '../..')
const storagePath = path.join(root, 'src/main/services/audioCacheStorage.ts')
const serverPath = path.join(root, 'src/main/services/audioStreamCacheServer.ts')
const audioHeader = loadTsModule(path.join(root, 'src/common/utils/audioHeader.ts'))

const cleanups = []
afterEach(async() => {
  for (const fn of cleanups.splice(0).reverse()) {
    try { await fn() } catch {}
  }
})

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex')

const makePatternBuffer = size => {
  const buf = Buffer.allocUnsafe(size)
  for (let i = 0; i < size; i++) buf[i] = (i * 31 + (i >> 8) * 17) & 0xff
  return buf
}

const createInMemoryAudioDb = () => {
  const entries = new Map()
  const keyOf = (p, id, q) => `${p}:${id}:${q}`
  return {
    entries,
    async audioCacheGet(input) {
      const row = entries.get(keyOf(input.provider, input.sourceTrackId, input.quality))
      if (!row) return { status: 'miss' }
      if (input.nowMs != null && input.nowMs > row.lastAccessedAtMs) row.lastAccessedAtMs = input.nowMs
      return { status: 'hit', value: structuredClone(row) }
    },
    async audioCacheFindBestComplete(input) {
      const order = ['flac24bit', 'wav', 'ape', 'flac', '320k', '192k', '128k']
      const matches = [...entries.values()].filter(e =>
        e.provider == input.provider && e.sourceTrackId == input.sourceTrackId && e.state == 'complete',
      )
      if (!matches.length) return { status: 'miss' }
      matches.sort((a, b) => order.indexOf(a.quality) - order.indexOf(b.quality))
      return { status: 'hit', value: structuredClone(matches[0]) }
    },
    async audioCacheUpsertPartial(input) {
      const k = keyOf(input.provider, input.sourceTrackId, input.quality)
      const prev = entries.get(k)
      entries.set(k, {
        provider: input.provider,
        sourceTrackId: input.sourceTrackId,
        quality: input.quality,
        qualityConfirmed: input.qualityConfirmed,
        fileKey: input.fileKey,
        state: 'partial',
        ext: input.ext,
        mimeType: input.mimeType,
        totalBytes: input.totalBytes,
        storedBytes: input.storedBytes,
        ranges: structuredClone(input.ranges),
        etag: input.etag,
        lastModified: input.lastModified,
        createdAtMs: prev?.createdAtMs ?? input.nowMs,
        lastAccessedAtMs: input.nowMs,
      })
      return { status: 'stored' }
    },
    async audioCachePromoteComplete(input) {
      const k = keyOf(input.provider, input.sourceTrackId, input.quality)
      const prev = entries.get(k)
      entries.set(k, {
        provider: input.provider,
        sourceTrackId: input.sourceTrackId,
        quality: input.quality,
        qualityConfirmed: input.qualityConfirmed,
        fileKey: input.fileKey,
        state: 'complete',
        ext: input.ext,
        mimeType: input.mimeType,
        totalBytes: input.totalBytes,
        storedBytes: input.totalBytes,
        ranges: [[0, input.totalBytes]],
        etag: input.etag,
        lastModified: input.lastModified,
        createdAtMs: prev?.createdAtMs ?? input.nowMs,
        lastAccessedAtMs: input.nowMs,
      })
      return { status: 'stored' }
    },
    async audioCacheDelete(input) {
      entries.delete(keyOf(input.provider, input.sourceTrackId, input.quality))
      return { status: 'stored' }
    },
    pruneCalls: [],
    async audioCachePrune(input) {
      this.pruneCalls.push(structuredClone(input))
      return { status: 'completed', deletedCount: 0, deletedBytes: 0, deletedEntries: [] }
    },
    async audioCacheClear() {
      const deleted = [...entries.values()].map(e => ({ fileKey: e.fileKey, ext: e.ext, state: e.state }))
      entries.clear()
      return { status: 'completed', value: deleted }
    },
    async audioCacheStats(maxBytes) {
      let completeCount = 0
      let partialCount = 0
      let storedBytes = 0
      for (const e of entries.values()) {
        if (e.state == 'complete') completeCount++
        else partialCount++
        storedBytes += e.storedBytes
      }
      return { status: 'hit', value: { completeCount, partialCount, storedBytes, maxBytes } }
    },
    async audioCacheListFileKeys() {
      return {
        status: 'hit',
        value: [...entries.values()].map(e => ({ fileKey: e.fileKey, ext: e.ext, state: e.state })),
      }
    },
  }
}

const createUpstreamServer = ({ payload, etag = '"v1"', contentType = 'audio/mpeg' }) => {
  const state = { payload, etag, contentType, requests: [], ignoreRange: false, omitContentRange: false, chunkedFull: false, maxRangeBytes: 0 }
  const server = http.createServer((req, res) => {
    const rangeHeader = req.headers.range ?? null
    state.requests.push({ method: req.method, url: req.url, range: rangeHeader, acceptEncoding: req.headers['accept-encoding'] ?? null })
    state.onRequest?.(req)
    if (state.gzipFull) {
      const gz = require('node:zlib').gzipSync(state.payload)
      res.writeHead(200, { 'Content-Type': state.contentType, 'Content-Encoding': 'gzip', 'Content-Length': String(gz.length) })
      res.end(req.method == 'HEAD' ? undefined : gz)
      return
    }
    const total = state.payload.length
    if (state.chunkedFull) {
      // No Content-Length: Node sends the body with chunked transfer encoding.
      res.writeHead(200, { 'Content-Type': state.contentType, ETag: state.etag })
      if (req.method != 'HEAD') res.write(state.payload)
      res.end()
      return
    }
    const baseHeaders = {
      'Content-Type': state.contentType,
      'Accept-Ranges': 'bytes',
      ETag: state.etag,
    }
    if (rangeHeader && !state.ignoreRange) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader)
      if (!match) {
        res.writeHead(416, baseHeaders)
        res.end()
        return
      }
      const start = Number(match[1])
      const requestedEnd = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1
      // Some CDNs cap how many bytes one range response may carry.
      const end = state.maxRangeBytes > 0 ? Math.min(requestedEnd, start + state.maxRangeBytes - 1) : requestedEnd
      if (start >= total || start > end) {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` })
        res.end()
        return
      }
      const slice = state.payload.subarray(start, end + 1)
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Length': String(slice.length),
        ...(state.omitContentRange ? {} : { 'Content-Range': `bytes ${start}-${end}/${total}` }),
      })
      if (req.method == 'HEAD') {
        res.end()
        return
      }
      // Stream in small chunks so partial-abort tests can cleanly interrupt mid-transfer
      const chunkSize = 16_384
      let offset = 0
      const pump = () => {
        if (res.destroyed || req.destroyed) return
        if (offset >= slice.length) {
          res.end()
          return
        }
        const next = slice.subarray(offset, Math.min(offset + chunkSize, slice.length))
        offset += next.length
        if (res.write(next)) setImmediate(pump)
        else res.once('drain', pump)
      }
      pump()
      return
    }
    res.writeHead(200, { ...baseHeaders, 'Content-Length': String(total) })
    if (req.method == 'HEAD') {
      res.end()
      return
    }
    res.end(state.payload)
  })
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      cleanups.push(() => {
        server.closeAllConnections?.()
        return new Promise(resolve => server.close(resolve))
      })
      resolve({
        state,
        url: `http://127.0.0.1:${port}/track.mp3`,
      })
    })
  })
}

const httpGet = (url, headers = {}) => new Promise((resolve, reject) => {
  const req = http.get(url, { headers }, res => {
    const chunks = []
    res.on('data', chunk => chunks.push(chunk))
    res.on('end', () => resolve({
      statusCode: res.statusCode,
      headers: res.headers,
      body: Buffer.concat(chunks),
    }))
    res.on('error', reject)
  })
  req.on('error', reject)
})

const httpGetPartialThenAbort = (url, maxBytes, headers = {}) => new Promise((resolve, reject) => {
  const req = http.get(url, { headers }, res => {
    const chunks = []
    let total = 0
    let done = false
    res.on('data', chunk => {
      if (done) return
      chunks.push(chunk)
      total += chunk.length
      if (total >= maxBytes) {
        done = true
        req.destroy()
        resolve({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })
      }
    })
    res.on('end', () => {
      if (!done) {
        done = true
        resolve({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })
      }
    })
    res.on('error', () => {
      if (!done) {
        done = true
        resolve({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })
      }
    })
  })
  req.on('error', err => {
    if (err.code != 'ECONNRESET') reject(err)
  })
})

// Resolves with how the response finished: 'end' (complete body), 'error' (connection
// aborted) or 'timeout' (the server stopped sending but never closed the response).
const httpGetOutcome = (url, headers = {}, timeoutMs = 3000) => new Promise((resolve, reject) => {
  const chunks = []
  let settled = false
  let response = null
  const finish = outcome => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    resolve({ outcome, statusCode: response?.statusCode, headers: response?.headers, body: Buffer.concat(chunks) })
  }
  const req = http.get(url, { headers, agent: false }, res => {
    response = res
    res.on('data', chunk => chunks.push(chunk))
    res.on('end', () => finish(res.complete ? 'end' : 'error'))
    res.on('aborted', () => finish('error'))
    res.on('error', () => finish('error'))
  })
  const timer = setTimeout(() => {
    finish('timeout')
    req.destroy()
  }, timeoutMs)
  req.on('error', error => {
    if (settled) return
    if (response != null || error.code == 'ECONNRESET') finish('error')
    else reject(error)
  })
})

const sampleMusicInfo = {
  id: 'song-1',
  source: 'wy',
  name: 'Test Song',
  singer: 'Test Artist',
  interval: '03:00',
  meta: { songId: 'song-1', albumName: 'Album', qualitys: [], _qualitys: { '320k': {} } },
}

const createServerHarness = ({ getCustomDir, reuse, wrapStorage, now } = {}) => {
  const fixture = reuse?.fixture ?? createTestStorageRoot('audio-stream-cache')
  if (reuse == null) cleanups.push(() => fixture.cleanup())
  const cacheModule = loadTsModule(path.join(root, 'src/common/storage/cache.ts'))
  const cachePhaseModule = loadTsModule(path.join(root, 'src/common/storage/cachePhase.ts'), {
    './canonicalJson': loadTsModule(path.join(root, 'src/common/storage/canonicalJson.ts')),
    './phase3': loadTsModule(path.join(root, 'src/common/storage/phase3.ts'), {
      './canonicalJson': loadTsModule(path.join(root, 'src/common/storage/canonicalJson.ts')),
    }),
  })
  const byteRangesModule = loadTsModule(path.join(root, 'src/common/utils/byteRanges.ts'))
  const { createAudioCacheStorage } = loadTsModule(storagePath, {
    '../../common/storage/cachePhase': cachePhaseModule,
  })
  const realStorage = reuse?.storage ?? createAudioCacheStorage({
    cacheRoot: path.join(fixture.path, 'cache'),
    ...(getCustomDir ? { getCustomDir } : {}),
  })
  const storage = wrapStorage ? wrapStorage(realStorage) : realStorage
  const db = reuse?.db ?? createInMemoryAudioDb()
  const completedEvents = []
  const { createAudioStreamCacheServer } = loadTsModule(serverPath, {
    '../../common/utils/audioHeader': audioHeader,
    './audioCacheStorage': { createAudioCacheStorage },
    '../../common/storage/cache': cacheModule,
    '../../common/utils/byteRanges': byteRangesModule,
  })
  const server = createAudioStreamCacheServer({
    storage,
    db,
    getMaxBytes: () => 50 * 1024 * 1024,
    onEntryCompleted: event => completedEvents.push(event),
    ...(now ? { now } : {}),
  })
  cleanups.push(() => server.close())
  return { fixture, storage, db, server, completedEvents }
}

describe('audio stream cache proxy server', () => {
  const flacPayload = (depth = 16) => {
    const payload = Buffer.alloc(8192)
    payload.write('fLaC')
    payload[7] = 34
    payload.writeUInt16BE(4096, 8)
    payload.writeUInt16BE(4096, 10)
    payload.writeUInt32BE(44100 * 4096 + 512 + (depth - 1) * 16, 18)
    return payload
  }

  it('forgets an earlier stream header when the upstream file changes during playback', async() => {
    const upstream = await createUpstreamServer({ payload: flacPayload() })
    const { server } = createServerHarness()
    const key = { provider: 'wy', sourceTrackId: 'song-1', quality: 'flac24bit' }
    const session = await server.registerStreamSession({ ...key, upstreamUrl: upstream.url, musicInfo: sampleMusicInfo })
    await httpGet(session.proxyUrl, { Range: 'bytes=0-127' })
    assert.equal(server.getStreamAudioHeader(session.token).bitDepth, 16)
    upstream.state.etag = '"v2"'
    upstream.state.payload = flacPayload(24)
    await httpGet(session.proxyUrl, { Range: 'bytes=0-511' })
    assert.equal(server.getStreamAudioHeader(session.token).bitDepth, 24)
  })

  it('detects FLAC in a mislabeled stream and cached replay without another request or changing strict eligibility', async() => {
    const payload = flacPayload()
    const upstream = await createUpstreamServer({ payload, contentType: 'audio/mpeg' })
    const { server } = createServerHarness()
    const key = { provider: 'wy', sourceTrackId: 'song-1', quality: 'flac24bit' }
    const request = { ...key, upstreamUrl: upstream.url, musicInfo: sampleMusicInfo }
    const first = await server.registerStreamSession(request)
    assert.deepEqual((await httpGet(first.proxyUrl)).body, payload)
    await server.confirmSessionValidated(first.token)
    const header = { codec: 'FLAC', sampleRate: 44100, bitDepth: 16, channels: 2 }
    assert.deepEqual(server.getStreamAudioHeader(first.token), header)
    const cached = await server.lookupCompleteFile(key)
    assert.equal(cached.entry.ext, 'flac')
    assert.equal(cached.entry.mimeType, 'audio/flac')
    assert.equal(await server.lookupCompleteFile({ ...key, qualityConfirmed: true }), null)
    await server.abortStreamSession(first.token)
    assert.equal(server.getStreamAudioHeader(first.token), null)
    const replay = await server.registerStreamSession(request)
    await httpGet(replay.proxyUrl, { Range: 'bytes=512-767' })
    assert.equal(server.getStreamAudioHeader(replay.token), null)
    await httpGet(replay.proxyUrl, { Range: 'bytes=0-11' })
    await httpGet(replay.proxyUrl, { Range: 'bytes=12-63' })
    assert.deepEqual(server.getStreamAudioHeader(replay.token), header)
    assert.equal(upstream.state.requests.length, 1)
  })

  it('does not replay unverified bytes when a source confirms the requested quality', async() => {
    const upstream = await createUpstreamServer({ payload: Buffer.alloc(1024, 1) })
    const { server } = createServerHarness()
    const key = { provider: 'wy', sourceTrackId: 'song-1', quality: 'flac' }
    const request = { ...key, upstreamUrl: upstream.url, musicInfo: sampleMusicInfo }
    const first = await server.registerStreamSession(request)
    assert.equal((await httpGet(first.proxyUrl)).body[0], 1)
    await server.confirmSessionValidated(first.token)
    await server.abortStreamSession(first.token)
    assert.ok(await server.lookupCompleteFile(key))
    assert.equal(await server.lookupCompleteFile({ ...key, qualityConfirmed: true }), null)
    upstream.state.payload = Buffer.alloc(1024, 2)
    const second = await server.registerStreamSession({ ...request, qualityConfirmed: true })
    assert.equal((await httpGet(second.proxyUrl)).body[0], 2)
    await server.confirmSessionValidated(second.token)
    assert.equal((await server.lookupCompleteFile(key)).entry.qualityConfirmed, true)
  })

  it('streams sequentially, persists complete file after validation, and emits completion event', async() => {
    const payload = makePatternBuffer(180_000)
    const upstream = await createUpstreamServer({ payload })
    const harness = createServerHarness()

    const session = await harness.server.registerStreamSession({
      provider: 'wy',
      sourceTrackId: 'song-1',
      quality: '320k',
      upstreamUrl: upstream.url,
      musicInfo: sampleMusicInfo,
    })

    const res = await httpGet(session.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(res.statusCode, 206)
    assert.equal(res.headers['access-control-allow-origin'], '*')
    assert.equal(sha256(res.body), sha256(payload))

    // Before validation confirmation, entry must remain partial (not promoted)
    const before = await harness.db.audioCacheGet({ provider: 'wy', sourceTrackId: 'song-1', quality: '320k' })
    assert.equal(before.status, 'hit')
    assert.equal(before.value.state, 'partial')
    assert.equal(harness.completedEvents.length, 0)

    // After <audio> canplay confirms media validity, entry promotes to complete
    await harness.server.confirmSessionValidated(session.token)
    const after = await harness.db.audioCacheGet({ provider: 'wy', sourceTrackId: 'song-1', quality: '320k' })
    assert.equal(after.status, 'hit')
    assert.equal(after.value.state, 'complete')
    const completePath = await harness.storage.verifyCompleteFile(after.value.fileKey, after.value.ext, payload.length)
    assert.notEqual(completePath, null)
    assert.equal(harness.completedEvents.length, 1)
    assert.equal(harness.completedEvents[0].sourceTrackId, 'song-1')
  })

  it('preserves partial fragments on early disconnect and resumes from disk without refetching cached prefix', async() => {
    const payload = makePatternBuffer(200_000)
    const upstream = await createUpstreamServer({ payload })
    const harness = createServerHarness()

    // First play: disconnect after reading ~64 KB
    const s1 = await harness.server.registerStreamSession({
      provider: 'wy',
      sourceTrackId: 'song-resume',
      quality: '320k',
      upstreamUrl: upstream.url,
      musicInfo: { ...sampleMusicInfo, id: 'song-resume' },
    })
    await httpGetPartialThenAbort(s1.proxyUrl, 65_536, { Range: 'bytes=0-' })
    await harness.server.abortStreamSession(s1.token, { discardPartial: false })
    await new Promise(resolve => setTimeout(resolve, 60))

    const partial = await harness.db.audioCacheGet({ provider: 'wy', sourceTrackId: 'song-resume', quality: '320k' })
    assert.equal(partial.status, 'hit')
    assert.equal(partial.value.state, 'partial')
    assert.ok(partial.value.storedBytes >= 65_536)
    const cachedPrefixEnd = partial.value.ranges[0][1]

    // Second play: request bytes=0-; upstream must ONLY be asked for bytes starting at cachedPrefixEnd!
    upstream.state.requests.length = 0
    const s2 = await harness.server.registerStreamSession({
      provider: 'wy',
      sourceTrackId: 'song-resume',
      quality: '320k',
      upstreamUrl: upstream.url,
      musicInfo: { ...sampleMusicInfo, id: 'song-resume' },
    })
    await harness.server.confirmSessionValidated(s2.token)
    const res2 = await httpGet(s2.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(res2.statusCode, 206)
    assert.equal(sha256(res2.body), sha256(payload))
    assert.equal(upstream.state.requests.length, 1)
    assert.equal(upstream.state.requests[0].range, `bytes=${cachedPrefixEnd}-${payload.length - 1}`)

    const complete = await harness.db.audioCacheGet({ provider: 'wy', sourceTrackId: 'song-resume', quality: '320k' })
    assert.equal(complete.status, 'hit')
    assert.equal(complete.value.state, 'complete')
    const completePath = await harness.storage.verifyCompleteFile(complete.value.fileKey, complete.value.ext, payload.length)
    assert.notEqual(completePath, null)
  })

  it('merges out-of-order seek ranges into a byte-identical complete file', async() => {
    const payload = makePatternBuffer(200_000)
    const upstream = await createUpstreamServer({ payload })
    const harness = createServerHarness()

    const session = await harness.server.registerStreamSession({
      provider: 'wy',
      sourceTrackId: 'song-seek',
      quality: '320k',
      upstreamUrl: upstream.url,
      musicInfo: { ...sampleMusicInfo, id: 'song-seek' },
    })
    await harness.server.confirmSessionValidated(session.token)

    // 1. Head [0, 32768)
    const r1 = await httpGet(session.proxyUrl, { Range: 'bytes=0-32767' })
    assert.equal(r1.body.length, 32_768)
    // 2. Seek [131072, 196608)
    const r2 = await httpGet(session.proxyUrl, { Range: 'bytes=131072-196607' })
    assert.equal(r2.body.length, 65_536)
    // 3. Fill middle [32768, 131072)
    const r3 = await httpGet(session.proxyUrl, { Range: 'bytes=32768-131071' })
    assert.equal(r3.body.length, 98_304)
    // 4. Tail [196608, 200000) -> completes the file!
    const r4 = await httpGet(session.proxyUrl, { Range: 'bytes=196608-199999' })
    assert.equal(r4.body.length, 3_392)

    const complete = await harness.db.audioCacheGet({ provider: 'wy', sourceTrackId: 'song-seek', quality: '320k' })
    assert.equal(complete.status, 'hit')
    assert.equal(complete.value.state, 'complete')
    const completePath = await harness.storage.verifyCompleteFile(complete.value.fileKey, complete.value.ext, payload.length)
    assert.notEqual(completePath, null)
    const onDisk = require('node:fs').readFileSync(completePath)
    assert.equal(sha256(onDisk), sha256(payload))
  })

  it('resets stale partial fragments when upstream totalBytes or ETag changes', async() => {
    const oldPayload = makePatternBuffer(200_000)
    const newPayload = makePatternBuffer(250_000)
    newPayload.fill(0x7a, 0, 1024)
    const upstream = await createUpstreamServer({ payload: oldPayload, etag: '"v1"' })
    const harness = createServerHarness()

    const s1 = await harness.server.registerStreamSession({
      provider: 'wy',
      sourceTrackId: 'song-changed',
      quality: '320k',
      upstreamUrl: upstream.url,
      musicInfo: { ...sampleMusicInfo, id: 'song-changed' },
    })
    await httpGetPartialThenAbort(s1.proxyUrl, 65_536, { Range: 'bytes=0-' })
    await harness.server.abortStreamSession(s1.token, { discardPartial: false })
    await new Promise(resolve => setTimeout(resolve, 60))

    // Upstream asset changes size & ETag
    upstream.state.payload = newPayload
    upstream.state.etag = '"v2"'

    const s2 = await harness.server.registerStreamSession({
      provider: 'wy',
      sourceTrackId: 'song-changed',
      quality: '320k',
      upstreamUrl: upstream.url,
      musicInfo: { ...sampleMusicInfo, id: 'song-changed' },
    })
    await harness.server.confirmSessionValidated(s2.token)
    const res2 = await httpGet(s2.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(res2.statusCode, 206)
    assert.equal(res2.body.length, newPayload.length)
    assert.equal(sha256(res2.body), sha256(newPayload))

    const complete = await harness.db.audioCacheGet({ provider: 'wy', sourceTrackId: 'song-changed', quality: '320k' })
    assert.equal(complete.status, 'hit')
    assert.equal(complete.value.state, 'complete')
    assert.equal(complete.value.totalBytes, newPayload.length)
    const completePath = await harness.storage.verifyCompleteFile(complete.value.fileKey, complete.value.ext, newPayload.length)
    assert.equal(sha256(require('node:fs').readFileSync(completePath)), sha256(newPayload))
  })

  it('discards unvalidated corrupt data when media validation fails and aborts session', async() => {
    const corruptHtml = Buffer.from('<html><body>not audio</body></html>'.repeat(100))
    const upstream = await createUpstreamServer({ payload: corruptHtml })
    const harness = createServerHarness()

    const session = await harness.server.registerStreamSession({
      provider: 'wy',
      sourceTrackId: 'song-corrupt',
      quality: '320k',
      upstreamUrl: upstream.url,
      musicInfo: { ...sampleMusicInfo, id: 'song-corrupt' },
    })
    await httpGet(session.proxyUrl, { Range: 'bytes=0-' })
    // Simulate <audio> firing error instead of canplay -> discardPartial: true
    await harness.server.abortStreamSession(session.token, { discardPartial: true })

    const entry = await harness.db.audioCacheGet({ provider: 'wy', sourceTrackId: 'song-corrupt', quality: '320k' })
    assert.equal(entry.status, 'miss')
    const fileKey = harness.storage.computeFileKey('wy', 'song-corrupt', '320k')
    assert.equal(await harness.storage.verifyPartFile(fileKey), null)
    assert.equal(harness.completedEvents.length, 0)
  })

  it('stores cache in a dedicated custom directory, migrates entries on switch, and never deletes unrelated files', async() => {
    const fs = require('node:fs')
    const payload = makePatternBuffer(120_000)
    const upstream = await createUpstreamServer({ payload })
    let customDir = ''
    const harness = createServerHarness({ getCustomDir: () => customDir })

    const dedicatedDirA = path.join(harness.fixture.path, 'dedicated-cache-a')
    const dedicatedDirB = path.join(harness.fixture.path, 'dedicated-cache-b')
    fs.mkdirSync(dedicatedDirA, { recursive: true })
    fs.mkdirSync(dedicatedDirB, { recursive: true })
    const userNoteA = path.join(dedicatedDirA, 'keep-my-notes.txt')
    const userNoteB = path.join(dedicatedDirB, 'personal-file.txt')
    fs.writeFileSync(userNoteA, 'do not touch A')
    fs.writeFileSync(userNoteB, 'do not touch B')

    // Switch to dedicatedDirA before streaming
    customDir = dedicatedDirA
    await harness.server.switchCacheDir()
    const statsA = await harness.server.getStats()
    assert.equal(statsA.cacheDir, dedicatedDirA)

    const session = await harness.server.registerStreamSession({
      provider: 'wy',
      sourceTrackId: 'song-custom-dir',
      quality: '320k',
      upstreamUrl: upstream.url,
      musicInfo: { ...sampleMusicInfo, id: 'song-custom-dir' },
    })
    await harness.server.confirmSessionValidated(session.token)
    const res = await httpGet(session.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(sha256(res.body), sha256(payload))

    const hitA = await harness.server.lookupCompleteFile({ provider: 'wy', sourceTrackId: 'song-custom-dir', quality: '320k' })
    assert.notEqual(hitA, null)
    assert.equal(path.dirname(hitA.filePath), dedicatedDirA)

    // Switch to dedicatedDirB -> existing complete file must migrate cleanly
    customDir = dedicatedDirB
    await harness.server.switchCacheDir()
    const statsB = await harness.server.getStats()
    assert.equal(statsB.cacheDir, dedicatedDirB)
    const hitB = await harness.server.lookupCompleteFile({ provider: 'wy', sourceTrackId: 'song-custom-dir', quality: '320k' })
    assert.notEqual(hitB, null)
    assert.equal(path.dirname(hitB.filePath), dedicatedDirB)
    assert.equal(fs.existsSync(hitA.filePath), false)
    assert.equal(fs.existsSync(userNoteA), true)

    // Clearing audio cache in dedicatedDirB must ONLY remove cache files, never userNoteB
    await harness.server.clearAll()
    assert.equal(fs.existsSync(hitB.filePath), false)
    assert.equal(fs.existsSync(userNoteB), true)
    assert.equal(fs.readFileSync(userNoteB, 'utf8'), 'do not touch B')
  })
  it('migrates from the custom directory loaded after construction, including back to the default', async() => {
    const fs = require('node:fs')
    const payload = makePatternBuffer(90_000)
    const upstream = await createUpstreamServer({ payload })
    // Settings are not loaded yet when the server is constructed at startup.
    let customDir = ''
    const harness = createServerHarness({ getCustomDir: () => customDir })
    const dirA = path.join(harness.fixture.path, 'loaded-custom-a')
    const dirB = path.join(harness.fixture.path, 'loaded-custom-b')
    fs.mkdirSync(dirA, { recursive: true })
    fs.mkdirSync(dirB, { recursive: true })

    customDir = dirA
    await harness.server.initialize()

    const key = { provider: 'wy', sourceTrackId: 'song-loaded-dir', quality: '320k' }
    const session = await harness.server.registerStreamSession({
      ...key, upstreamUrl: upstream.url, musicInfo: { ...sampleMusicInfo, id: 'song-loaded-dir' },
    })
    await harness.server.confirmSessionValidated(session.token)
    assert.equal(sha256((await httpGet(session.proxyUrl, { Range: 'bytes=0-' })).body), sha256(payload))
    const inA = await harness.server.lookupCompleteFile(key)
    assert.equal(path.dirname(inA.filePath), dirA)

    customDir = dirB
    await harness.server.switchCacheDir()
    const inB = await harness.server.lookupCompleteFile(key)
    assert.notEqual(inB, null)
    assert.equal(path.dirname(inB.filePath), dirB)
    assert.equal(fs.existsSync(inA.filePath), false)

    customDir = ''
    await harness.server.switchCacheDir()
    const inDefault = await harness.server.lookupCompleteFile(key)
    assert.notEqual(inDefault, null)
    assert.equal(path.dirname(inDefault.filePath), harness.storage.defaultAudioCacheRoot)
    assert.equal(fs.existsSync(inB.filePath), false)
  })

  it('initialize removes orphan audio files but keeps tracked, active, and unrelated files', async() => {
    const fs = require('node:fs')
    const harness = createServerHarness()
    const { storage, db, server } = harness
    const orphanKey = storage.computeFileKey('wy', 'orphan', '320k')
    const trackedKey = storage.computeFileKey('wy', 'tracked', '320k')
    const activeKey = storage.computeFileKey('wy', 'active', '320k')
    await storage.writePartAt(orphanKey, 0, Buffer.alloc(64, 1))
    await storage.writePartAt(trackedKey, 0, Buffer.alloc(64, 2))
    await db.audioCacheUpsertPartial({
      provider: 'wy', sourceTrackId: 'tracked', quality: '320k', fileKey: trackedKey,
      ext: 'mp3', mimeType: 'audio/mpeg', totalBytes: 128, storedBytes: 64, ranges: [[0, 64]],
      etag: null, lastModified: null, nowMs: 1,
    })
    await server.registerStreamSession({
      provider: 'wy', sourceTrackId: 'active', quality: '320k',
      upstreamUrl: 'http://127.0.0.1:9/unused', musicInfo: { ...sampleMusicInfo, id: 'active' },
    })
    await storage.writePartAt(activeKey, 0, Buffer.alloc(64, 3))
    const unrelated = path.join(storage.defaultAudioCacheRoot, 'keep-me.txt')
    fs.writeFileSync(unrelated, 'not a cache file')

    await server.initialize()

    assert.equal(await storage.verifyPartFile(orphanKey), null)
    assert.notEqual(await storage.verifyPartFile(trackedKey), null)
    assert.notEqual(await storage.verifyPartFile(activeKey), null)
    assert.equal(fs.readFileSync(unrelated, 'utf8'), 'not a cache file')
  })

  it('protects file keys of live stream sessions from pruning', async() => {
    const harness = createServerHarness()
    const live = await harness.server.registerStreamSession({
      provider: 'wy', sourceTrackId: 'live', quality: '320k',
      upstreamUrl: 'http://127.0.0.1:9/unused', musicInfo: { ...sampleMusicInfo, id: 'live' },
    })
    const liveKey = harness.storage.computeFileKey('wy', 'live', '320k')

    await harness.server.pruneNow()
    assert.deepEqual(harness.db.pruneCalls.at(-1).protectedFileKeys, [liveKey])

    await harness.server.abortStreamSession(live.token)
    await harness.server.pruneNow()
    assert.deepEqual(harness.db.pruneCalls.at(-1).protectedFileKeys, [])
  })

  it('keeps shared fragments when another live session for the same track aborts with discard', async() => {
    const payload = makePatternBuffer(150_000)
    const upstream = await createUpstreamServer({ payload })
    const harness = createServerHarness()
    const key = { provider: 'wy', sourceTrackId: 'song-shared', quality: '320k' }
    const input = { ...key, upstreamUrl: upstream.url, musicInfo: { ...sampleMusicInfo, id: 'song-shared' } }
    const fileKey = harness.storage.computeFileKey('wy', 'song-shared', '320k')

    const preload = await harness.server.registerStreamSession(input)
    await httpGet(preload.proxyUrl, { Range: 'bytes=0-' })
    const playing = await harness.server.registerStreamSession(input)

    await harness.server.abortStreamSession(preload.token, { discardPartial: true })
    assert.notEqual(await harness.storage.verifyPartFile(fileKey), null)
    assert.equal((await harness.db.audioCacheGet(key)).status, 'hit')

    await harness.server.confirmSessionValidated(playing.token)
    const requestsBefore = upstream.state.requests.length
    const res = await httpGet(playing.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(sha256(res.body), sha256(payload))
    assert.equal(upstream.state.requests.length, requestsBefore)
    assert.notEqual(await harness.server.lookupCompleteFile(key), null)
  })
  it('keeps a promoted file when the completion DB write fails and adopts it on the next load', async() => {
    const payload = makePatternBuffer(110_000)
    const upstream = await createUpstreamServer({ payload })
    const first = createServerHarness()
    const key = { provider: 'wy', sourceTrackId: 'song-promote-fail', quality: '320k' }
    const input = { ...key, upstreamUrl: upstream.url, musicInfo: { ...sampleMusicInfo, id: 'song-promote-fail' } }
    const promoteComplete = first.db.audioCachePromoteComplete
    first.db.audioCachePromoteComplete = async() => ({ status: 'unavailable', code: 'cache_operation_failed' })

    const s1 = await first.server.registerStreamSession(input)
    await first.server.confirmSessionValidated(s1.token)
    assert.equal(sha256((await httpGet(s1.proxyUrl, { Range: 'bytes=0-' })).body), sha256(payload))
    assert.equal(first.completedEvents.length, 0, 'completion must not be announced without a DB record')
    assert.equal((await first.db.audioCacheGet(key)).value.state, 'partial')
    await first.server.close()

    // Next app run: the DB still says partial but the .part was already renamed to the complete file.
    first.db.audioCachePromoteComplete = promoteComplete
    const second = createServerHarness({ reuse: first })
    const requestsBefore = upstream.state.requests.length
    const s2 = await second.server.registerStreamSession(input)
    assert.equal(sha256((await httpGet(s2.proxyUrl, { Range: 'bytes=0-' })).body), sha256(payload))
    assert.equal(upstream.state.requests.length, requestsBefore)
    assert.equal((await second.db.audioCacheGet(key)).value.state, 'complete')
    assert.notEqual(await second.server.lookupCompleteFile(key), null)
  })
  it('serves the requested range when a fresh upstream ignores Range and caches the full body', async() => {
    const payload = makePatternBuffer(140_000)
    const upstream = await createUpstreamServer({ payload })
    upstream.state.ignoreRange = true
    const harness = createServerHarness()
    const key = { provider: 'wy', sourceTrackId: 'song-ignore-range', quality: '320k' }
    const session = await harness.server.registerStreamSession({
      ...key, upstreamUrl: upstream.url, musicInfo: { ...sampleMusicInfo, id: 'song-ignore-range' },
    })

    const res = await httpGet(session.proxyUrl, { Range: 'bytes=50000-' })
    assert.equal(res.statusCode, 206)
    assert.equal(res.headers['content-range'], `bytes 50000-${payload.length - 1}/${payload.length}`)
    assert.equal(sha256(res.body), sha256(payload.subarray(50000)))

    await harness.server.confirmSessionValidated(session.token)
    const complete = await harness.server.lookupCompleteFile(key)
    assert.notEqual(complete, null)
    assert.equal(sha256(require('node:fs').readFileSync(complete.filePath)), sha256(payload))
  })

  it('passes through a 206 without Content-Range on a fresh track without caching it', async() => {
    const payload = makePatternBuffer(90_000)
    const upstream = await createUpstreamServer({ payload })
    upstream.state.omitContentRange = true
    const harness = createServerHarness()
    const key = { provider: 'wy', sourceTrackId: 'song-no-content-range', quality: '320k' }
    const session = await harness.server.registerStreamSession({
      ...key, upstreamUrl: upstream.url, musicInfo: { ...sampleMusicInfo, id: 'song-no-content-range' },
    })

    const res = await httpGet(session.proxyUrl, { Range: 'bytes=30000-' })
    assert.equal(res.statusCode, 206)
    assert.equal(sha256(res.body), sha256(payload.subarray(30000)))
    await harness.server.abortStreamSession(session.token)
    assert.equal((await harness.db.audioCacheGet(key)).status, 'miss')
    assert.equal(await harness.storage.verifyPartFile(harness.storage.computeFileKey('wy', 'song-no-content-range', '320k')), null)
  })

  it('never writes a remote segment at a guessed offset when a 206 lacks Content-Range', async() => {
    const payload = makePatternBuffer(200_000)
    const upstream = await createUpstreamServer({ payload })
    const harness = createServerHarness()
    const key = { provider: 'wy', sourceTrackId: 'song-partial-no-cr', quality: '320k' }
    const input = { ...key, upstreamUrl: upstream.url, musicInfo: { ...sampleMusicInfo, id: 'song-partial-no-cr' } }
    const s1 = await harness.server.registerStreamSession(input)
    await httpGetPartialThenAbort(s1.proxyUrl, 40_000, { Range: 'bytes=0-' })
    await harness.server.abortStreamSession(s1.token)
    const before = await harness.db.audioCacheGet(key)
    assert.equal(before.value.state, 'partial')

    upstream.state.omitContentRange = true
    const s2 = await harness.server.registerStreamSession(input)
    const broken = await httpGet(s2.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(broken.statusCode, 502)
    await harness.server.abortStreamSession(s2.token)

    upstream.state.omitContentRange = false
    const s3 = await harness.server.registerStreamSession(input)
    const res = await httpGet(s3.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(sha256(res.body), sha256(payload))
  })
  it('asks upstream for identity encoding and relays an encoded body without caching it', async() => {
    const payload = makePatternBuffer(80_000)
    const upstream = await createUpstreamServer({ payload })
    upstream.state.gzipFull = true
    const harness = createServerHarness()
    const key = { provider: 'wy', sourceTrackId: 'song-gzip', quality: '320k' }
    const session = await harness.server.registerStreamSession({
      ...key, upstreamUrl: upstream.url, musicInfo: { ...sampleMusicInfo, id: 'song-gzip' },
    })
    const res = await httpGet(session.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(sha256(res.body), sha256(payload))
    assert.equal(upstream.state.requests[0].acceptEncoding, 'identity')
    await harness.server.confirmSessionValidated(session.token)
    await harness.server.abortStreamSession(session.token)
    assert.equal((await harness.db.audioCacheGet(key)).status, 'miss')
  })
})

describe('audio stream cache proxy robustness', () => {
  const register = (harness, upstream, sourceTrackId) => harness.server.registerStreamSession({
    provider: 'wy',
    sourceTrackId,
    quality: '320k',
    upstreamUrl: upstream.url,
    musicInfo: { ...sampleMusicInfo, id: sourceTrackId },
  })

  const diskFull = () => Object.assign(new Error('no space left'), { code: 'ENOSPC' })
  for (const [name, openPartWriter] of [
    ['the part file cannot be opened', async() => { throw diskFull() }],
    ['a chunk cannot be written', async() => ({ write: async() => { throw diskFull() }, close: async() => {} })],
  ]) {
    it(`keeps streaming upstream bytes when ${name}`, async() => {
      const payload = makePatternBuffer(120_000)
      const upstream = await createUpstreamServer({ payload })
      const harness = createServerHarness({
        wrapStorage: storage => ({
          ...storage,
          openPartWriter,
          writePartAt: async() => { throw diskFull() },
        }),
      })
      const session = await register(harness, upstream, 'song-disk-full')

      const res = await httpGetOutcome(session.proxyUrl, { Range: 'bytes=0-' })
      assert.equal(res.outcome, 'end')
      assert.equal(sha256(res.body), sha256(payload))
      await harness.server.abortStreamSession(session.token)
      // Nothing reached disk, so no range may be recorded for it.
      assert.equal((await harness.db.audioCacheGet({ provider: 'wy', sourceTrackId: 'song-disk-full', quality: '320k' })).status, 'miss')
    })
  }

  it('part writer writes chunks at their offsets and refuses writes once closed', async() => {
    const harness = createServerHarness()
    const fileKey = harness.storage.computeFileKey('wy', 'song-writer', '320k')
    const writer = await harness.storage.openPartWriter(fileKey)
    await writer.write(4, Buffer.from('world'))
    await writer.write(0, Buffer.from('hey '))
    await writer.close()
    assert.deepEqual(await harness.storage.readPartSlice(fileKey, 0, 9), Buffer.from('hey world'))
    await assert.rejects(writer.write(9, Buffer.from('!')))
  })

  it('part writer never follows a symlink planted at the part path', { skip: process.platform == 'win32' }, async() => {
    const fs = require('node:fs')
    const harness = createServerHarness()
    harness.storage.ensureDirectory()
    const fileKey = harness.storage.computeFileKey('wy', 'song-symlink', '320k')
    const outside = path.join(harness.fixture.path, 'outside.bin')
    fs.writeFileSync(outside, 'untouched')
    fs.symlinkSync(outside, harness.storage.getPartPath(fileKey))
    await assert.rejects(harness.storage.openPartWriter(fileKey))
    assert.equal(fs.readFileSync(outside, 'utf8'), 'untouched')
  })

  it('writes a whole upstream segment through one part-file handle', async() => {
    const payload = makePatternBuffer(200_000)
    const upstream = await createUpstreamServer({ payload })
    const writers = []
    const harness = createServerHarness({
      wrapStorage: storage => ({
        ...storage,
        openPartWriter: async fileKey => {
          const writer = await storage.openPartWriter(fileKey)
          const record = { writes: 0, closed: false }
          writers.push(record)
          return {
            write: async(offset, data) => {
              record.writes++
              await writer.write(offset, data)
            },
            close: async() => {
              record.closed = true
              await writer.close()
            },
          }
        },
        // Opening and validating the directory for every chunk blocks the main process.
        writePartAt: async() => { throw new Error('per-chunk write') },
      }),
    })
    const session = await register(harness, upstream, 'song-one-handle')

    const res = await httpGetOutcome(session.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(res.outcome, 'end')
    assert.equal(sha256(res.body), sha256(payload))
    assert.equal(writers.length, 1)
    assert.ok(writers[0].writes > 1, `expected several chunk writes, got ${writers[0].writes}`)
    assert.equal(writers[0].closed, true)
    const entry = await harness.db.audioCacheGet({ provider: 'wy', sourceTrackId: 'song-one-handle', quality: '320k' })
    assert.equal(entry.status, 'hit')
    assert.equal(entry.value.storedBytes, payload.length)
  })

  it('stops caching an older upstream body once another request resets the changed track', async() => {
    const oldPayload = makePatternBuffer(200_000)
    const newPayload = Buffer.from(oldPayload.map(byte => byte ^ 0xff))
    const upstream = await createUpstreamServer({ payload: oldPayload, etag: '"v1"' })
    let release
    const released = new Promise(resolve => { release = resolve })
    let signalBlocked
    const blocked = new Promise(resolve => { signalBlocked = resolve })
    let opened = 0
    const harness = createServerHarness({
      wrapStorage: storage => ({
        ...storage,
        openPartWriter: async fileKey => {
          const writer = await storage.openPartWriter(fileKey)
          // Hold the first request's second chunk write until the other request has reset the track.
          if (++opened > 1) return writer
          let writes = 0
          return {
            write: async(offset, data) => {
              if (++writes == 2) {
                signalBlocked()
                await released
              }
              await writer.write(offset, data)
            },
            close: () => writer.close(),
          }
        },
      }),
    })
    const session = await register(harness, upstream, 'song-reset-race')

    const stale = httpGetOutcome(session.proxyUrl, { Range: 'bytes=0-' }, 10_000)
    await Promise.race([
      blocked,
      new Promise((resolve, reject) => setTimeout(() => reject(new Error('the first request never wrote through a part writer')), 3000)),
    ])
    upstream.state.payload = newPayload
    upstream.state.etag = '"v2"'
    const fresh = await httpGetOutcome(session.proxyUrl, { Range: 'bytes=100000-' })
    assert.equal(fresh.outcome, 'end')
    assert.equal(sha256(fresh.body), sha256(newPayload.subarray(100_000)))
    release()
    // The first client still receives the version it started with.
    const staleRes = await stale
    assert.equal(staleRes.outcome, 'end')
    assert.equal(sha256(staleRes.body), sha256(oldPayload))

    // Every cached byte must belong to the new version.
    const res = await httpGetOutcome(session.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(res.outcome, 'end')
    assert.equal(sha256(res.body), sha256(newPayload))
  })

  it('delivers the final chunk when promoting the finished file fails', async() => {
    const payload = makePatternBuffer(120_000)
    const upstream = await createUpstreamServer({ payload })
    const harness = createServerHarness({
      wrapStorage: storage => ({
        ...storage,
        promotePartToComplete: async() => { throw Object.assign(new Error('rename blocked'), { code: 'EPERM' }) },
      }),
    })
    const session = await register(harness, upstream, 'song-promote-fails')
    await harness.server.confirmSessionValidated(session.token)

    const res = await httpGetOutcome(session.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(res.outcome, 'end')
    assert.equal(sha256(res.body), sha256(payload))
  })

  it('relays a fresh upstream body of unknown length instead of answering 416', async() => {
    const payload = makePatternBuffer(100_000)
    const upstream = await createUpstreamServer({ payload })
    upstream.state.chunkedFull = true
    const harness = createServerHarness()
    const session = await register(harness, upstream, 'song-chunked')

    const res = await httpGetOutcome(session.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(res.statusCode, 200)
    assert.equal(res.outcome, 'end')
    assert.equal(sha256(res.body), sha256(payload))
  })

  const cacheAroundGap = async(harness, upstream, sourceTrackId) => {
    const session = await register(harness, upstream, sourceTrackId)
    assert.equal((await httpGet(session.proxyUrl, { Range: 'bytes=0-49999' })).body.length, 50_000)
    assert.equal((await httpGet(session.proxyUrl, { Range: 'bytes=150000-' })).body.length, 50_000)
    return session
  }

  it('fetches the rest of a remote gap when the upstream caps each range response', async() => {
    const payload = makePatternBuffer(200_000)
    const upstream = await createUpstreamServer({ payload })
    const harness = createServerHarness()
    const session = await cacheAroundGap(harness, upstream, 'song-short-segment')

    // The gap [50000, 150000) must come from upstream, which now caps each range at 16 KiB.
    upstream.state.maxRangeBytes = 16_384
    const before = upstream.state.requests.length
    const res = await httpGetOutcome(session.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(res.outcome, 'end')
    assert.equal(sha256(res.body), sha256(payload))
    assert.ok(upstream.state.requests.length - before > 1, 'the capped gap needs several upstream requests')
  })

  it('aborts instead of splicing in a changed upstream file while refetching a capped gap', async() => {
    const payload = makePatternBuffer(200_000)
    const newPayload = Buffer.from(payload.map(byte => byte ^ 0xff))
    const upstream = await createUpstreamServer({ payload })
    const harness = createServerHarness()
    const session = await cacheAroundGap(harness, upstream, 'song-changed-mid-gap')

    upstream.state.maxRangeBytes = 16_384
    let gapRequests = 0
    // The file changes after the first capped response, before the proxy asks for the rest.
    upstream.state.onRequest = () => {
      if (++gapRequests == 2) {
        upstream.state.payload = newPayload
        upstream.state.etag = '"v2"'
      }
    }
    const res = await httpGetOutcome(session.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(res.outcome, 'error')
    assert.ok(res.body.equals(payload.subarray(0, res.body.length)), 'only bytes of the original file may be sent')
  })

  it('aborts without misaligning bytes when an upstream stops serving the rest of a gap', async() => {
    const payload = makePatternBuffer(200_000)
    const upstream = await createUpstreamServer({ payload })
    const harness = createServerHarness()
    const session = await cacheAroundGap(harness, upstream, 'song-gap-gone')

    upstream.state.maxRangeBytes = 16_384
    let gapRequests = 0
    // After the first capped response every further range is refused.
    upstream.state.onRequest = () => {
      if (++gapRequests == 2) upstream.state.payload = Buffer.alloc(0)
    }
    const res = await httpGetOutcome(session.proxyUrl, { Range: 'bytes=0-' })
    assert.equal(res.outcome, 'error')
    assert.ok(res.body.equals(payload.subarray(0, res.body.length)), 'every byte sent must sit at its real offset')
  })

  it('expires a stream session an hour after its last use, not after its creation', async() => {
    const payload = makePatternBuffer(60_000)
    const upstream = await createUpstreamServer({ payload })
    let clock = 10_000_000
    const harness = createServerHarness({ now: () => clock })
    const longTrack = await register(harness, upstream, 'song-long-mix')

    clock += 59 * 60_000
    assert.equal((await httpGet(longTrack.proxyUrl, { Range: 'bytes=0-1023' })).statusCode, 206)
    // 61 minutes after creation but only 2 minutes after the last request: a new
    // registration sweeps expired sessions and must keep this one.
    clock += 2 * 60_000
    await register(harness, upstream, 'song-next')
    assert.equal((await httpGet(longTrack.proxyUrl, { Range: 'bytes=1024-2047' })).statusCode, 206)

    clock += 61 * 60_000
    await register(harness, upstream, 'song-after-idle')
    assert.equal((await httpGet(longTrack.proxyUrl, { Range: 'bytes=2048-3071' })).statusCode, 404)
  })

  it('keeps cached entries that are looked up or deleted while the cache dir switch is pending', async() => {
    const fs = require('node:fs')
    const payload = makePatternBuffer(100_000)
    const upstream = await createUpstreamServer({ payload })
    let customDir = ''
    const harness = createServerHarness({ getCustomDir: () => customDir })
    await harness.server.initialize()
    const key = { provider: 'wy', sourceTrackId: 'song-pending-lookup', quality: '320k' }
    const session = await register(harness, upstream, key.sourceTrackId)
    await harness.server.confirmSessionValidated(session.token)
    assert.equal(sha256((await httpGet(session.proxyUrl, { Range: 'bytes=0-' })).body), sha256(payload))
    assert.equal((await harness.db.audioCacheGet(key)).value.state, 'complete')

    const newDir = path.join(harness.fixture.path, 'moved-audio-cache')
    fs.mkdirSync(newDir)
    // The setting has changed but the files have not been migrated yet.
    customDir = newDir
    assert.equal(await harness.server.lookupCompleteFile(key), null)
    assert.equal(await harness.server.findBestCompleteFile({ provider: 'wy', sourceTrackId: key.sourceTrackId }), null)
    assert.equal((await harness.db.audioCacheGet(key)).status, 'hit')

    await harness.server.switchCacheDir()
    const found = await harness.server.lookupCompleteFile(key)
    assert.ok(found != null && found.filePath.startsWith(newDir), 'the migrated file is found in the new dir')
  })

  it('deletes an entry after a pending cache dir switch has moved its file', async() => {
    const fs = require('node:fs')
    const payload = makePatternBuffer(100_000)
    const upstream = await createUpstreamServer({ payload })
    let customDir = ''
    let releaseMigration
    const migrationReleased = new Promise(resolve => { releaseMigration = resolve })
    const harness = createServerHarness({
      getCustomDir: () => customDir,
      wrapStorage: storage => ({
        ...storage,
        migrateEntriesToDir: async(...args) => {
          await migrationReleased
          return storage.migrateEntriesToDir(...args)
        },
      }),
    })
    await harness.server.initialize()
    const key = { provider: 'wy', sourceTrackId: 'song-pending-delete', quality: '320k' }
    const session = await register(harness, upstream, key.sourceTrackId)
    await harness.server.confirmSessionValidated(session.token)
    await httpGet(session.proxyUrl, { Range: 'bytes=0-' })
    await harness.server.abortStreamSession(session.token)
    const fileKey = harness.storage.computeFileKey(key.provider, key.sourceTrackId, key.quality)

    const newDir = path.join(harness.fixture.path, 'moved-audio-cache')
    fs.mkdirSync(newDir)
    customDir = newDir
    const switching = harness.server.switchCacheDir()
    // The user deletes the entry while its file is still waiting to be migrated.
    const deleting = harness.server.deleteEntry(key)
    await new Promise(resolve => setTimeout(resolve, 50))
    releaseMigration()
    await switching
    await deleting

    assert.equal((await harness.db.audioCacheGet(key)).status, 'miss')
    for (const dir of [newDir, harness.storage.defaultAudioCacheRoot]) {
      const left = fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.startsWith(fileKey)) : []
      assert.deepEqual(left, [], `no file of the deleted entry is left in ${dir}`)
    }
  })

  it('relays without caching while the cache is being cleared', async() => {
    const payload = makePatternBuffer(150_000)
    const upstream = await createUpstreamServer({ payload })
    let signalClearing
    const clearing = new Promise(resolve => { signalClearing = resolve })
    let releaseClear
    const clearReleased = new Promise(resolve => { releaseClear = resolve })
    const harness = createServerHarness({
      wrapStorage: storage => ({
        ...storage,
        clearAllFiles: async() => {
          signalClearing()
          await clearReleased
          await storage.clearAllFiles()
        },
      }),
    })
    const key = { provider: 'wy', sourceTrackId: 'song-clear-race', quality: '320k' }
    const first = await register(harness, upstream, key.sourceTrackId)
    await httpGet(first.proxyUrl, { Range: 'bytes=0-49999' })

    const clearDone = harness.server.clearAll()
    await clearing
    // Playback starts again while the files are still being deleted.
    const during = await register(harness, upstream, key.sourceTrackId)
    const res = await httpGetOutcome(during.proxyUrl, { Range: 'bytes=0-99999' })
    assert.equal(res.outcome, 'end')
    assert.equal(sha256(res.body), sha256(payload.subarray(0, 100_000)))
    releaseClear()
    await clearDone

    assert.equal((await harness.db.audioCacheGet(key)).status, 'miss', 'nothing is recorded for files the clear deletes')
    const after = await httpGetOutcome(during.proxyUrl, { Range: 'bytes=0-99999' })
    assert.equal(after.outcome, 'end')
    assert.equal(sha256(after.body), sha256(payload.subarray(0, 100_000)))
  })

  it('does not record bytes written into a new cache dir before the switch migrates the old one', async() => {
    const fs = require('node:fs')
    const payload = makePatternBuffer(300_000)
    const upstream = await createUpstreamServer({ payload })
    let customDir = ''
    const harness = createServerHarness({ getCustomDir: () => customDir })
    await harness.server.initialize()

    const first = await register(harness, upstream, 'song-switch-race')
    await httpGet(first.proxyUrl, { Range: 'bytes=0-49999' })
    await httpGet(first.proxyUrl, { Range: 'bytes=200000-249999' })

    const newDir = path.join(harness.fixture.path, 'new-audio-cache')
    fs.mkdirSync(newDir)
    // The setting has changed but switchCacheDir() has not run yet.
    customDir = newDir
    const during = await httpGet(first.proxyUrl, { Range: 'bytes=100000-149999' })
    assert.equal(sha256(during.body), sha256(payload.subarray(100_000, 150_000)))
    await harness.server.switchCacheDir()

    const second = await register(harness, upstream, 'song-switch-race')
    const res = await httpGet(second.proxyUrl, { Range: 'bytes=100000-149999' })
    assert.equal(sha256(res.body), sha256(payload.subarray(100_000, 150_000)))
  })
})
