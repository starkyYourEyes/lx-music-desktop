/* eslint-disable n/no-deprecated-api */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const typescript = require('typescript')
const previousLx = global.lx

// Each load starts a fresh desktop session. The client captures fetch at module load.
const loadDesktop = (t, fetchImpl) => {
  const entry = require.resolve('../src/main/modules/kugouMusic/index.ts')
  const previousLoader = require.extensions['.ts']
  const previousResolve = Module._resolveFilename
  const previousFetch = global.fetch
  const cleared = []
  const saved = []
  const accountRepository = {
    getCookie: () => 'userid=42;token=fixture;KUGOU_API_MID=stored-device;KUGOU_API_DEV=stored-dev',
    getStatus: () => ({ loggedIn: true, profile: { userId: '42' } }),
    save: async(provider, value) => { saved.push(value) },
    clear: async provider => { cleared.push(provider) },
  }
  global.lx = { accountRepository }
  t.after(() => { global.lx = previousLx })
  global.fetch = fetchImpl
  require.extensions['.ts'] = (mod, filename) => {
    const output = typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020, esModuleInterop: true },
      fileName: filename,
    }).outputText
    mod._compile(output, filename)
  }
  Module._resolveFilename = function(request, ...args) {
    if (request.startsWith('@common/')) request = path.resolve(__dirname, '../src/common', request.slice('@common/'.length))
    return previousResolve.call(this, request, ...args)
  }
  try {
    delete require.cache[entry]
    const desktop = require(entry)
    const { isKugouAuthError } = require('../src/common/kugouMusic.ts')
    return { desktop, cleared, saved, isKugouAuthError }
  } finally {
    global.fetch = previousFetch
    require.extensions['.ts'] = previousLoader
    Module._resolveFilename = previousResolve
  }
}

const response = data => Response.json({ status: 1, data })

test('playlist details use the saved desktop account cookie', async t => {
  const requests = []
  const { desktop } = loadDesktop(t, async url => {
    const { searchParams } = new URL(url)
    requests.push([searchParams.get('userid'), searchParams.get('token')])
    return response({ songs: [], count: 0, list_info: { name: 'x' } })
  })
  await desktop.getPlaylistDetail('collection_42', 1)
  assert.deepEqual(requests, [['42', 'fixture']])
})

test('loads qrcode and pngjs only when creating a login QR', async t => {
  const encoder = require.resolve('qrcode')
  const png = require.resolve('pngjs', { paths: [path.dirname(encoder)] })
  const { desktop } = loadDesktop(t, async() => response({ qrcode: 'fixture' }))
  await desktop.getAccountStatus()
  assert.ok(!require.cache[encoder])
  assert.ok(!require.cache[png])

  const qr = await desktop.createLoginQr('request')
  assert.ok(require.cache[encoder])
  assert.ok(require.cache[png])
  assert.ok(qr.image.startsWith('data:image/png;base64,'))
})

test('uses one private device identity for public, private, and account calls', async t => {
  const mids = new Set()
  const devs = new Set()
  let checks = 0
  const { desktop, saved } = loadDesktop(t, async(url, options) => {
    const { pathname, searchParams } = new URL(url)
    mids.add(options.headers.mid)
    mids.add(searchParams.get('mid'))
    switch (pathname) {
      case '/v2/special_recommend':
        assert.ok(!searchParams.has('token') && !searchParams.has('userid'))
        mids.add(JSON.parse(options.body).mid)
        return response({ special_list: [{ specialid: 7 }, { global_collection_id: 'a+b' }] })
      case '/ocean/v6/rank/list': return response({ info: [{ rankid: 8 }] })
      case '/everyday_song_recommend':
        assert.ok(searchParams.get('token') === 'fixture' && searchParams.get('userid') === '42')
        return response({ song_list: [{ songid: 9, album_info: { album_id: 10, album_name: 'Album' } }] })
      case '/v2/qrcode': return response({ qrcode: 'fixture' })
      case '/v2/get_userinfo_qrcode':
        devs.add(searchParams.get('dev'))
        if (++checks === 1) return response({ status: 2 })
        return Response.json({ data: { status: 4, token: 'fresh', userid: 43 } }, { headers: { 'Set-Cookie': 'dfid=test; Path=/' } })
      case '/v3/get_my_info':
        assert.ok(searchParams.get('token') === 'fresh' && searchParams.get('userid') === '43')
        assert.ok(searchParams.get('dfid') === 'test')
        return response({ nickname: 'Fixture' })
      default: throw new Error('Unexpected request')
    }
  })

  const { playlists, ranks } = await desktop.getPublicRecommendation()
  assert.deepEqual(playlists.map(item => item.id), ['id_7', 'https://www.kugou.com/songlist/?global_collection_id=a%2Bb'])
  assert.equal(ranks[0].source, 'kg')
  const [song] = await desktop.getDailyRecommendSongs()
  assert.equal(song.meta.albumId, '10')
  assert.equal(song.meta.albumName, 'Album')
  await desktop.createLoginQr('request')
  assert.equal((await desktop.checkLoginQr('request')).state, 'scanned')
  assert.equal((await desktop.checkLoginQr('request')).isLoggedIn, true)
  assert.equal(saved[0].profile.userId, '43')
  assert.equal(mids.size, 1)
  assert.match([...mids][0], /^\d+$/)
  assert.equal(devs.size, 1)
  assert.match([...devs][0], /^[A-F0-9]{10}$/)
})

test('generates a fresh device when the desktop module is reloaded', async t => {
  const mids = new Set()
  for (let i = 0; i < 2; i++) {
    const { desktop } = loadDesktop(t, async(_url, options) => {
      mids.add(options.headers.mid)
      return response([])
    })
    await desktop.getDailyRecommendSongs()
  }
  assert.equal(mids.size, 2)
})

test('keeps shielded songs but rejects an incomplete recommendation with no id', async t => {
  const songs = [{ shield: 1, fileid: 42 }]
  const { desktop, cleared } = loadDesktop(t, async() => response(songs))
  const [song] = await desktop.getDailyRecommendSongs()
  assert.equal(song.id, 'kg_unavailable_42')
  assert.equal(song.name, '歌曲已被平台屏蔽')
  songs.push({ songname: 'Missing id' })
  await assert.rejects(desktop.getDailyRecommendSongs(), /酷狗歌曲资料不完整/)
  assert.deepEqual(cleared, [])
})

test('invalidates private authentication for HTTP 401 and 403 but not transport failures', async t => {
  let status
  const { desktop, cleared, isKugouAuthError } = loadDesktop(t, async() => {
    if (!status) throw new Error('Offline')
    return Response.json({}, { status })
  })
  await assert.rejects(desktop.getDailyRecommendSongs(), error => !isKugouAuthError(error))
  assert.deepEqual(cleared, [])
  for (status of [401, 403]) {
    await assert.rejects(desktop.getDailyRecommendSongs(), error => {
      assert.ok(error instanceof desktop.KugouAuthError)
      assert.equal(error.message, 'KUGOU_AUTH_REQUIRED')
      return isKugouAuthError({ message: `Error invoking remote method: ${error.message}` })
    })
  }
  assert.deepEqual(cleared, ['kugou', 'kugou'])
})
