const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const load = require('../scripts/test-utils/load-ts-module')
const {
  createMusicFacadeHarness, createSessionHarness, onlineMusic,
} = require('./test-utils/playback-fallback-harness')

const loadSrc = (file, mocks) => load(path.resolve(__dirname, '../src', file), mocks)
const song = {
  ...onlineMusic,
  meta: { ...onlineMusic.meta, _qualitys: { master: {}, atmos: {}, flac24bit: {}, '320k': {} } },
}
const capabilities = { sources: { wy: { actions: ['musicUrl'], qualitys: ['320k', 'flac24bit', 'atmos', 'master'] } } }

test('premium quality is canonical, ordered, and capped by the request', () => {
  const { normalizeQuality, getQualityOrder } = loadSrc('common/utils/quality.ts')
  assert.equal(normalizeQuality('hires'), 'flac24bit')
  assert.equal(normalizeQuality('bogus'), undefined)
  assert.deepEqual(getQualityOrder('master').slice(0, 5), ['master', 'atmos_plus', 'atmos', 'flac24bit', 'flac'])
  assert.deepEqual(getQualityOrder('atmos', true), ['atmos'])
  assert.deepEqual(getQualityOrder('320k'), ['320k', '192k', '128k'])
})

test('strict playback ignores unverified and downgraded results, including stale caches', async() => {
  const calls = []
  const session = createSessionHarness({
    musicInfo: song,
    requestedQuality: 'master',
    strictQuality: true,
    capabilities,
    sourceIds: ['plain', 'lower', 'exact'],
    cachedValue: { url: 'https://cached', reportedQuality: null },
    request: async({ apiId, quality }) => {
      calls.push([apiId, quality])
      return { url: 'https://' + apiId, resolvedQuality: quality, reportedQuality: { lower: '320k', exact: 'master' }[apiId] }
    },
  })
  const candidate = await session.nextCandidate()
  assert.equal(candidate.url, 'https://exact')
  assert.deepEqual(calls, [['plain', 'master'], ['lower', 'master'], ['exact', 'master']])
})

test('strict playback rejects unsupported quality and lower offline fallback', async() => {
  const session = createSessionHarness({
    musicInfo: song,
    requestedQuality: 'atmos_plus',
    strictQuality: true,
    capabilities,
    request: async() => ({ url: 'https://lower', reportedQuality: 'atmos', resolvedQuality: 'atmos' }),
    findOfflineFallback: async() => ({ url: 'file://lower', quality: 'atmos', qualityConfirmed: true }),
  })
  await assert.rejects(session.nextCandidate(), { scope: 'session' })
})

test('strict preload cannot use a lower-quality download, an unverified download or an unverified cache', async() => {
  const lookups = []
  const harness = createMusicFacadeHarness({
    requestedQuality: 'master',
    strictQuality: true,
    downloadList: ['320k', 'master'].map(quality => ({ isComplate: true, metadata: { musicInfo: song, quality } })),
    lookupAudioCacheComplete: async input => {
      lookups.push(input)
      return { filePath: 'old', quality: input.quality, qualityConfirmed: false }
    },
  })
  const result = await harness.createPlaybackRequest({ musicInfo: song, reason: 'preload' })
  assert.equal(result.kind, 'session')
  assert.equal(lookups[0].qualityConfirmed, true)
})

test('non-strict playback uses the highest mutual lower tier, without confirming plain URLs', async() => {
  const registered = []
  const session = createSessionHarness({
    musicInfo: song,
    requestedQuality: 'atmos_plus',
    capabilities,
    request: async({ quality }) => ({ url: 'https://audio', resolvedQuality: quality }),
    audioStreamCache: { registerStream: async input => { registered.push(input); return null } },
  })
  const result = await session.nextCandidate()
  assert.equal(result.quality, 'atmos')
  assert.equal(result.reportedQuality, undefined)
  assert.equal(registered[0].qualityConfirmed, false)
})

test('premium detail refresh happens only for a higher supported missing tier', async() => {
  const calls = []
  const track = { ...song, meta: { ...song.meta, _qualitys: { atmos: {} } } }
  const session = createSessionHarness({
    musicInfo: track,
    requestedQuality: 'master',
    capabilities,
    refreshMusicQuality: async(info, wanted) => {
      calls.push(wanted)
      info.meta._qualitys.master = {}
    },
    request: async({ quality }) => ({ url: 'https://audio', resolvedQuality: quality, reportedQuality: quality }),
  })
  assert.equal((await session.nextCandidate()).quality, 'master')
  assert.deepEqual(calls, [['master']])
})

const loadDownloadUtils = () => loadSrc('renderer/worker/download/utils.ts', {
  '@common/constants': { DOWNLOAD_STATUS: { WAITING: 'waiting', ERROR: 'error' } },
  '@common/utils/common': { filterFileName: value => value },
  '@common/utils/tools': loadSrc('common/utils/tools.ts'),
  './lrcTool': {},
})

test('batch download selection respects the intersection, order and strict mode', () => {
  const utils = loadDownloadUtils()
  assert.equal(utils.getMusicType(song, 'atmos_plus', { wy: ['320k', 'flac24bit', 'master'] }), 'flac24bit')
  assert.equal(utils.getMusicType(song, 'atmos_plus', { wy: ['320k', 'master'] }, true), null)
  assert.equal(utils.getMusicType(song, '320k', { wy: ['master'] }), null)
  const mf = { source: 'mf', meta: { track: '{"qualities":{"standard":{},"low":{}}}' } }
  assert.equal(utils.getMusicType(mf, 'master', {}), '320k')
  assert.equal(utils.getMusicType(mf, 'flac', {}, true), null)
  assert.equal(utils.getMusicType({ source: 'mf', meta: { track: '{}' } }, 'master', {}), 'flac24bit')
  assert.equal(utils.getExt('master'), 'flac')
  assert.equal(utils.getExt('atmos_plus'), 'flac')
  assert.equal(utils.getExt('atmos'), 'flac')
})

test('batch download requests a song even when its stored quality info is missing or stale, except in strict mode', () => {
  const { createDownloadInfo } = loadDownloadUtils()
  const create = (stored, requested, supported, strict = false) => {
    const musicInfo = { ...song, meta: { ...song.meta, _qualitys: stored } }
    const info = createDownloadInfo(musicInfo, requested, '歌名', { wy: supported }, 'list', strict, 'unavailable')
    return [info.status, info.metadata.quality]
  }
  assert.deepEqual(create({}, '320k', ['128k', '320k', 'flac']), ['waiting', '128k'])
  assert.deepEqual(create({ '320k': {} }, '128k', ['128k', '320k', 'flac']), ['waiting', '128k'])
  assert.deepEqual(create({}, 'flac', ['flac', '320k']), ['waiting', '320k'], 'the source has no 128k')
  // A platform the primary source does not offer can still be served by another source.
  assert.deepEqual(create({ flac: {} }, 'flac', undefined), ['waiting', '128k'])

  assert.deepEqual(create({}, '128k', ['320k', 'flac']), ['error', '128k'], 'the source only has better tiers')
  assert.deepEqual(create({}, '320k', ['128k', '320k'], true), ['error', '320k'])
  assert.deepEqual(create({ flac: {} }, 'flac', undefined, true), ['error', 'flac'])
})

test('custom API bridge negotiates hires aliases and never infers reported quality from a plain URL', async() => {
  const handlers = new Map()
  const sent = []
  let lx
  loadSrc('main/modules/userApi/renderer/preload.js', {
    electron: {
      ipcRenderer: { on: (key, handler) => handlers.set(key, handler), send: (key, msg) => sent.push(msg) },
      contextBridge: { exposeInMainWorld: (name, value) => { if (name == 'lx') lx = value } },
      webFrame: { executeJavaScript: async() => {} },
    },
    '../rendererEvent/name': { initEnv: 'initEnv', request: 'request' },
    needle: {},
    tunnel: {},
  })
  handlers.get('initEnv')(null, { apiInfo: {}, proxy: {} })
  await lx.send('inited', {
    sources: {
      tx: { type: 'music', actions: ['musicUrl'], qualitys: ['hires', 'master', 'atmos', 'atmos_plus', 'invalid'] },
    },
  })
  assert.deepEqual(sent.pop().data.sources.tx.qualitys, ['flac24bit', 'atmos', 'atmos_plus', 'master'])
  const url = 'https://audio.example/track'
  for (const response of [url, { url, type: 'hires' }, { url, quality: 'atmos' }]) {
    let received
    await lx.on('request', async({ info }) => { received = info; return response })
    handlers.get('request')(null, {
      requestId: 'id',
      data: {
        source: 'tx', action: 'musicUrl', info: { type: 'flac24bit', musicInfo: { _types: { flac24bit: { size: '3M' } } } },
      },
    })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(received.type, 'hires')
    assert.equal(received.musicInfo._types.hires.size, '3M')
    const data = sent.pop().data.result.data
    assert.equal(data.url, url)
    assert.equal(data.type, typeof response == 'string' ? undefined : response.quality ?? 'flac24bit')
  }
})

test('legacy alias conversion keeps one Hi-Res row and removes bogus old QQ sizes', () => {
  const { fixNewMusicInfoQuality } = loadSrc('common/utils/tools.ts')
  const track = (type, size) => ({
    source: 'tx',
    meta: { _qualitys: { [type]: { size } }, qualitys: [{ type, size }] },
  })
  for (const type of ['hires', 'flac32bit', 'flac24bit']) {
    assert.deepEqual(fixNewMusicInfoQuality(track(type, null)), track('flac24bit', null))
  }
  const { getMusicQualityBadge } = loadSrc('renderer/components/material/musicQualityBadge.ts')
  for (const size of ['0 B', 'NaN undefined']) {
    const info = track('flac24bit', size)
    assert.equal(getMusicQualityBadge(info), null)
    assert.deepEqual(fixNewMusicInfoQuality(info).meta, { _qualitys: {}, qualitys: [] })
  }
})

test('download quality confirmation survives restart without leaking into music metadata', () => {
  let rows = []
  const repository = () => loadSrc('main/worker/dbService/modules/download/index.ts', {
    '@common/utils/common': { arrPush: (list, values) => list.push(...values) },
    './dbHelper': {
      queryDownloadList: () => rows,
      insertDownloadList: values => { rows = values },
      updateDownloadList: values => { rows = values },
    },
  })
  const task = { id: 'download', metadata: { musicInfo: song, quality: 'master' } }
  repository().downloadInfoSave([task], 'bottom')
  assert.equal(repository().getDownloadList()[0].metadata.reportedQuality, null)
  task.metadata.reportedQuality = 'master'
  repository().downloadInfoUpdate([task])
  const downloaded = repository().getDownloadList()[0]
  assert.equal(downloaded.metadata.reportedQuality, 'master')
  assert.deepEqual(downloaded.metadata.musicInfo, song)
})

test('download lookup after restart reads only the tasks of that song, with no full list cached', () => {
  const id = 'mf_' + 'c'.repeat(32) + '_track'
  const calls = []
  const repository = loadSrc('main/worker/dbService/modules/download/index.ts', {
    '@common/utils/common': {},
    './dbHelper': {
      queryDownloadList: musicId => {
        calls.push(musicId)
        return [{ id: id + '_320k_mp3', musicInfo: JSON.stringify({ id, source: 'mf' }), quality: '320k', isComplate: 1 }]
      },
    },
  })
  assert.equal(repository.getDownloadList(id)[0].metadata.musicInfo.source, 'mf')
  assert.equal(calls[0], id)
  repository.getDownloadList()
  assert.equal(calls.length, 2)
  assert.equal(calls[1], undefined)
})
