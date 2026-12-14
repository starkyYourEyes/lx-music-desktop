const assert = require('node:assert/strict')
const test = require('node:test')
const load = require('../scripts/test-utils/load-ts-module')

const { kugouGlobalCollectionId } = load('src/common/kugouMusic.ts')
const recommend = load('src/common/platform-api/kugou/recommend.ts', {
  '../utils': load('src/common/platform-api/utils.ts'),
})
const id = 'collection_3_767416176_385_0'
const url = `https://www.kugou.com/songlist/?global_collection_id=${id}`

test('KuGou accepts a bare collection id or the matching HTTP(S) query parameter', () => {
  assert.equal(kugouGlobalCollectionId(id), id)
  assert.equal(kugouGlobalCollectionId(url), id)
  assert.equal(kugouGlobalCollectionId(`http://www.kugou.com/songlist/?a=1&global_collection_id=${id}&b=2`), id)
})

test('KuGou leaves share codes, special playlists and malformed collection ids to the SDK', () => {
  for (const value of [
    '123456', 'gcid_abc', 'https://www.kugou.com/yy/special/single/1067062.html', '',
    'https://www.kugou.com/songlist/?global_collection_id=../x', 'https://',
    `ftp://example.com/?global_collection_id=${id}`, `?global_collection_id=${id}`, null, 123456, [id],
  ]) assert.equal(kugouGlobalCollectionId(value), null)
})

const service = (body, cookie = '') => {
  const { createKugouPlaylistDetailService } = load('src/main/modules/kugouMusic/playlistDetail.ts', {
    '@common/platform-api/kugou/recommend': recommend,
  })
  const requests = []
  const api = {
    playlistTracks: async params => {
      requests.push(params)
      return { body: typeof body == 'function' ? await body(params) : body }
    },
  }
  const getCookie = typeof cookie == 'function' ? cookie : () => cookie
  return { requests, ...createKugouPlaylistDetailService({ api, getCookie }) }
}

const songs = Array.from({ length: 24 }, (_, i) => ({ audio_id: i + 1, filename: `Singer - Song ${i}`, hash: `hash-${i}` }))
const listInfo = {
  name: '欧美治愈：惊艳耳膜的快乐音符',
  pic: 'http://c1.kgimg.com/custom/{size}/20201109/20201109135712794',
  intro: '轻松的节拍和快乐的旋律…',
  list_create_username: '綰青丝丝',
  count: 24,
  collect_total: 0,
  heat: 0,
  global_collection_id: id,
}
const expectedInfo = {
  name: listInfo.name,
  img: 'http://c1.kgimg.com/custom/240/20201109/20201109135712794',
  desc: listInfo.intro,
  author: listInfo.list_create_username,
  play_count: undefined,
}
const emptyInfo = { name: undefined, img: undefined, desc: undefined, author: undefined, play_count: undefined }
const playlistPage = (page, info = listInfo) => ({
  status: 1,
  data: { songs: [songs[page - 1]], count: 952, ...(page == 1 ? { list_info: info } : {}) },
})

test('KuGou loads public playlist tracks anonymously and normalizes songs and metadata', async() => {
  const { getPlaylistDetail, requests } = service({
    status: 1, error_code: 0, data: { begin_idx: 0, pagesize: 100, count: 24, total: 99, userid: 0, songs, list_info: listInfo },
  })
  assert.deepEqual(await getPlaylistDetail(url, 1), {
    list: songs.map(recommend.normalizeKugouSong),
    page: 1,
    limit: 100,
    total: 24,
    source: 'kg',
    info: expectedInfo,
  })
  assert.deepEqual(requests, [{ id, page: 1, cookie: '' }])
})

test('KuGou forwards the requested page and saved cookie and allows an empty page', async() => {
  const cookie = 'userid=42;token=fixture'
  const { getPlaylistDetail, requests } = service({ status: 1, data: { songs: [], count: 24, list_info: listInfo } }, cookie)
  const result = await getPlaylistDetail(url, 2)
  assert.deepEqual(requests, [{ id, page: 2, cookie }])
  assert.deepEqual(result.list, [])
  assert.equal(result.page, 2)
  assert.equal(result.total, 24)
})

test('KuGou reuses the first page header for the same collection without another request', async() => {
  const { getPlaylistDetail, requests } = service(({ page }) => playlistPage(page))
  const first = await getPlaylistDetail(url, 1)
  const second = await getPlaylistDetail(id, 2)
  assert.deepEqual(second.info, first.info)
  assert.deepEqual(requests.map(request => request.page), [1, 2])
})

test('KuGou loads just the header from page 1 when opening page 2 first and reuses it on page 3', async() => {
  const cookie = 'userid=42;token=fixture'
  const { getPlaylistDetail, requests } = service(({ page }) => playlistPage(page), cookie)
  const second = await getPlaylistDetail(url, 2)
  assert.deepEqual(second.info, expectedInfo)
  assert.deepEqual(second.list, [recommend.normalizeKugouSong(songs[1])])
  assert.equal(second.total, 952)
  assert.equal(second.page, 2)
  assert.deepEqual((await getPlaylistDetail(id, 3)).info, expectedInfo)
  assert.deepEqual(requests, [2, 1, 3].map(page => ({ id, page, cookie })))
})

test('KuGou keeps page 2 tracks if the header lookup rejects or has no usable metadata', async() => {
  for (const header of [null, { status: 1, data: {} }, playlistPage(1, { name: 42 }), { ...playlistPage(1), status: 0 }]) {
    const { getPlaylistDetail, requests } = service(({ page }) => {
      if (page != 1) return playlistPage(page)
      if (!header) throw new Error('header unavailable')
      return header
    })
    const second = await getPlaylistDetail(id, 2)
    assert.deepEqual(second.list, [recommend.normalizeKugouSong(songs[1])])
    assert.deepEqual(second.info, emptyInfo)
    assert.deepEqual(requests.map(request => request.page), [2, 1])
  }
})

test('KuGou keeps headers separate by collection and refreshes them on page 1', async() => {
  let name = 'First'
  const other = 'collection_other'
  const { getPlaylistDetail, requests } = service(({ id: key, page }) => playlistPage(page, { name: key == id ? name : 'Other' }))
  await getPlaylistDetail(id, 1)
  assert.equal((await getPlaylistDetail(other, 2)).info.name, 'Other')
  assert.equal((await getPlaylistDetail(id, 2)).info.name, 'First')
  name = 'Renamed'
  await getPlaylistDetail(url, 1)
  assert.equal((await getPlaylistDetail(id, 3)).info.name, 'Renamed')
  assert.equal((await getPlaylistDetail(other, 3)).info.name, 'Other')
  assert.equal(requests.length, 7)
})

test('KuGou isolates remembered headers across cookies and logout', async() => {
  let cookie = 'token=A'
  const { getPlaylistDetail, requests } = service(({ page, cookie }) => {
    if (!cookie) return { status: 1, data: { songs } }
    return playlistPage(page, { name: cookie == 'token=A' ? 'A' : 'B', intro: 'Private' })
  }, () => cookie)
  const first = await getPlaylistDetail(id, 1)
  assert.deepEqual((await getPlaylistDetail(id, 2)).info, first.info)
  cookie = ''
  assert.deepEqual((await getPlaylistDetail(id, 1)).info, emptyInfo)
  cookie = 'token=B'
  assert.equal((await getPlaylistDetail(id, 2)).info.name, 'B')
  cookie = 'token=A'
  assert.deepEqual((await getPlaylistDetail(id, 3)).info, first.info)
  assert.deepEqual(requests.map(request => request.page), [1, 2, 1, 2, 1, 3])
})

test('KuGou page 1 clears an old header if metadata is missing or unusable', async() => {
  for (const data of [{ songs }, { songs, list_info: { name: 42, pic: false } }]) {
    let header = playlistPage(1)
    const { getPlaylistDetail, requests } = service(({ page }) => page == 1 ? header : playlistPage(page))
    await getPlaylistDetail(id, 1)
    header = { status: 1, data }
    assert.deepEqual((await getPlaylistDetail(id, 1)).info, emptyInfo)
    header = playlistPage(1, { name: 'Updated' })
    assert.equal((await getPlaylistDetail(id, 2)).info.name, 'Updated')
    assert.deepEqual(requests.map(request => request.page), [1, 1, 2, 1])
  }
})

test('KuGou does not remember a header lookup with no usable fields', async() => {
  let info = { name: 42, intro: null }
  const { getPlaylistDetail, requests } = service(({ page }) => playlistPage(page, info))
  assert.deepEqual((await getPlaylistDetail(id, 2)).info, emptyInfo)
  info = listInfo
  assert.deepEqual((await getPlaylistDetail(id, 3)).info, expectedInfo)
  assert.deepEqual(requests.map(request => request.page), [2, 1, 3, 1])
})

test('KuGou caps remembered headers at 100 across all cookies', async() => {
  let cookie = 'token=A'
  const { getPlaylistDetail, requests } = service(({ id, page }) => playlistPage(page, { name: id }), () => cookie)
  for (let i = 0; i < 100; i++) await getPlaylistDetail(`collection_${i}`, 1)
  cookie = ''
  await getPlaylistDetail('collection_1', 1)
  cookie = 'token=A'
  assert.equal((await getPlaylistDetail('collection_1', 2)).info.name, 'collection_1')
  assert.equal((await getPlaylistDetail('collection_0', 2)).info.name, 'collection_0')
  assert.deepEqual(requests.slice(101).map(request => request.page), [2, 2, 1])
})

test('KuGou rejects a failed authenticated status without an anonymous retry', async() => {
  const cookie = 'token=stale'
  const { getPlaylistDetail, requests } = service({ status: 0 }, cookie)
  await assert.rejects(getPlaylistDetail(url, 1), { message: '酷狗歌单详情读取失败' })
  assert.deepEqual(requests, [{ id, page: 1, cookie }])
})

test('KuGou reports a rejected authenticated request without an anonymous retry', async() => {
  const cookie = 'token=stale'
  const { getPlaylistDetail, requests } = service(() => { throw new Error('expired login') }, cookie)
  await assert.rejects(getPlaylistDetail(id, 1), { message: '酷狗歌单详情读取失败' })
  assert.deepEqual(requests, [{ id, page: 1, cookie }])
})

test('KuGou rejects an empty first page without a usable header even after a readable page', async() => {
  for (const data of [{ songs: [], count: 0 }, { songs: [] }, { songs: [], count: 0, list_info: { name: 42 } }]) {
    let body = playlistPage(1)
    const { getPlaylistDetail } = service(() => body)
    await getPlaylistDetail(id, 1)
    body = { status: 1, data }
    await assert.rejects(getPlaylistDetail(id, 1), { message: '酷狗歌单详情读取失败' })
  }
})

test('KuGou rejects an empty first page with a nonzero playlist total', async() => {
  for (const count of [{ count: 5 }, { total: '5' }]) {
    const { getPlaylistDetail } = service({ status: 1, data: { songs: [], ...count, list_info: { name: 'x' } } })
    await assert.rejects(getPlaylistDetail(id, 1), { message: '酷狗歌单详情读取失败' })
  }
})

test('KuGou accepts an empty first page with a zero count and a readable header', async() => {
  const { getPlaylistDetail } = service({ status: 1, data: { songs: [], count: 0, list_info: { name: 'x' } } })
  const result = await getPlaylistDetail(id, 1)
  assert.deepEqual(result.list, [])
  assert.equal(result.total, 0)
  assert.deepEqual(result.info, { ...emptyInfo, name: 'x' })
})

test('KuGou accepts an empty later page without a header and retains the playlist total', async() => {
  const { getPlaylistDetail } = service({ status: 1, data: { songs: [], count: 952 } })
  const result = await getPlaylistDetail(id, 3)
  assert.deepEqual(result.list, [])
  assert.equal(result.total, 952)
  assert.deepEqual(result.info, emptyInfo)
})

test('KuGou rejects unsuccessful or malformed playlist responses', async() => {
  for (const body of [{ status: 0, data: { songs } }, { status: 1, data: { songs: {}, info: songs } }]) {
    const { getPlaylistDetail, requests } = service(body)
    await assert.rejects(getPlaylistDetail(id, 1), { message: '酷狗歌单详情读取失败' })
    assert.deepEqual(requests, [{ id, page: 1, cookie: '' }])
  }
})

test('KuGou rejects a non-collection id before contacting the API', async() => {
  const { getPlaylistDetail, requests } = service({ status: 1, data: { songs } })
  await assert.rejects(getPlaylistDetail('123456', 1))
  assert.deepEqual(requests, [])
})

test('KuGou keeps tracks with missing or non-string list metadata and accepts alternate row fields', async() => {
  const invalidInfo = { name: 1, pic: {}, intro: false, list_create_username: [] }
  for (const data of [{ songs }, { info: songs, list_info: invalidInfo }, { list: songs, total: '42' }]) {
    const { getPlaylistDetail, requests } = service({ status: '1', data })
    const result = await getPlaylistDetail(id, 1)
    assert.deepEqual(result.list, songs.map(recommend.normalizeKugouSong))
    assert.equal(result.total, data.total ? 42 : songs.length)
    assert.deepEqual(result.info, emptyInfo)
    assert.equal(requests.length, 1)
  }
})

const renderer = (primary, fallback, getKugouMusicAccountKey = () => null, listDetailInfo = {}) => load('src/renderer/store/songList/action.ts', {
  '@renderer/utils': { deduplicationList: list => list, toNewMusicInfo: song => ({ ...song, converted: true }) },
  '@renderer/utils/musicSdk': { kg: { songList: { getListDetail: fallback } } },
  '@renderer/utils/ipc': { getKugouMusicPlaylistDetail: primary },
  '@renderer/store/kugouMusic': { getKugouMusicAccountKey },
  '@renderer/store/qqMusic': {},
  '@renderer/store/dailyRecommend/action': {},
  '@renderer/store/dailyRecommend/state': {},
  '@renderer/store/qqDailyRecommend/action': {},
  '@renderer/store/qqDailyRecommend/state': {},
  '@common/utils/vueTools': { markRaw: value => value, markRawList: list => list },
  './state': { listDetailInfo },
})

test('KuGou collection details use IPC and load all pages using the first page total', async t => {
  const primary = t.mock.fn(async(id, page) => ({
    source: 'kg', info: {}, list: [{ id: `kg_${page}` }], limit: 100, page, total: page == 1 ? 201 : 0,
  }))
  const fallback = t.mock.fn()
  const { getListDetail, getListDetailAll } = renderer(primary, fallback)
  assert.deepEqual((await getListDetail(id, 'kg', 1)).list, [{ id: 'kg_1' }])
  assert.deepEqual(await getListDetailAll(url, 'kg'), [{ id: 'kg_1' }, { id: 'kg_2' }, { id: 'kg_3' }])
  assert.deepEqual(primary.mock.calls.map(call => call.arguments), [[id, 1], [url, 1], [url, 2], [url, 3]])
  assert.equal(fallback.mock.callCount(), 0)
})

test('KuGou falls back to the SDK with the original URL when page 1 rejects', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const primary = t.mock.fn(async() => { throw new Error('unavailable') })
  const fallback = t.mock.fn(async() => ({ list: [{ id: 'song' }] }))
  const detail = await renderer(primary, fallback).getListDetail(url, 'kg', 1)
  assert.equal(primary.mock.callCount(), 1)
  assert.equal(warn.mock.callCount(), 1)
  assert.deepEqual(fallback.mock.calls[0].arguments, [url, 1])
  assert.deepEqual(detail.list, [{ id: 'song', converted: true }])
})

test('KuGou preserves the IPC error when the page 1 SDK fallback is empty', async t => {
  t.mock.method(console, 'warn', () => {})
  const original = new Error('playlist unreadable')
  const fallback = t.mock.fn(async() => ({ list: [], total: 0 }))
  const { getListDetail } = renderer(async() => { throw original }, fallback)
  await assert.rejects(getListDetail(id, 'kg', 1), error => error === original)
  assert.equal(fallback.mock.callCount(), 1)
})

test('KuGou never substitutes the whole SDK playlist for a failed later page', async t => {
  const error = new Error('page 2 failed')
  const primary = async(id, page) => {
    if (page > 1) throw error
    return { source: 'kg', info: {}, list: [{ id: 'kg_1' }], page, total: 101, limit: 100 }
  }
  const fallback = t.mock.fn(async() => ({ list: [{ id: '1_hash' }, { id: '2_hash' }] }))
  const { getListDetail, getListDetailAll } = renderer(primary, fallback)
  await assert.rejects(getListDetail(id, 'kg', 2), err => err === error)
  await assert.rejects(getListDetailAll(url, 'kg'), err => err === error)
  assert.equal(fallback.mock.callCount(), 0)
})

test('KuGou collection cache follows account switches and logout while SDK ids retain their cache', async t => {
  let account = 'A:1'
  const primary = t.mock.fn(async() => ({ source: 'kg', info: { name: account ?? 'public' }, list: [] }))
  const fallback = t.mock.fn(async() => ({ list: [] }))
  const { getListDetail } = renderer(primary, fallback, () => account)
  for (account of ['A:1', 'B:2', null]) {
    for (let i = 0; i < 2; i++) {
      assert.equal((await getListDetail(url, 'kg', 1)).info.name, account ?? 'public')
      await getListDetail('123456', 'kg', 1)
    }
  }
  assert.equal(primary.mock.callCount(), 3)
  assert.equal(fallback.mock.callCount(), 1)
})

test('KuGou ignores in-flight playlist results after an account switch', async t => {
  const previous = global.window
  global.window = { i18n: { t: key => key } }
  t.after(() => { global.window = previous })
  let account = 'A:1'
  const state = { list: [], info: {} }
  const primary = t.mock.fn(async() => ({ source: 'kg', list: [{ id: 'kg_1' }], info: { name: 'Private' } }))
  const action = renderer(primary, undefined, () => account, state)
  const pending = action.getAndSetListDetail(id, 'kg', 1)
  account = null
  await pending
  assert.deepEqual(state.info, {})
  assert.deepEqual(state.list, [])
  account = 'A:1'
  await action.getListDetail(id, 'kg', 1)
  assert.equal(primary.mock.callCount(), 2)
})

test('KuGou preserves the IPC error if the SDK also fails', async t => {
  t.mock.method(console, 'warn', () => {})
  const original = new Error('playlist unavailable')
  const fallback = t.mock.fn(async() => { throw new Error('try max num') })
  const { getListDetail } = renderer(async() => { throw original }, fallback)
  await assert.rejects(getListDetail(id, 'kg', 1), error => error === original)
  assert.equal(fallback.mock.callCount(), 1)
})

test('KuGou non-collection ids go straight to the SDK', async t => {
  const primary = t.mock.fn()
  const fallback = t.mock.fn(async() => ({ list: [] }))
  await renderer(primary, fallback).getListDetail('123456', 'kg', 1)
  assert.equal(primary.mock.callCount(), 0)
  assert.deepEqual(fallback.mock.calls[0].arguments, ['123456', 1])
})
