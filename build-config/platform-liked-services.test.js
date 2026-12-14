const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const likedModules = require('../scripts/test-utils/platform-liked')

const root = path.resolve(__dirname, '..')
const likedDir = path.join(root, 'src/main/modules/platformLiked')
const qqDir = path.join(root, 'src/common/platform-api/qq')
const commonMock = { formatPlayTime: value => `time:${value}`, sizeFormate: value => `size:${value}` }
const runtime = loadTsModule(path.join(qqDir, '../runtime.ts'))
loadTsModule(path.join(root, 'src/main/modules/platformRuntime.ts'), { '@common/platform-api/runtime': runtime })
const qqDeps = {
  '../runtime': runtime,
  './auth': loadTsModule(path.join(qqDir, 'auth.ts')),
  './headers': loadTsModule(path.join(qqDir, 'headers.ts')),
}
const qqRequest = loadTsModule(path.join(qqDir, 'request.ts'), { '../runtime': runtime })
const qqSong = loadTsModule(path.join(qqDir, 'song.ts'), { ...qqDeps, '../utils': commonMock, './request': qqRequest })
const qqFeedback = loadTsModule(path.join(qqDir, 'feedback.ts'), { ...qqDeps, './request': qqRequest, './song': qqSong })
const { createQQMusicLikedSongService } = loadTsModule(path.join(qqDir, 'likedSongs.ts'), { ...qqDeps, './feedback': qqFeedback, './song': qqSong })
const qqList = loadTsModule(path.join(qqDir, 'userPlaylists.ts'), { ...qqDeps, './song': qqSong })
const neteaseClient = loadTsModule(path.join(root, 'src/main/modules/netease/client.ts'), {
  '../platformRuntime': {},
  '@main/storage/settings/neteaseInstallId': {},
})
const userPlaylists = loadTsModule(path.join(root, 'src/main/modules/netease/userPlaylists.ts'), { './client': neteaseClient })
const { createNeteaseUserPlaylistService } = userPlaylists

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const jsonResponse = payload => ({ ok: true, status: 200, json: async() => payload })

const wySong = (id, name = `song-${id}`) => ({ id: `wy_${id}`, name, singer: 's', source: 'wy', interval: null, meta: { songId: String(id), albumName: '' } })
const wySummary = (id, extra = {}) => ({ provider: 'netease', accountKey: '1', kind: 'created', id, sourceListId: id, name: `list-${id}`, coverUrl: '', ...extra })

// ---------- NetEase main-process requests (src/main/modules/netease.ts) ----------

const loadNetease = ({ client, cookie = 'MUSIC_U=fixture' }) => {
  global.lx = { accountRepository: {}, musicUrlAuthorization: {} }
  return loadTsModule(path.join(root, 'src/main/modules/netease.ts'), {
    './netease/client': { ...neteaseClient, neteaseClient: client },
    '@common/performance/featurePolicy': {},
    '@main/services/optionalResources': {},
    './netease/account': { createNeteaseAccountService: () => ({ getCookie: () => cookie, getProfile: () => ({ userId: 1 }) }) },
    './netease/userPlaylists': userPlaylists,
  })
}

const removeFixture = (codes, cookie) => {
  const requests = []
  const netease = loadNetease({
    cookie,
    client: {
      eapi: async(uri, data, cookie) => {
        const code = codes[requests.length]
        requests.push({ uri, data, cookie })
        return { status: 200, body: { code, message: `code ${code}` }, setCookie: ['sensitive-cookie'] }
      },
    },
  })
  return { netease, requests }
}

test('removeNeteasePlaylistTracks sends del once and resolves on 200', async() => {
  const { netease, requests } = removeFixture([200])
  await netease.removeNeteasePlaylistTracks('20', ['3', '1'])
  assert.equal(requests[0].cookie, 'MUSIC_U=fixture')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].uri, '/api/playlist/manipulate/tracks')
  assert.deepEqual(requests[0].data, { op: 'del', pid: '20', trackIds: JSON.stringify(['3', '1']), imme: 'true' })
})

test('removeNeteasePlaylistTracks resolves when the library 512 retry with duplicated ids succeeds', async() => {
  const { netease, requests } = removeFixture([512, 200])
  await netease.removeNeteasePlaylistTracks('20', ['3', '1'])
  assert.equal(requests.filter(request => request.data.trackIds == '["3","1"]').length, 1)
  assert.equal(requests.length, 2)
  assert.equal(requests[0].data.trackIds, JSON.stringify(['3', '1']))
  assert.equal(requests[1].data.trackIds, JSON.stringify(['3', '1', '3', '1']))
})

test('removeNeteasePlaylistTracks rejects when the 512 retry also fails', async() => {
  const { netease, requests } = removeFixture([512, 512])
  await assert.rejects(netease.removeNeteasePlaylistTracks('20', ['3']), error => {
    assert.ok(error instanceof Error)
    assert.doesNotMatch(String(error), /sensitive-cookie|\[object Object\]/)
    return true
  })
  assert.equal(requests.length, 2)
})

test('removeNeteasePlaylistTracks rejects response codes 500 and 400', async() => {
  for (const code of [500, 400]) {
    const { netease, requests } = removeFixture([code])
    await assert.rejects(netease.removeNeteasePlaylistTracks('20', ['3']), Error, String(code))
    assert.equal(requests.length, 1, String(code))
  }
})

test('removeNeteasePlaylistTracks rejects without a request when not logged in', async() => {
  const { netease, requests } = removeFixture([200], '')
  await assert.rejects(netease.removeNeteasePlaylistTracks('20', ['3']))
  assert.equal(requests.length, 0)
})

test('likeNeteaseSong calls like with like: true and checks the response code', async() => {
  const queries = []
  const responses = [{ status: 200, body: { code: 200 } }, { status: 200, body: { code: 400, message: 'bad' } }]
  const netease = loadNetease({ client: { weapi: async(path, data, cookie) => { queries.push({ path, data, cookie }); return responses.shift() } } })
  await netease.likeNeteaseSong(wySong(42))
  assert.deepEqual(queries, [{
    path: '/weapi/radio/like', data: { alg: 'itembased', trackId: '42', like: true, time: '3' }, cookie: 'MUSIC_U=fixture',
  }])
  await assert.rejects(netease.likeNeteaseSong(wySong(43)), { message: 'bad' })
})

test('likeNeteaseSong turns a failed response into an Error without the cookie', async() => {
  const answer = { status: 301, body: { code: 301, msg: '需要登录' }, setCookie: ['sensitive-cookie'] }
  const netease = loadNetease({ client: { weapi: async() => answer } })
  await assert.rejects(netease.likeNeteaseSong(wySong(42)), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, '需要登录')
    assert.doesNotMatch(String(error), /sensitive-cookie/)
    return true
  })
})

test('likeNeteaseSong rejects without a request when not logged in or the id is not numeric', async() => {
  let calls = 0
  const client = { weapi: async() => { calls++; return { status: 200, body: { code: 200 } } } }
  await assert.rejects(loadNetease({ client, cookie: '' }).likeNeteaseSong(wySong(42)))
  await assert.rejects(loadNetease({ client }).likeNeteaseSong({ ...wySong(1), id: 'wy_x', meta: { songId: 'x', albumName: '' } }))
  assert.equal(calls, 0)
})

test('getNeteasePlaylistPage slices the track ids and fetches details only for the missing ones on that page', async() => {
  const trackIds = Array.from({ length: 5 }, (_, i) => ({ id: 100 + i }))
  const calls = { detail: [], songs: [] }
  const netease = loadNetease({
    client: {
      eapi: async(path, data) => {
        calls.detail.push(data.id)
        return { status: 200, body: { code: 200, playlist: { id: 20, trackIds, tracks: [{ id: 102, name: 'from tracks' }] }, privileges: [] } }
      },
      weapi: async(path, data) => {
        const ids = JSON.parse(data.ids)
        calls.songs.push(ids)
        return { status: 200, body: { code: 200, songs: ids.map(id => ({ id, name: `detail ${id}` })), privileges: [] } }
      },
    },
  })
  const page2 = await netease.getNeteasePlaylistPage('20', 2, 2)
  assert.equal(page2.total, 5)
  assert.deepEqual(page2.list.map(song => [song.meta.songId, song.name]), [[102, 'from tracks'], [103, 'detail 103']])
  assert.deepEqual(calls.songs, [[103]])
  const page3 = await netease.getNeteasePlaylistPage('20', 3, 2)
  assert.deepEqual(page3.list.map(song => song.meta.songId), [104])
  const past = await netease.getNeteasePlaylistPage('20', 4, 2)
  assert.deepEqual(past, { list: [], total: 5 })
  assert.deepEqual(calls.detail, ['20', '20', '20'])
})

const failedResponse = async() => ({ status: 502, body: { code: 502, msg: 'x' }, setCookie: ['sensitive-cookie'] })

test('getNeteaseUserPlaylists turns a failed response into an Error without the cookie', async() => {
  const netease = loadNetease({ client: { weapi: failedResponse } })
  await assert.rejects(netease.getNeteaseUserPlaylists(['created']), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, 'x')
    assert.doesNotMatch(String(error), /sensitive-cookie/)
    return true
  })
})

test('getNeteasePlaylistPage turns a failed song detail response into an Error without the cookie', async() => {
  const netease = loadNetease({
    client: {
      eapi: async() => ({ status: 200, body: { code: 200, playlist: { id: 20, trackIds: [{ id: 1 }], tracks: [] }, privileges: [] } }),
      weapi: failedResponse,
    },
  })
  await assert.rejects(netease.getNeteasePlaylistPage('20', 1, 200), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, 'x')
    return true
  })
})

test('getNeteasePlaylistTrackIds reads every track id from one playlist detail request with n: 0, without song details', async() => {
  const queries = []
  const trackIds = Array.from({ length: 1759 }, (_, i) => ({ id: 5000 + i, v: 1 }))
  const unexpected = name => async() => { throw new Error(`unexpected ${name}`) }
  const netease = loadNetease({
    client: {
      // n: 0 只回 trackIds，不回 tracks（2026-12-10 实测 1760 个 ID，284 KB）
      weapi: async(uri, data, cookie) => {
        queries.push({ uri, data, cookie })
        return { status: 200, body: { code: 200, playlist: { id: 20, trackIds, tracks: [] }, privileges: [] } }
      },
      eapi: unexpected('eapi'),
    },
  })
  const ids = await netease.getNeteasePlaylistTrackIds('20')
  assert.equal(ids.length, 1759)
  assert.deepEqual(ids.slice(0, 2), ['5000', '5001'])
  assert.deepEqual(queries, [{ cookie: 'MUSIC_U=fixture', uri: '/weapi/v3/playlist/detail', data: { id: '20', n: 0, s: 8 } }])

  const failing = loadNetease({ client: { weapi: failedResponse } })
  await assert.rejects(failing.getNeteasePlaylistTrackIds('20'), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, 'x')
    assert.doesNotMatch(String(error), /sensitive-cookie/)
    return true
  })
  const rejected = loadNetease({ client: { weapi: async() => ({ status: 200, body: { code: 404, message: '歌单不存在' } }) } })
  await assert.rejects(rejected.getNeteasePlaylistTrackIds('20'), { message: '歌单不存在' })
  let calls = 0
  await assert.rejects(loadNetease({ client: { weapi: async() => { calls++ } }, cookie: '' }).getNeteasePlaylistTrackIds('20'))
  assert.equal(calls, 0)
})

test('netease user playlists mark only the own specialType 5 playlist as liked', async() => {
  const service = createNeteaseUserPlaylistService({
    client: {
      weapi: async() => ({
        status: 200,
        body: {
          code: 200,
          more: false,
          playlist: [
            { id: 20, name: '我喜欢的音乐', specialType: 5, creator: { userId: 1 } },
            { id: 21, name: 'mine', specialType: 0, creator: { userId: 1 } },
            { id: 22, name: 'someone liked', specialType: 5, creator: { userId: 2 } },
          ],
        },
      }),
    },
    getCookie: () => 'MUSIC_U=fixture',
    getProfile: () => ({ userId: 1, nickname: 'n', avatarUrl: '' }),
  })
  const playlists = await service.getUserPlaylists()
  assert.deepEqual(playlists.map(item => [item.id, item.liked]), [['20', true], ['21', undefined], ['22', undefined]])
  assert.equal(Object.hasOwn(playlists[1], 'liked'), false)
  assert.equal(Object.hasOwn(playlists[2], 'liked'), false)
})

const qqCookie = 'uin=123; qqmusic_key=fixture'
const txSong = (mid, meta = {}) => ({ id: `tx_${mid}`, name: `song-${mid}`, singer: 's', source: 'tx', interval: null, meta: { songId: mid, albumName: '', ...meta } })
const txSummary = (id, extra = {}) => ({ provider: 'qq_music', accountKey: '123', kind: 'created', id, sourceListId: id, name: `list-${id}`, coverUrl: '', ...extra })

// ---------- QQ main-process requests ----------

test('qq getLikedSongs pages through 650 songs until complete', async() => {
  const rows = Array.from({ length: 650 }, (_, i) => ({ id: 1000 + i, mid: `m${i}`, type: i % 2, name: `n${i}`, singer: [{ name: 's' }], album: { mid: '', name: '' }, file: {} }))
  const requests = []
  const service = createQQMusicLikedSongService({
    getCookie: () => qqCookie,
    fetchImpl: async(url, options) => {
      const body = JSON.parse(options.body)
      requests.push({ url: String(url), body })
      const { song_begin: begin, song_num: num } = body.req_1.param
      const songlist = rows.slice(begin, begin + num)
      return jsonResponse({ code: 0, req_1: { code: 0, data: { total_song_num: rows.length, hasmore: begin + num < rows.length ? 1 : 0, songlist } } })
    },
  })
  const songs = await service.getLikedSongs()
  assert.equal(requests.length, 3)
  assert.ok(requests.every(({ url }) => url.startsWith('https://u.y.qq.com/cgi-bin/musicu.fcg')))
  assert.deepEqual(requests.map(({ body }) => body.req_1.param.song_begin), [0, 300, 600])
  const { module, method, param } = requests[0].body.req_1
  assert.equal(module, 'music.srfDissInfo.DissInfo')
  assert.equal(method, 'CgiGetDiss')
  assert.deepEqual(param, { disstid: 0, dirid: 201, tag: 1, song_begin: 0, song_num: 300, userinfo: 1, orderlist: 1, enc_host_uin: '' })
  assert.equal(requests[0].body.comm.qq, '123')
  assert.equal(songs.length, 650)
  assert.equal(songs[0].meta.songId, 'm0')
  assert.equal(songs[0].meta.id, 1000)
  assert.equal(songs[1].meta.songType, 1)
  assert.equal(songs[649].meta.id, 1649)
})

const QQ_INCOMPLETE = 'QQ 音乐"我喜欢"未能完整加载，请稍后重试'
const qqRows = count => Array.from({ length: count }, (_, i) => ({ id: 1000 + i, mid: `m${i}`, type: 0, name: `n${i}`, singer: [{ name: 's' }], album: { mid: '', name: '' }, file: {} }))
// page(begin, attempt) 返回 data；attempt 是这一页第几次被请求
const pagedQQService = page => {
  const begins = []
  const attempts = new Map()
  const service = createQQMusicLikedSongService({
    getCookie: () => qqCookie,
    fetchImpl: async(url, options) => {
      const { song_begin: begin } = JSON.parse(options.body).req_1.param
      begins.push(begin)
      const attempt = (attempts.get(begin) ?? 0) + 1
      attempts.set(begin, attempt)
      return jsonResponse({ code: 0, req_1: { code: 0, data: page(begin, attempt) } })
    },
  })
  return { service, begins }
}

test('qq getLikedSongs retries an empty page once while hasmore is 1 and continues on success', async() => {
  const rows = qqRows(650)
  const { service, begins } = pagedQQService((begin, attempt) => ({
    total_song_num: rows.length,
    hasmore: begin + 300 < rows.length ? 1 : 0,
    songlist: begin == 300 && attempt == 1 ? [] : rows.slice(begin, begin + 300),
  }))
  const songs = await service.getLikedSongs()
  assert.deepEqual(begins, [0, 300, 300, 600])
  assert.equal(songs.length, 650)
  assert.equal(songs[649].meta.id, 1649)
})

test('qq getLikedSongs throws instead of returning a truncated list when a page with hasmore 1 is empty twice', async() => {
  const { service, begins } = pagedQQService(begin => ({
    hasmore: 1,
    songlist: begin == 0 ? qqRows(1) : [],
  }))
  await assert.rejects(service.getLikedSongs(), error => error instanceof Error && error.message == QQ_INCOMPLETE)
  assert.deepEqual(begins, [0, 300, 300])
})

test('qq getLikedSongs throws when an empty page leaves fewer songs than total_song_num even with hasmore 0', async() => {
  const rows = qqRows(1760)
  const { service, begins } = pagedQQService(begin => ({
    total_song_num: rows.length,
    hasmore: begin < 1500 ? 1 : 0,
    songlist: begin < 1500 ? rows.slice(begin, begin + 300) : [],
  }))
  await assert.rejects(service.getLikedSongs(), { message: QQ_INCOMPLETE })
  assert.deepEqual(begins, [0, 300, 600, 900, 1200, 1500, 1500])
})

test('qq getLikedSongs returns an empty liked list cleanly with one request', async() => {
  const { service, begins } = pagedQQService(() => ({ total_song_num: 0, hasmore: 0, songlist: [] }))
  assert.deepEqual(await service.getLikedSongs(), [])
  assert.deepEqual(begins, [0])
})

test('qq getLikedSongs finishes cleanly when the last page has hasmore 0', async() => {
  const rows = qqRows(600)
  const { service, begins } = pagedQQService(begin => ({ total_song_num: rows.length, hasmore: begin + 300 < rows.length ? 1 : 0, songlist: rows.slice(begin, begin + 300) }))
  assert.equal((await service.getLikedSongs()).length, 600)
  assert.deepEqual(begins, [0, 300])
})

test('qq getLikedSongs never loops forever while every page has songs and hasmore 1', async() => {
  let endless = 0
  const endlessService = createQQMusicLikedSongService({
    getCookie: () => qqCookie,
    fetchImpl: async() => {
      endless++
      return jsonResponse({ code: 0, req_1: { code: 0, data: { hasmore: 1, songlist: [{ id: endless, mid: `m${endless}`, type: 0, name: 'x' }] } } })
    },
  })
  await assert.rejects(endlessService.getLikedSongs())
  assert.ok(endless < 10_000)
})

test('qq resolveSongIds sends only mids and types and maps tracks by mid', async() => {
  const requests = []
  const service = createQQMusicLikedSongService({
    getCookie: () => qqCookie,
    fetchImpl: async(url, options) => {
      requests.push(JSON.parse(options.body))
      return jsonResponse({ code: 0, req_1: { code: 0, data: { tracks: [{ mid: 'a', id: 7, type: 1 }, { mid: 'b', id: 0, type: 0 }] } } })
    },
  })
  const map = await service.resolveSongIds(['a', 'b'])
  assert.equal(requests.length, 1)
  const { module, method, param } = requests[0].req_1
  assert.equal(module, 'music.trackInfo.UniformRuleCtrl')
  assert.equal(method, 'CgiGetTrackInfo')
  assert.deepEqual(Object.keys(param).sort(), ['mids', 'types'])
  assert.deepEqual(param, { mids: ['a', 'b'], types: [0, 0] })
  assert.deepEqual([...map], [['a', { songId: 7, songType: 1 }]])
  assert.equal((await service.resolveSongIds([])).size, 0)
  assert.equal(requests.length, 1)
})

test('qq code 1000 throws QQMusicAuthError', async() => {
  const authFetch = async() => jsonResponse({ code: 0, req_1: { code: 1000 } })
  const liked = createQQMusicLikedSongService({ getCookie: () => qqCookie, fetchImpl: authFetch })
  await assert.rejects(liked.getLikedSongs(), { name: 'QQMusicAuthError' })
  await assert.rejects(liked.resolveSongIds(['a']), { name: 'QQMusicAuthError' })
  const feedback = qqFeedback.createQQMusicFeedbackService({ getCookie: () => qqCookie, fetchImpl: async() => jsonResponse({ code: 1000 }) })
  await assert.rejects(feedback.addLiked([{ songId: 1, songType: 0 }]), { name: 'QQMusicAuthError' })
  await assert.rejects(feedback.removeLiked([{ songId: 1, songType: 0 }]), { name: 'QQMusicAuthError' })
})

test('qq addLiked and removeLiked send one batch musicu request to dirId 201 with tid 0', async() => {
  const requests = []
  const feedback = qqFeedback.createQQMusicFeedbackService({
    getCookie: () => qqCookie,
    fetchImpl: async(url, options) => {
      requests.push({ url: String(url), body: JSON.parse(options.body) })
      return jsonResponse({ code: 0, req_1: { code: 0, data: { retCode: 0 } } })
    },
  })
  const items = [{ songId: 1, songType: 0 }, { songId: 2, songType: 5 }]
  await feedback.addLiked(items)
  await feedback.removeLiked(items)
  await feedback.likeMusic({ source: 'tx', meta: { id: 3, songType: 1 } })
  assert.equal(requests.length, 3)
  assert.ok(requests.every(({ url }) => url.startsWith('https://u.y.qq.com/cgi-bin/musicu.fcg')))
  assert.deepEqual(requests.map(({ body }) => [body.req_1.module, body.req_1.method]), [
    ['music.musicasset.PlaylistDetailWrite', 'AddSonglist'],
    ['music.musicasset.PlaylistDetailWrite', 'DelSonglist'],
    ['music.musicasset.PlaylistDetailWrite', 'AddSonglist'],
  ])
  assert.deepEqual(requests[0].body.req_1.param, { dirId: 201, tid: 0, bFmtUtf8: true, v_songInfo: items })
  assert.deepEqual(requests[1].body.req_1.param, { dirId: 201, tid: 0, bFmtUtf8: true, v_songInfo: items })
  assert.deepEqual(requests[2].body.req_1.param.v_songInfo, [{ songId: 3, songType: 1 }])
})

test('qq addLiked rejects a non-zero retCode', async() => {
  const feedback = qqFeedback.createQQMusicFeedbackService({
    getCookie: () => qqCookie,
    fetchImpl: async() => jsonResponse({ code: 0, req_1: { code: 0, data: { retCode: 5 } } }),
  })
  await assert.rejects(feedback.addLiked([{ songId: 1, songType: 0 }]), error => error.name != 'QQMusicAuthError')
})

test('QQ created playlist with dirid 201 is marked liked', async() => {
  const service = qqList.createQQMusicUserPlaylistService({
    getCookie: () => qqCookie,
    getProfile: () => ({ uin: '123', nickname: '' }),
    fetchImpl: async raw => {
      const created = new URL(raw).pathname.includes('created')
      return jsonResponse(created
        ? { code: 0, data: { total: 2, disslist: [{ tid: '500', dirid: 201, diss_name: '我喜欢' }, { tid: '501', dirid: 1, diss_name: 'Other' }] } }
        : { code: 0, data: { totaldiss: 1, cdlist: [{ dissid: '9876', dirid: 201, dissname: 'Collected' }] } })
    },
  })
  const list = await service.getUserPlaylists()
  assert.deepEqual(list.map(item => [item.id, item.liked === true]), [['500', true], ['501', false], ['9876', false]])
  assert.equal(Object.hasOwn(list[1], 'liked'), false)
})

// ---------- likedService wiring ----------

const loadIndex = ({ run, addLiked, neteasePlaylists, identity = { netease: 'user:1', qq_music: '10001' } } = {}) => {
  const calls = { qqRun: 0, qq: [], netease: [], sent: [] }
  const neteaseMock = {
    getNeteaseAccountIdentity: () => identity.netease,
    isNeteaseLoginExpired: before => (identity.expired ?? []).includes(before),
    getNeteaseUserPlaylists: async kinds => {
      calls.netease.push(['playlists', kinds])
      if (neteasePlaylists) await neteasePlaylists()
      return [wySummary('20', { liked: true })]
    },
    getNeteasePlaylistPage: async(id, page, limit) => {
      calls.netease.push(['page', id, page, limit])
      // 混入的 QQ 歌曲即使有数字 ID，也不能生成网易云删除句柄。
      return { list: [wySong(1), txSong('a', { id: 11 })], total: 2 }
    },
    getNeteasePlaylistTrackIds: async id => {
      calls.netease.push(['trackIds', id])
      return ['1']
    },
    likeNeteaseSong: async song => { calls.netease.push(['like', song.meta.songId]) },
    removeNeteasePlaylistTracks: async(pid, ids) => { calls.netease.push(['remove', pid, ids]) },
  }
  const qqRequests = {
    getUserPlaylists: async kinds => {
      calls.qq.push(['playlists', kinds])
      return [txSummary('20', { liked: true })]
    },
    getLikedSongs: async() => {
      calls.qq.push(['songs'])
      return [txSong('a', { id: 11 })]
    },
    resolveSongIds: async mids => {
      calls.qq.push(['resolve', mids])
      return new Map()
    },
    addLiked: async items => {
      calls.qq.push(['add', items])
      if (addLiked) await addLiked(items)
    },
    removeLiked: async items => { calls.qq.push(['remove', items]) },
  }
  const qqMock = {
    getQQMusicAccountIdentity: () => identity.qq_music,
    isQQMusicAuthError: error => error?.name == 'QQMusicAuthError',
    getQQMusicLikedRequests: () => qqRequests,
    runQQMusicAuthenticatedRequest: async request => {
      calls.qqRun++
      return run ? run(request) : request()
    },
  }
  const index = loadTsModule(path.join(likedDir, 'index.ts'), {
    '../netease': neteaseMock,
    '../qqMusic': qqMock,
    ...likedModules,
    '@common/constants': { LIST_IDS: { LOVE: 'love' } },
    '@common/utils': { log: { warn() {} } },
    '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: { platform_liked_sync_failed: 'platform_liked_sync_failed', platform_liked_changed: 'platform_liked_changed' } },
    '@main/modules/winMain/main': { sendEvent: (name, params) => { calls.sent.push([name, params]) } },
  })
  return { index, calls }
}

test('likedService rejects KuGou as not supported', () => {
  const { index } = loadIndex()
  assert.throws(() => index.likedService('kugou'), /not supported/)
})

test('likedService wires NetEase to the main-process requests', async() => {
  const { index, calls } = loadIndex()
  const service = index.likedService('netease')
  assert.equal(index.likedService('netease'), service)
  const result = await service.add([wySong(1), wySong(2)])
  assert.deepEqual(result.skipped.map(song => song.meta.songId), ['1'])
  assert.deepEqual(result.done.map(song => song.meta.songId), ['2'])
  await service.remove([wySong(1)])
  assert.deepEqual(calls.netease, [
    ['playlists', ['created']], ['trackIds', '20'], ['like', '2'],
    ['playlists', ['created']], ['trackIds', '20'], ['remove', '20', ['1']],
  ])
  // 显示用的完整列表仍然分页取歌曲详情
  calls.netease.length = 0
  assert.deepEqual((await service.list()).map(entry => entry.handle), ['1'])
  assert.deepEqual(calls.netease, [['playlists', ['created']], ['page', '20', 1, 200]])
})

test('likedService runs every QQ operation inside the QQ authentication wrapper', async() => {
  const { index, calls } = loadIndex()
  const service = index.likedService('qq_music')
  assert.equal((await service.locate()).id, '20')
  assert.deepEqual((await service.list()).map(entry => entry.handle), ['11:0'])
  await service.add([txSong('b', { id: 12 })])
  await service.remove([txSong('a')])
  assert.equal(calls.qqRun, 4)
  assert.deepEqual(calls.qq, [
    ['playlists', ['created']],
    ['songs'],
    ['songs'], ['add', [{ songId: 12, songType: 0 }]],
    ['songs'], ['remove', [{ songId: 11, songType: 0 }]],
  ])
})

test('likedService lets a QQ auth error reach the wrapper so it can refresh and retry the whole operation', async() => {
  let addCalls = 0
  const seen = []
  const { index, calls } = loadIndex({
    addLiked: async() => {
      if (++addCalls == 1) throw new qqSong.QQMusicAuthError()
    },
    // Retries once on an auth error, like runAuthenticatedRequest does after refreshing the credential.
    run: async request => {
      try {
        return await request()
      } catch (error) {
        seen.push(error.name)
        if (error.name != 'QQMusicAuthError') throw error
        return request()
      }
    },
  })
  const songs = [txSong('b', { id: 12 })]
  const result = await index.likedService('qq_music').add(songs)
  assert.deepEqual(seen, ['QQMusicAuthError'])
  assert.equal(addCalls, 2)
  assert.deepEqual(result, { done: songs, skipped: [], failed: [] })
  assert.deepEqual(calls.qq.filter(([name]) => name == 'songs').length, 2)
})

test('createLikedSync 收到了 accountToken 和 onError', t => {
  const createAccountRun = t.mock.method(likedModules['./accountRun'], 'createAccountRun')
  const createLikedSync = t.mock.method(likedModules['@common/platform-api/liked/sync'], 'createLikedSync')
  const log = t.mock.method(console, 'log', () => {})
  loadIndex()

  const { accountToken, onError } = createLikedSync.mock.calls[0].arguments[0]
  assert.equal(typeof accountToken, 'function')
  assert.equal(accountToken, createAccountRun.mock.calls[0].arguments[0].identity)
  assert.equal(typeof onError, 'function')
  const error = new Error('notify failed')
  onError(error)
  assert.equal(log.mock.callCount(), 1)
  assert.equal(log.mock.calls[0].arguments[0], error)
})

test('likedSync skips logged-out platforms and sends failures to the main window', async() => {
  const identity = { netease: '', qq_music: '10001' }
  const { index, calls } = loadIndex({
    identity,
    run: async() => {
      identity.qq_music = ''
      throw Object.assign(new Error('QQ Music login expired'), { name: 'QQMusicAuthError' })
    },
  })
  await index.likedSync.added([wySong(1), txSong('a', { id: 11 })])
  assert.deepEqual(calls.netease, [])
  assert.equal(calls.sent.length, 1)
  const [name, reports] = calls.sent[0]
  assert.equal(name, 'platform_liked_sync_failed')
  assert.deepEqual(reports.map(item => [item.provider, item.action, item.failed.map(f => f.error)]), [['qq_music', 'add', ['QQ Music login expired']]])
})

test('likedSync stays silent when the account switches during the operation', async() => {
  const identity = { netease: 'user:1', qq_music: '10001' }
  const { index, calls } = loadIndex({ identity, addLiked: async() => { identity.qq_music = '20002'; throw new Error('boom') } })
  await index.likedSync.added([txSong('b', { id: 12 })])
  assert.ok(calls.qq.some(call => call[0] == 'add'))
  assert.deepEqual(calls.sent, [])
})

test('likedSync reports a NetEase failure when a status refresh cleared the account because the login expired', async() => {
  const identity = { netease: 'session:1', qq_music: '', expired: [] }
  const { index, calls } = loadIndex({
    identity,
    neteasePlaylists: async() => {
      // 并发的状态刷新发现登录失效，清掉了账号
      identity.netease = ''
      identity.expired.push('session:1')
      throw new Error('Not logged in')
    },
  })
  await index.likedSync.added([wySong(3)])
  const failed = calls.sent.filter(([name]) => name == 'platform_liked_sync_failed')
  assert.equal(failed.length, 1)
  assert.deepEqual(failed[0][1].map(item => [item.provider, item.failed.map(f => f.error)]), [['netease', ['Not logged in']]])
})

test('likedSync reports the NetEase message without leaking cookies when listing fails', async() => {
  const response = { status: 502, body: { code: 502, msg: 'x' }, setCookie: ['sensitive-cookie'] }
  const { index, calls } = loadIndex({ neteasePlaylists: async() => neteaseClient.assertNeteaseResponse(response, 'fallback') })
  await index.likedSync.added([wySong(3)])
  await index.likedSync.removed([wySong(1)], [])
  const failed = calls.sent.filter(([name]) => name == 'platform_liked_sync_failed')
  assert.deepEqual(failed.map(([, reports]) => reports.map(item => [item.provider, item.action, item.failed.map(f => f.error)])), [
    [['netease', 'add', ['x']]],
    [['netease', 'remove', ['x']]],
  ])
  assert.doesNotMatch(JSON.stringify(failed), /sensitive-cookie|object Object/)
})

test('likedSync drops a queued job silently when the account changed after it was queued', async() => {
  const identity = { netease: 'user:1', qq_music: '' }
  let release
  const gate = new Promise(resolve => { release = resolve })
  let first = true
  const { index, calls } = loadIndex({
    identity,
    neteasePlaylists: async() => {
      if (!first) return
      first = false
      await gate
    },
  })
  const add = index.likedSync.added([wySong(2)])
  await wait(0)
  const remove = index.likedSync.removed([wySong(1)], [])
  // 加入还在进行时换了账号：排队中的移除不能落到新账号上
  identity.netease = 'user:2'
  release()
  await Promise.all([add, remove])
  assert.equal(calls.netease.filter(call => call[0] == 'remove').length, 0)
  assert.deepEqual(calls.sent.filter(([name]) => name == 'platform_liked_sync_failed'), [])
  // 换账号之后才排队的操作照常进行
  await index.likedSync.removed([wySong(1)], [])
  assert.deepEqual(calls.netease.filter(call => call[0] == 'remove'), [['remove', '20', ['1']]])
})
