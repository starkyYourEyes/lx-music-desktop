const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const load = require('../scripts/test-utils/load-ts-module')

const src = path.resolve(__dirname, '../src')
const modules = path.join(src, 'main/modules')
const { PlatformRequestError } = load(path.join(src, 'common/platform-api/errors.ts'))
const library = new Map()
const saved = 'MUSIC_U=saved%2B==; __csrf=test-value'
const now = new Date(2026, 0, 2, 3, 4, 5).getTime()
const response = (body = { code: 200 }, status = 200) => ({ status, body, setCookie: ['MUSIC_U=response-secret'] })

// Exercise the real endpoints, activity counter and error conversion. Only the transport is fake.
const fixture = (reply, cookie = saved, mode = 'onDemand', report) => {
  const calls = []
  const states = []
  const record = mode => async(path, data, cookie, options) => {
    const request = { mode, path, data, cookie, options }
    calls.push(request)
    return reply(request)
  }
  const client = load(path.join(modules, 'netease/client.ts'), {
    '../platformRuntime': {},
    '@main/storage/settings/neteaseInstallId': {},
    '@common/platform-api/netease/request': {
      createNeteaseClient: () => ({ weapi: record('weapi'), eapi: record('eapi'), api: record('api') }),
    },
  }, library)
  global.lx = { accountRepository: {}, musicUrlAuthorization: {}, appSetting: {} }
  const main = load(path.join(modules, 'netease.ts'), {
    './netease/client': client,
    './netease/account': { createNeteaseAccountService: () => ({ getCookie: () => cookie, getProfile: () => ({ userId: 42 }) }) },
    './netease/userPlaylists': load(path.join(modules, 'netease/userPlaylists.ts'), { './client': client }, library),
    '@common/performance/featurePolicy': { getFeatureMode: () => mode },
    '@main/services/optionalResources': { reportOptionalResourceState: report ?? ((feature, state) => states.push([feature, state])) },
  }, library)
  return { main, calls, states, client }
}

const safeError = message => error => {
  assert.ok(error instanceof Error)
  assert.equal(error.name, 'Error')
  assert.equal(error.message, message)
  assert.ok(!('cause' in error))
  assert.deepEqual(new Set(Reflect.ownKeys(error)), new Set(['stack', 'message']))
  for (const property of ['cookie', 'setCookie', 'body']) assert.equal(error[property], undefined)
  assert.doesNotMatch(JSON.stringify(error), /MUSIC_U|saved%2B|response-secret/)
  return true
}

const weapi = (path, data = {}) => ({ mode: 'weapi', path, data })
const eapi = (path, data) => ({ mode: 'eapi', path, data })
const detail = id => ({ ...eapi('/api/v6/playlist/detail', { id, n: 100000, s: 8 }), options: { timeoutMs: 60000 } })
const batch = '/api/batch'
const homepage = '/api/homepage/block/page'
const pc = '/api/pc/customize/block/page'
const song = { id: 7, name: 'fixture' }
const musicInfo = { source: 'wy', id: 'wy_7', meta: { songId: 7 } }
const config = '/weapi/homepage/daily/song/config/get'
const seed = '/api/pc/daily/rcmd/block'
const daily = '/weapi/homepage/category/daily/song/list'
const resource = '/weapi/v1/discovery/recommend/resource'
const personalized = '/weapi/personalized/playlist'
const tag = { categoryId: '11', tagId: '22' }
const seedData = { ...tag, songId: '7,8' }
const configBody = { data: { categorys: [{ categoryId: 11, tags: [{ tagId: 22 }] }] } }
const categoryDetail = async main => (await main.getRecommendPlaylistDetail('daily_song_category__11__22')).list.map(s => s.id)
const home = (...sections) => async main => main.getHomeRecommendation({ sections, forceRefresh: true })
const playlistNames = async main => (await main.getRecommendPlaylists()).map(list => list.name)
const chartNames = async main => (await home('charts')(main)).charts.map(chart => chart.name)
const radarNames = async main => (await home('radarPlaylists')(main)).radarPlaylists.map(list => list.name)
const styleIds = async main => (await home('styleSongs')(main)).styleSongs.map(s => s.id)

// The same public entry point can make several requests. Supply successful prerequisites
// and empty fallbacks, varying only the response for the site under test.
const checkSite = (name, {
  request, run, payload = {}, strict = true, fallback, success, empty, cookie = saved,
  other = {}, occurrence = 1, entry,
}) => test(name, async t => {
  t.mock.timers.enable({ apis: ['Date'], now })
  let answer
  let count
  const { main, calls, client } = fixture(({ path }) => {
    if (path == request.path && ++count == occurrence) {
      if (answer instanceof Error) throw answer
      return answer
    }
    return response({ code: 200, ...other[path] })
  }, cookie)
  // Optional sections swallow failures. Observe the real helpers before the catch so
  // those sites have the same error-text and cookie checks as public rejections.
  const assertions = t.mock.method(client, 'assertNeteaseResponse').mock
  const conversions = t.mock.method(client, 'toNeteaseError').mock
  const requests = t.mock.method(client, 'callNetease').mock
  const check = async(result, failed = false, message = fallback) => {
    assertions.resetCalls()
    conversions.resetCalls()
    requests.resetCalls()
    count = 0
    calls.length = 0
    answer = result
    if (failed && empty === undefined) await assert.rejects(run(main), safeError(message))
    else {
      assert.deepEqual(await run(main, calls), failed ? empty : success)
      if (failed) {
        if (result instanceof Error) {
          const results = await Promise.allSettled(requests.calls.map(call => call.result))
          safeError(message)(results.find(item => item.status == 'rejected')?.reason)
        } else {
          // Batch sub-responses are checked by the parser, then converted by the host.
          const error = assertions.calls.find(call => call.error)?.error ?? conversions.calls[0]?.result
          safeError(message)(error)
        }
      }
    }
    const matching = calls.filter(call => call.path == request.path)
    assert.deepEqual(matching[occurrence - 1], { cookie, options: undefined, ...request })
    if (request.path != batch && request.path != '/api/v6/playlist/detail') assert.equal(matching.length, 1)
    for (const call of calls) {
      assert.equal(call.cookie, cookie)
      if (call.path == '/api/v6/playlist/detail') assert.deepEqual(call.options, { timeoutMs: 60000 })
    }
  }
  const body = fields => entry ? { [entry]: { ...payload, ...fields } } : { ...payload, ...fields }
  await check(response(body({ code: 200 })))
  await check(response(body({})), strict)
  await check(response(body({ code: 403, message: 'platform error' })), true, 'platform error')
  await check(response(body({ code: 403, data: { msg: 'nested' } })), true, 'nested')
  await check(response(body({ code: 403 })), true)
  await check(response(body({ code: 403, message: '' })), true)
  await check(response(body({ code: 200 }), 502), true)
  await check(new PlatformRequestError('network', 'Network request failed'), true)
  await check(new PlatformRequestError('timeout', 'Request timed out'), true)
  if (entry) {
    await check(response({ code: 500, ...body({ code: 200 }) }), true)
    await check(response({ message: 'outer', ...body({ code: 403 }) }), true)
  }
})

checkSite('R1 daily recommendations', {
  request: weapi('/weapi/v3/discovery/recommend/songs', { total: true }),
  run: main => main.getRecommendSongs(),
  success: [],
  fallback: 'Failed to load recommendations',
})
checkSite('R2 default private FM', {
  request: weapi('/weapi/v1/radio/get'),
  strict: false,
  run: main => main.getPrivateFmSongs(),
  success: [],
  fallback: 'Failed to load private FM',
})
checkSite('R3 private FM scene mode', {
  request: eapi('/api/v1/radio/get', { mode: 'SCENE_RCMD', subMode: 'FOCUS', limit: 1 }),
  strict: false,
  run: main => main.getPrivateFmSongs({ mode: 'FOCUS', limit: 0 }),
  success: [],
  fallback: 'Failed to load private FM',
})
checkSite('R4 missing song details omit non-numeric ids', {
  request: weapi('/weapi/v3/song/detail', { c: '[{"id":7},{"id":8}]', ids: '[7,8]' }),
  other: { [detail('9').path]: { playlist: { id: 9, trackIds: [{ id: 7 }, { id: 'x' }, { id: 8 }] } } },
  payload: { songs: [song] },
  run: async main => (await main.getNeteasePlaylistPage('9', 1, 20)).list.map(s => s.id),
  success: ['wy_7'],
  fallback: 'Failed to load song details',
})
checkSite('R5 daily category config', {
  request: weapi(config, { limit: 20 }),
  run: main => main.getDailySongCategories(),
  success: [],
  fallback: 'Failed to load daily song categories',
})
checkSite('R6 daily seeds fall back to the saved tag on failure', {
  request: { mode: 'api', path: seed, data: { clientTime: '2026-01-02 03:04:05' } },
  strict: false,
  other: { [config]: configBody },
  payload: { data: seedData },
  run: async(main, calls) => {
    await categoryDetail(main)
    return calls.find(call => call.path == daily).data
  },
  success: { source: 'homepage', ...seedData },
  fallback: 'Failed to load daily song category seeds',
  empty: {},
})
checkSite('R7 seeded daily songs', {
  request: weapi(daily, { source: 'homepage', ...seedData }),
  other: { [config]: configBody, [seed]: { data: seedData } },
  payload: { data: { dailySongs: [song] } },
  run: categoryDetail,
  success: ['wy_7'],
  fallback: 'Failed to load daily song category songs',
})
checkSite('R8 save daily tag', {
  request: weapi('/weapi/homepage/daily/song/tag/save', { tags: '{"categoryId":11,"tagIds":[22]}' }),
  other: { [config]: configBody },
  run: categoryDetail,
  success: [],
  fallback: 'Failed to save daily song category tag',
})
checkSite('R9 daily songs after saving the tag', {
  request: weapi(daily),
  other: { [config]: configBody },
  payload: { data: { dailySongs: [song] } },
  run: categoryDetail,
  success: ['wy_7'],
  fallback: 'Failed to load daily song category songs',
})
checkSite('R10 playlist detail', {
  request: detail('9'),
  payload: { playlist: { id: 9 } },
  run: async main => (await main.getRecommendPlaylistDetail('9')).id,
  success: '9',
  fallback: 'Failed to load playlist detail',
})
checkSite('R11 all track ids', {
  request: weapi('/weapi/v3/playlist/detail', { id: '9', n: 0, s: 8 }),
  payload: { playlist: { trackIds: [{ id: 7 }] } },
  run: main => main.getNeteasePlaylistTrackIds('9'),
  success: ['7'],
  fallback: 'Failed to load playlist track ids',
})
checkSite('R12 special recommendation keeps its name if detail fails', {
  request: detail('3136952023'),
  strict: false,
  other: { [resource]: { recommend: [{ id: 3136952023, name: 'original' }] } },
  payload: { playlist: { id: 3136952023, name: 'updated' } },
  run: playlistNames,
  success: ['updated'],
  fallback: 'Failed to load playlist detail',
  empty: ['original'],
})

const styleCode = 'HOMEPAGE_BLOCK_STYLE_RCMD'
const radarCode = 'PC_CUSTOMIZE_PLAYLIST_SLIDE_PAPE'
const pageData = {
  refresh: true,
  cursor: JSON.stringify({ offset: 0, blockCodeOrderList: [styleCode] }),
  extInfo: '{"abInfo":{"hp-new-homepageV3.1":"t3"}}',
  newStyle: true,
}
const styleBlocks = { data: { blocks: [{ blockCode: styleCode, creatives: [{ song }] }] } }
const radarBlocks = { data: { blocks: [{ showType: radarCode, creatives: [{ id: 8, name: 'radar', picUrl: 'art' }] }] } }
checkSite('R13 single homepage block after both batches fail', {
  request: weapi('/weapi/homepage/block/page', { ...pageData, newStyle: 'true' }),
  payload: styleBlocks,
  run: styleIds,
  success: ['wy_7'],
  fallback: 'Failed to load homepage blocks',
  empty: [],
})
checkSite('R15 homepage batch fallback', {
  request: eapi(batch, { [homepage]: JSON.stringify(pageData) }),
  occurrence: 2,
  entry: homepage,
  strict: false,
  payload: styleBlocks,
  run: styleIds,
  success: ['wy_7'],
  fallback: 'Failed to load homepage batch blocks',
  empty: [],
})
checkSite('R16 combined homepage and PC batch', {
  request: eapi(batch, { [homepage]: JSON.stringify(pageData), [pc]: '{"newStyle":true,"refresh":true}' }),
  entry: homepage,
  strict: false,
  payload: styleBlocks,
  run: async main => (await home('styleSongs', 'radarPlaylists')(main)).styleSongs.map(s => s.id),
  success: ['wy_7'],
  fallback: 'Failed to load homepage batch blocks',
  empty: [],
})
checkSite('R17 PC batch fallback', {
  request: eapi(batch, { [pc]: JSON.stringify({ showType: radarCode, refresh: true, offset: 0, limit: 20 }) }),
  occurrence: 2,
  entry: pc,
  strict: false,
  payload: radarBlocks,
  run: radarNames,
  success: ['radar'],
  fallback: 'Failed to load pc customize batch blocks',
  empty: [],
})
checkSite('R18 fallback radar playlist details', {
  request: detail('2829883282'),
  strict: false,
  payload: { playlist: { id: 2829883282, name: 'radar' } },
  run: radarNames,
  success: ['radar'],
  fallback: 'Failed to load playlist detail',
  empty: [],
})
checkSite('R19 personalized new songs after empty recommendations', {
  request: weapi('/weapi/personalized/newsong', { limit: 12, areaId: 0, total: true }),
  payload: { result: [{ song }] },
  run: async main => (await home('similarSongs')(main)).similarSongs.map(s => s.id),
  success: ['wy_7'],
  fallback: 'Failed to load new songs',
  empty: [],
})
checkSite('R20 chart playlist details', {
  request: detail('19723756'),
  strict: false,
  payload: { playlist: { id: 19723756, name: 'chart' } },
  run: chartNames,
  success: ['chart'],
  fallback: 'Failed to load playlist detail',
  empty: [],
})
checkSite('R21 sales chart', {
  request: weapi('/weapi/feealbum/songsaleboard/daily/type', { albumType: 1 }),
  strict: false,
  payload: { products: [{ albumName: 'album' }] },
  run: chartNames,
  success: ['歌曲畅销指数榜'],
  fallback: 'Failed to load sales chart',
  empty: [],
})
checkSite('R22 toplist chart metadata', {
  request: weapi('/weapi/toplist/detail'),
  strict: false,
  payload: { list: [{ id: 19723756, name: 'metadata' }] },
  run: chartNames,
  success: ['metadata'],
  fallback: 'Failed to load charts',
  empty: [],
})
checkSite('R23 personalized playlists when logged out', {
  request: weapi(personalized, { limit: 10, total: true }),
  cookie: '',
  payload: { result: [{ id: 1, name: 'public' }] },
  run: playlistNames,
  success: ['public'],
  fallback: 'Failed to load playlists',
})
checkSite('R24 daily playlists when logged in', {
  request: weapi(resource, { timestamp: now }),
  strict: false,
  payload: { recommend: [{ id: 2, name: 'daily' }] },
  run: playlistNames,
  success: ['daily'],
  fallback: 'Failed to load playlists',
  empty: [],
})
checkSite('R25 personalized playlists when logged in', {
  request: weapi(personalized, { limit: 10, total: true }),
  payload: { result: [{ id: 1, name: 'public' }] },
  run: playlistNames,
  success: ['public'],
  fallback: 'Failed to load playlists',
})
checkSite('R27 like a song', {
  request: weapi('/weapi/radio/like', { alg: 'itembased', trackId: '7', like: true, time: '3' }),
  run: main => main.likeNeteaseSong(musicInfo),
  fallback: 'Failed to like song',
})
const removal = ids => eapi('/api/playlist/manipulate/tracks', { op: 'del', pid: '9', trackIds: JSON.stringify(ids), imme: 'true' })
checkSite('R28 remove playlist tracks', {
  request: removal(['7', '8']),
  run: main => main.removeNeteasePlaylistTracks('9', ['7', '8']),
  fallback: 'Failed to remove songs from playlist',
})
checkSite('R29 private FM trash keeps zero seconds', {
  request: weapi('/weapi/radio/trash/add', { songId: 7, alg: 'RT', time: 0 }),
  strict: false,
  run: main => main.trashPrivateFmMusic({ musicInfo, time: 0 }),
  fallback: 'Failed to reduce private FM recommendation',
})
checkSite('R31 user playlist page', {
  request: weapi('/weapi/user/playlist', { uid: '42', limit: 1000, offset: 0, includeVideo: true }),
  payload: { playlist: [] },
  run: main => main.getNeteaseUserPlaylists(),
  success: [],
  fallback: 'Failed to load user playlists',
})

test('R28 retries code 512 exactly once with the same ids appended in order', async() => {
  const { main, calls } = fixture(() => response({ code: 512, data: { msg: 'duplicate' } }))
  await assert.rejects(main.removeNeteasePlaylistTracks('9', ['7', '8']), safeError('duplicate'))
  assert.deepEqual(calls, [removal(['7', '8']), removal(['7', '8', '7', '8'])].map(request => ({ ...request, cookie: saved, options: undefined })))
})

test('R4 chunks the filtered ids sequentially at 1000', async() => {
  const trackIds = [{ id: 'x' }, ...Array.from({ length: 1001 }, (_, i) => ({ id: i + 1 }))]
  const events = []
  const { main, calls } = fixture(async({ mode }) => {
    if (mode == 'eapi') return response({ code: 200, playlist: { trackIds } })
    events.push('start')
    await Promise.resolve()
    events.push('end')
    return response()
  })
  await main.getRecommendPlaylistDetail('9')
  assert.deepEqual(events, ['start', 'end', 'start', 'end'])
  assert.deepEqual(calls.slice(1).map(call => JSON.parse(call.data.ids)), [trackIds.slice(1, 1001).map(t => t.id), [1001]])
})

test('R7 demotion retries via R8 and R9, which still rejects demoted songs', async() => {
  const { main, calls } = fixture(({ path }) => response({
    code: 200,
    ...{
      [config]: configBody, [seed]: { data: seedData }, [daily]: { data: { demote: true } },
    }[path],
  }))
  await assert.rejects(categoryDetail(main), safeError('Daily song category returned demoted songs'))
  assert.deepEqual(calls.slice(2).map(call => call.path), [daily, '/weapi/homepage/daily/song/tag/save', daily])
})

test('R16 one failed sub-response does not discard the other block', async() => {
  const { main, calls } = fixture(() => response({
    [homepage]: { code: 403, ...styleBlocks }, [pc]: { code: 200, ...radarBlocks },
  }))
  const result = await home('styleSongs', 'radarPlaylists')(main)
  assert.deepEqual(result.styleSongs, [])
  assert.deepEqual(result.radarPlaylists.map(item => item.name), ['radar'])
  assert.equal(calls.filter(call => call.data[pc]).length, 1)
})

const loaded = restartRequired => ['neteaseRecommend', { loaded: true, restartRequired, error: undefined }]
const active = ['neteaseRecommend', { active: true }]
const idle = ['neteaseRecommend', { active: false }]

// The homepage can make earlier batch requests or run sibling requests in parallel.
// Hold just the target open, letting all those other responses settle first.
for (const [site, run, target, occurrence = 1, cookie = saved] of [
  ['R1', main => main.getRecommendSongs(), '/weapi/v3/discovery/recommend/songs'],
  ['R13', styleIds, '/weapi/homepage/block/page'],
  ['R15', styleIds, batch, 2],
  ['R16', home('styleSongs', 'radarPlaylists'), batch],
  ['R17', radarNames, batch, 2],
  ['R19', home('similarSongs'), '/weapi/personalized/newsong'],
  ['R21', chartNames, '/weapi/feealbum/songsaleboard/daily/type'],
  ['R22', chartNames, '/weapi/toplist/detail'],
  ['R23', playlistNames, personalized, 1, ''],
  ['R24', playlistNames, resource],
  ['R25', playlistNames, personalized],
]) {
  test(`${site} reports recommendation activity through success and failure`, async() => {
    let pending
    let seen
    const { main, states } = fixture(({ path }) => {
      if (path == target && ++seen == occurrence) return pending.promise
      return response()
    }, cookie, 'off')
    for (const fail of [false, true]) {
      pending = Promise.withResolvers()
      seen = 0
      const result = run(main)
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(seen, occurrence)
      assert.deepEqual(states[0], loaded(true))
      assert.deepEqual(states.at(-1), active)
      const next = states.length
      // A second recommendation can finish while the target is still pending.
      if (cookie) await main.getRecommendSongs()
      else await main.getRecommendPlaylists()
      assert.equal(states.length, next)
      if (fail) pending.reject(new Error('recommendation unavailable'))
      else pending.resolve(response())
      if (fail && ['R1', 'R23', 'R25'].includes(site)) await assert.rejects(result, safeError('recommendation unavailable'))
      else await result
      assert.deepEqual(states[next], idle)
      assert.deepEqual(states.at(-1), idle)
      for (let i = 1; i < states.length; i += 2) assert.deepEqual(states.slice(i, i + 2), [active, idle])
    }
  })
}

test('playlists, daily categories, likes and private FM never report recommendation state', async() => {
  const { main, calls, states } = fixture(({ path, data }) => {
    if (path == config) return response({ code: 200, ...configBody })
    if (path == seed) return response({ code: 200, data: seedData })
    // Demote the seeded songs to exercise the save-tag and saved-song requests too.
    if (path == daily) return response({ code: 200, data: data.songId ? { demote: true } : { dailySongs: [song] } })
    return response({ code: 200, playlist: path == '/weapi/user/playlist' ? [] : { id: 9, trackIds: [] } })
  }, saved, 'off')
  const untracked = async() => {
    await main.getRecommendPlaylistDetail('9')
    await main.getNeteaseUserPlaylists()
    await main.likeNeteaseSong(musicInfo)
    await main.getNeteasePlaylistTrackIds('9')
    const start = calls.length
    await main.getDailySongCategories()
    assert.deepEqual(await categoryDetail(main), ['wy_7'])
    await main.getPrivateFmSongs({ mode: 'EXERCISE' })
    await main.removeNeteasePlaylistTracks('9', ['7'])
    await main.trashPrivateFmMusic({ musicInfo })
    assert.deepEqual(calls.slice(start).map(call => call.path), [
      config, config, seed, daily, '/weapi/homepage/daily/song/tag/save', daily,
      '/api/v1/radio/get', '/api/playlist/manipulate/tracks', '/weapi/radio/trash/add',
    ])
  }
  await untracked()
  assert.deepEqual(states, [])
  await main.getRecommendSongs()
  await untracked()
  assert.deepEqual(states, [loaded(true), active, idle])
})

test('preparing twice reports loaded once and sends no requests', () => {
  const { main, calls, states } = fixture(() => response())
  main.prepareNeteaseRecommendation()
  main.prepareNeteaseRecommendation()
  assert.deepEqual(states, [loaded(false)])
  assert.deepEqual(calls, [])
})

test('reporting failures cannot prevent a request or replace its outcome', async() => {
  const { main, calls } = fixture(() => response(), saved, 'onDemand', () => { throw new Error('report failed') })
  assert.deepEqual(await main.getRecommendSongs(), [])
  assert.equal(calls.length, 1)
  const failing = fixture(() => response({ code: 403, message: 'denied' }), saved, 'off', () => { throw new Error('report failed') })
  await assert.rejects(failing.main.getRecommendSongs(), safeError('denied'))
  assert.equal(failing.calls.length, 1)
})
