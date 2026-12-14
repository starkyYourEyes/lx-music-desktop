/* eslint-disable n/no-deprecated-api */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const { test } = require('node:test')
const typescript = require('typescript')

const loadPlaylists = (t, fetchImpl) => {
  const previousLoader = require.extensions['.ts']
  const previousResolve = Module._resolveFilename
  const previousFetch = global.fetch
  const previousLx = global.lx
  const cleared = []
  const account = { userId: '123', cookie: 'token=fixture' }
  global.lx = {
    accountRepository: {
      getCookie: () => account.cookie,
      getStatus: () => ({ loggedIn: true, profile: { userId: account.userId } }),
      clear: async provider => { cleared.push(provider) },
    },
  }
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
    const entry = require.resolve('../src/main/modules/kugouMusic/index.ts')
    delete require.cache[entry]
    const { getKugouUserPlaylists } = require(entry)
    const { isKugouAuthError } = require('../src/common/kugouMusic.ts')
    return { account, cleared, getKugouUserPlaylists, isKugouAuthError }
  } finally {
    global.fetch = previousFetch
    require.extensions['.ts'] = previousLoader
    Module._resolveFilename = previousResolve
  }
}

test('uses the desktop profile as the playlist request fallback and honors enabled kinds', async t => {
  const ids = []
  const { account, getKugouUserPlaylists } = loadPlaylists(t, async(url, options) => {
    const { pathname, searchParams } = new URL(url)
    const data = JSON.parse(options.body)
    assert.equal(pathname, '/v7/get_all_list')
    assert.equal(options.headers['x-router'], 'cloudlist.service.kugou.com')
    assert.equal(options.method, 'POST')
    assert.ok(data.token === 'fixture' && searchParams.get('token') === 'fixture')
    assert.equal(data.page, 1)
    assert.equal(data.pagesize, 100)
    ids.push([searchParams.get('userid'), data.userid])
    const info = [
      { listid: 1, specialid: 456, list_create_userid: '123', name: 'Mine' },
      { listid: 2, global_collection_id: 'shared', list_create_userid: '789', name: 'Saved' },
    ]
    return Response.json({ status: 1, data: { info } })
  })
  assert.deepEqual(await getKugouUserPlaylists([]), [])
  assert.deepEqual((await getKugouUserPlaylists(['created'])).map(item => item.sourceListId), ['id_456'])
  account.cookie = 'userid=789;token=fixture'
  assert.deepEqual((await getKugouUserPlaylists(['collected'])).map(item => item.sourceListId), [
    'https://www.kugou.com/songlist/?global_collection_id=shared',
  ])
  assert.deepEqual(ids, [['123', '123'], ['789', '789']])
})

test('playlist authentication errors clear the desktop account and reach the renderer', async t => {
  const { account, cleared, getKugouUserPlaylists, isKugouAuthError } = loadPlaylists(t, async() => Response.json({}, { status: 403 }))
  await assert.rejects(getKugouUserPlaylists(), error => error.message === 'KUGOU_AUTH_REQUIRED' && isKugouAuthError(error))
  assert.deepEqual(cleared, ['kugou'])
  account.cookie = ''
  await assert.rejects(getKugouUserPlaylists(), isKugouAuthError)
  assert.deepEqual(cleared, ['kugou'])
})

test('discards old-account responses and never clears a replacement account', async t => {
  const { account, cleared, getKugouUserPlaylists } = loadPlaylists(t, async() => {
    account.userId = '456'
    return Response.json({}, { status: 401 })
  })
  await assert.rejects(getKugouUserPlaylists(), /KuGou account changed while loading playlists/)
  assert.deepEqual(cleared, [])
})
