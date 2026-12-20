const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadModule = require('../scripts/test-utils/load-ts-module')

const root = path.join(__dirname, '../src')
const formatters = loadModule(path.join(root, 'common/utils/common.ts'))
const qualityMetadata = loadModule(path.join(root, 'renderer/utils/musicSdk/qualityMetadata.ts'), {
  '@common/utils/common': formatters,
})
const primary = '/api/search/song/get'
const fallback = '/api/cloudsearch/pc'
const song = {
  id: 2124731026,
  name: '5:20AM',
  ar: [{ name: '刀酱' }, { name: 'Guest' }],
  al: { id: 123, name: 'Album', picUrl: 'cover.jpg' },
  dt: 161280,
  privilege: { maxbr: 999000, maxBrLevel: 'hires' },
  l: { size: 1024 },
  h: { size: 2048 },
  sq: { size: 4096 },
  hr: { size: 8192 },
}
const resource = baseInfo => ({ resourceType: 'song', baseInfo })
const page = (resources, totalCount, hasMore) => ({ code: 200, data: { resources, totalCount, hasMore } })

const setup = (...responses) => {
  const calls = []
  const api = loadModule(path.join(root, 'renderer/utils/musicSdk/wy/musicSearch.js'), {
    '../qualityMetadata': qualityMetadata,
    '../../index': formatters,
    './utils/index': {
      eapiRequest(url, data) {
        calls.push({ url, ...data })
        assert.ok(responses.length, 'unexpected request to ' + url)
        const body = responses.shift()
        return { promise: body instanceof Error ? Promise.reject(body) : Promise.resolve({ body }) }
      },
    },
  }).default
  return { api, calls }
}

test('song search maps resource metadata, ordered qualities and pagination', async() => {
  const { api, calls } = setup(page([resource(song)], 31, false))
  const result = await api.search('5:20AM 刀酱', 2)
  assert.deepEqual(calls, [{ url: primary, keyword: '5:20AM 刀酱', scene: 'normal', offset: 30, limit: 20 }])
  const types = [
    { type: '128k', size: '1.00 KB' }, { type: '320k', size: '2.00 KB' },
    { type: 'flac', size: '4.00 KB' }, { type: 'flac24bit', size: '8.00 KB' },
  ]
  assert.deepEqual(result, {
    list: [{
      singer: '刀酱、Guest',
      name: '5:20AM',
      albumName: 'Album',
      albumId: 123,
      source: 'wy',
      interval: '02:41',
      songmid: 2124731026,
      img: 'cover.jpg',
      lrc: null,
      types,
      _types: Object.fromEntries(types.map(({ type, size }) => [type, { size }])),
      typeUrl: {},
    }],
    allPage: 2,
    limit: 30,
    total: 31,
    source: 'wy',
  })
  assert.deepEqual([api.page, api.limit, api.allPage, api.total], [2, 30, 2, 31])
})

const resources = (start, count) => Array.from({ length: count }, (_, i) => resource({ ...song, id: start + i }))

test('a 30-song page spans the upstream 20-song cap without skipping the next ten songs', async() => {
  const { api, calls } = setup(page(resources(30, 20), 77, true), page(resources(50, 10), 77, true))
  const result = await api.search('query', 2)
  assert.deepEqual(calls.map(call => [call.url, call.offset, call.limit]), [[primary, 30, 20], [primary, 50, 10]])
  assert.deepEqual(result.list.map(item => item.songmid), Array.from({ length: 30 }, (_, i) => 30 + i))
  assert.equal(result.total, 77)
  assert.equal(result.allPage, 3)
})

test('400 搜索结果空 falls back to cloud search and maps its flat songs and songCount', async() => {
  const flatSong = { ...song, privilege: { maxbr: 320000 }, h: null }
  const { api, calls } = setup(
    { code: 400, message: '搜索结果空，请稍后重试' },
    { code: 200, result: { songs: [flatSong], songCount: 76 } },
  )
  const result = await api.search('query', 2, 5)
  assert.deepEqual(calls.map(call => call.url), [primary, fallback])
  assert.deepEqual(calls[1], { url: fallback, s: 'query', type: 1, limit: 5, total: true, offset: 5 })
  assert.deepEqual(result.list.map(s => [s.songmid, s.name, s.singer, s.albumId, s.interval]), [
    [2124731026, '5:20AM', '刀酱、Guest', 123, '02:41'],
  ])
  assert.deepEqual(result.list[0].types, [{ type: '128k', size: '1.00 KB' }, { type: '320k', size: null }])
  assert.deepEqual([result.total, result.allPage, result.limit, api.page], [76, 3, 30, 2])
})

test('a failed second chunk falls back for the whole original page', async() => {
  const { api, calls } = setup(page(resources(30, 20), 77, true), { code: 503 }, {
    code: 200, result: { songs: [song], songCount: 76 },
  })
  const result = await api.search('query', 2)
  assert.deepEqual(calls.map(c => [c.url, c.offset, c.limit]), [[primary, 30, 20], [primary, 50, 10], [fallback, 30, 30]])
  assert.deepEqual(result.list.map(s => s.songmid), [song.id])
  assert.equal(result.total, 76)
})

test('an empty successful page is final for either endpoint', async() => {
  for (const responses of [[page(null, 0, false)], [new Error('network failure'), { code: 200, result: { songCount: 0 } }]]) {
    const { api, calls } = setup(...responses)
    assert.deepEqual(await api.search('no matches'), { list: [], total: 0, limit: 30, allPage: 0, source: 'wy' })
    assert.equal(calls.length, responses.length)
  }
})

test('failed primary and fallback responses exhaust the existing three attempts', async() => {
  const { api, calls } = setup(...Array(6).fill({ code: 503 }))
  await assert.rejects(api.search('query'), /try max num/)
  assert.deepEqual(calls.map(c => c.url), [primary, fallback, primary, fallback, primary, fallback])
  assert.equal(api.page, 0)
})
