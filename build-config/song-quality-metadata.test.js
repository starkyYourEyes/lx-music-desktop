const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const load = require('../scripts/test-utils/load-ts-module')

const root = path.resolve(__dirname, '../src')
const sdk = path.join(root, 'renderer/utils/musicSdk')
const formatters = load(path.join(root, 'common/utils/common.ts'))
const qualityMetadata = load(path.join(root, 'renderer/utils/musicSdk/qualityMetadata.ts'), {
  '@common/utils/common': formatters,
})

const loadSdk = file => load(path.join(sdk, file), {
  '../qualityMetadata': qualityMetadata,
  '../../index': { ...formatters, decodeName: str => str },
  '../../request': {},
  '../utils': { formatSingerName: () => '' },
  './utils/index': {},
  './utils/crypto': {},
  './util': {},
})

test('QQ search and playlists use the three size_new positions, rejecting absent and zero sizes', () => {
  const search = loadSdk('tx/musicSearch.js').default
  const playlist = loadSdk('tx/songList.js').default
  const song = {
    id: 41,
    mid: 'mid',
    album: {},
    singer: [],
    interval: 80,
    file: { media_mid: 'media', size_128mp3: 1024, size_flac: '0', size_new: ['4096', 2048, 3072] },
  }
  for (const result of [search.handleResult([song])[0], playlist.filterListDetail([song])[0]]) {
    assert.deepEqual(result.types, [
      { type: '128k', size: '1.00 KB' },
      { type: 'atmos', size: '2.00 KB' },
      { type: 'atmos_plus', size: '3.00 KB' },
      { type: 'master', size: '4.00 KB' },
    ])
    assert.deepEqual(result._types.master, { size: '4.00 KB' })
    assert.equal(result.songId, 41)
  }
  const partial = { ...song, file: { media_mid: 'media', size_hires: 1024, size_new: [0, -1, '0'] } }
  assert.deepEqual(search.handleResult([partial])[0]._types, { flac24bit: { size: '1.00 KB' } })
})

test('NetEase search and details only advertise a reported level or file, without inferring lower premium tiers', () => {
  const search = loadSdk('wy/musicSearch.js').default
  const detail = loadSdk('wy/musicDetail.js').default
  const song = { id: 7, ar: [], al: {}, dt: 60000, privilege: { id: 7, maxBrLevel: 'jymaster', maxbr: 128000 }, l: { size: 1024 } }
  assert.deepEqual(search.handleResult([song])[0]._types, { '128k': { size: '1.00 KB' }, master: { size: null } })
  const songs = [{ ...song, hr: { size: 2048 }, jm: { size: 4096 } }]
  const privileges = [{ id: 7, maxBrLevel: 'jyeffect', maxbr: 128000 }]
  assert.deepEqual(detail.filterList({ songs, privileges })[0].types, [
    { type: '128k', size: '1.00 KB' },
    { type: 'flac24bit', size: '2.00 KB' },
    { type: 'atmos', size: null },
    { type: 'master', size: '4.00 KB' },
  ])
})

test('Kugou reads each file hash separately and excludes empty or unmapped variants', () => {
  const { filterMusicInfoList } = loadSdk('kg/musicInfo.js')
  const [song] = filterMusicInfoList([{
    album_info: {},
    audio_info: { audio_id: 70, hash: 'base', filesize: '1024', hash_high: 'hi', filesize_high: '2048' },
    relate_goods: [
      { quality: 'viper_atmos', info: { filesize: 4096 }, hash: 'at' },
      { quality: 'viper_clear', info: { filesize: 8192 }, hash: 'ma' },
      { quality: 'dolby', info: { filesize: 4096 }, hash: 'other' },
      { quality: 'flac', info: { filesize: 4096 }, hash: '' },
    ],
  }])
  assert.deepEqual(song.types, [
    { type: '128k', size: '1.00 KB', hash: 'base' },
    { type: 'flac24bit', size: '2.00 KB', hash: 'hi' },
    { type: 'atmos', size: '4.00 KB', hash: 'at' },
    { type: 'master', size: '8.00 KB', hash: 'ma' },
  ])
  assert.equal(song.hash, 'base')
  assert.equal(song._types.master.hash, 'ma')
  const search = loadSdk('kg/musicSearch.js').default
  assert.deepEqual(search.filterData({ FileSize: 1024, FileHash: 'base', ResFileSize: 2048 })._types,
    { '128k': { size: '1.00 KB', hash: 'base' } })
})

const online = (source, id) => ({
  source,
  meta: {
    songId: source == 'tx' ? 'mid' + id : id,
    ...(source == 'tx' ? { id } : source == 'kg' ? { hash: 'hash' + id } : {}),
    qualitys: [{ type: '128k', size: '3 MB' }],
    _qualitys: { '128k': { size: '3 MB' } },
  },
})

const setup = (respond) => {
  const calls = []
  const api = load(path.join(sdk, 'qualityDetail.ts'), {
    './qualityMetadata': qualityMetadata,
    '../request': {
      httpFetch(url, options) {
        const call = { url, ...options, cancelled: false }
        calls.push(call)
        return { promise: respond(call), cancelHttp() { call.cancelled = true } }
      },
    },
  })
  return { ...api, calls }
}

test('ordinary quality, invalid identifiers, complete songs and unsupported tiers make no requests', async() => {
  const { refreshMusicQuality, refreshMusicQualityList, calls } = setup(async() => ({}))
  const song = online('tx', 1)
  song.meta._qualitys.master = { size: '5 MB' }
  await refreshMusicQuality(song, ['master'])
  await refreshMusicQualityList([online('kg', 2), online('tx', 3)], ['128k', '320k', 'flac'])
  await refreshMusicQuality(online('kg', 2), ['atmos_plus'])
  await refreshMusicQualityList([online('wy', 3), online('wy', 4)], ['master'])
  await refreshMusicQuality(online('wy', '1&other=2'), ['master'])
  await refreshMusicQuality(online('tx', undefined), ['master'])
  await refreshMusicQuality(online('kw', 1), ['master'])
  assert.deepEqual(calls, [])
})

test('QQ deduplicates concurrent lookups using numeric song IDs, never associates by position', async() => {
  const { refreshMusicQuality, refreshMusicQualityList, calls } = setup(async() => ({
    statusCode: 200,
    body: {
      code: 0,
      req: {
        code: 0,
        data: {
          tracks: [
            { id: 2, file: { size_new: [0, 0, 4096] } },
            { id: 1, file: { size_new: [2048, 0, 0] } },
          ],
        },
      },
    },
  }))
  const first = online('tx', 1)
  const second = online('tx', 2)
  const duplicate = online('tx', 1)
  await Promise.all([
    refreshMusicQualityList([first, second, first], ['master']),
    refreshMusicQuality(duplicate, ['master']),
  ])
  const again = online('tx', 1)
  await refreshMusicQuality(again, ['master'])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].body.req.method, 'CgiGetTrackInfo')
  assert.deepEqual(calls[0].body.req.param.ids, [1, 2])
  for (const song of [first, duplicate, again]) {
    assert.deepEqual(song.meta.qualitys, [{ type: '128k', size: '3 MB' }, { type: 'master', size: '2.00 KB' }])
  }
  assert.deepEqual(second.meta._qualitys.atmos_plus, { size: '4.00 KB' })
  assert.equal(second.meta._qualitys.master, undefined)
})

test('Kugou batches at most 100, retains existing hashes and continues past an unsuccessful batch', async() => {
  let active = 0
  let peak = 0
  const { refreshMusicQualityList, calls } = setup(async({ body: { resource } }) => {
    peak = Math.max(peak, ++active)
    await Promise.resolve()
    active--
    if (resource[0].hash == 'hash101') throw new Error('offline')
    const data = resource.map(({ hash }) => ({
      relate_goods: [
        { quality: 'high', hash: hash + '-hi', info: { filesize: 2048 } },
        { quality: 'viper_clear', hash: hash + '-master', info: { filesize: 4096 } },
      ],
    }))
    return { statusCode: 200, body: { error_code: 0, data } }
  })
  const songs = Array.from({ length: 201 }, (_, index) => online('kg', index + 1))
  songs[0].meta._qualitys['128k'].hash = 'hash1'
  await refreshMusicQualityList(songs, ['master'])
  assert.deepEqual(calls.map(call => call.body.resource.length), [100, 100, 1])
  assert.equal(peak, 1)
  assert.ok(calls[0].body.qualities.includes('viper_clear'))
  assert.deepEqual(songs[0].meta.qualitys.map(item => [item.type, item.hash]), [
    ['128k', 'hash1'], ['flac24bit', 'hash1-hi'], ['master', 'hash1-master'],
  ])
  assert.deepEqual(songs[100], online('kg', 101))
  assert.equal(songs[200].meta._qualitys.master.hash, 'hash201-master')
})

test('NetEase requires successful HTTP and API status and preserves the original song on failure', async() => {
  for (const [statusCode, code] of [[503, 200], [200, 403], [200, 200]]) {
    const { refreshMusicQuality, calls } = setup(async() => ({
      statusCode, body: { code, data: { hr: { size: 1024 }, je: { size: 2048 }, jm: { size: 4096 } } },
    }))
    const song = online('wy', 82)
    await refreshMusicQuality(song, ['master'])
    assert.match(calls[0].url, /song\/music\/detail\/get\?songId=82$/)
    if (statusCode != 200 || code != 200) assert.deepEqual(song, online('wy', 82))
    else {
      assert.deepEqual(song.meta._qualitys, {
        '128k': { size: '3 MB' }, flac24bit: { size: '1.00 KB' }, atmos: { size: '2.00 KB' }, master: { size: '4.00 KB' },
      })
    }
  }
})

test('a stalled detail request is cancelled and cannot stall playback or start more batches', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100 })
  const { refreshMusicQualityList, calls } = setup(() => new Promise(() => {}))
  const songs = Array.from({ length: 150 }, (_, index) => online('tx', index + 1))
  const pending = refreshMusicQualityList(songs, ['master'])
  t.mock.timers.tick(3000)
  await pending
  assert.equal(calls.length, 1)
  assert.ok(calls[0].cancelled)
  assert.deepEqual(songs[0], online('tx', 1))
})

test('reused or mutated song objects cannot overwrite another track or contaminate a cached response', async() => {
  const { refreshMusicQuality, calls } = setup(async() => ({
    statusCode: 200, body: { code: 200, data: { je: { size: 2048 } } },
  }))
  const first = online('wy', 11)
  await refreshMusicQuality(first, ['atmos'])
  first.meta._qualitys.atmos.size = 'changed'
  const next = online('wy', 11)
  await refreshMusicQuality(next, ['atmos'])
  assert.equal(calls.length, 1)
  assert.equal(next.meta._qualitys.atmos.size, '2.00 KB')
  const reused = online('wy', 65)
  const pending = refreshMusicQuality(reused, ['atmos'])
  reused.meta = online('wy', 72).meta
  await pending
  assert.deepEqual(reused, online('wy', 72))
})

test('Kugou keeps the submitted hash intact and matches reordered replies case-insensitively', async() => {
  const { refreshMusicQualityList, calls } = setup(async() => ({
    statusCode: 200,
    body: {
      error_code: 0,
      data: [
        { hash: 'hash2', relate_goods: [{ quality: 'high', info: { filesize: 2048 }, hash: 'Hi-2' }] },
        { hash: 'HASH1', relate_goods: [{ quality: 'high', info: { filesize: 4096 }, hash: 'Hi-1' }] },
      ],
    },
  }))
  const songs = [online('kg', 1), online('kg', 2)]
  songs[1].meta.hash = 'HASH2'
  await refreshMusicQualityList(songs, ['flac24bit'])
  assert.deepEqual(calls[0].body.resource.map(r => r.hash), ['hash1', 'HASH2'])
  assert.deepEqual(songs.map(s => s.meta._qualitys.flac24bit.hash), ['Hi-1', 'Hi-2'])
})

test('old Kugou tracks keep hashes from the list even if the lookup map is incomplete', async() => {
  const { refreshMusicQuality } = setup(async() => ({
    statusCode: 200,
    body: { error_code: 0, data: [{ relate_goods: [{ quality: 'high', hash: 'Hi', info: { filesize: 2048 } }] }] },
  }))
  const old = online('kg', 8)
  old.meta.qualitys[0].hash = 'Old'
  old.meta._qualitys = {}
  await refreshMusicQuality(old, ['flac24bit'])
  assert.deepEqual(old.meta._qualitys, { '128k': { size: '3 MB', hash: 'Old' }, flac24bit: { size: '2.00 KB', hash: 'Hi' } })
})
