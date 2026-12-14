/* eslint-disable n/no-deprecated-api */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const { test } = require('node:test')
const typescript = require('typescript')

const root = path.resolve(__dirname, '..')
const previousLoader = require.extensions['.ts']
const previousResolve = Module._resolveFilename
require.extensions['.ts'] = (mod, filename) => {
  const output = typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  }).outputText
  mod._compile(output, filename)
}
Module._resolveFilename = function(request, parent, isMain, options) {
  if (request.startsWith('@common/')) request = path.join(root, 'src/common', request.slice('@common/'.length))
  if (request.startsWith('@main/')) request = path.join(root, 'src/main', request.slice('@main/'.length))
  return previousResolve.call(this, request, parent, isMain, options)
}
const { createQQMusicAccountService } = require('../src/main/modules/qqMusic/index.ts')
const { QQMusicAuthError } = require('../src/common/platform-api/qq/song.ts')
require.extensions['.ts'] = previousLoader
Module._resolveFilename = previousResolve

const profile = { uin: '123456', nickname: 'Test account' }
const cookie = 'uin=123456; qqmusic_key=test-only-key'

test('account service refreshes expired credentials and retries user playlists', async() => {
  let account = { cookie, profile, updatedAtMs: 1 }
  let refreshes = 0
  let requests = 0
  const accounts = {
    getCookie: () => account.cookie,
    getStatus: () => ({ loggedIn: true, profile: account.profile, updatedAtMs: account.updatedAtMs }),
    save: async(provider, value) => { account = value },
    clear: async() => { account = { cookie: '', profile: null, updatedAtMs: 2 } },
  }
  const service = createQQMusicAccountService({
    accounts,
    loginService: { disposeAll: async() => {} },
    songService: {},
    dailyRecommendService: {},
    homeRecommendService: {},
    playlistDetailService: {},
    feedbackService: {},
    userPlaylistService: {
      getUserPlaylists: async kinds => {
        assert.deepEqual(kinds, ['collected'])
        requests++
        if (account.cookie == cookie) throw new QQMusicAuthError()
        return [{ id: '101' }]
      },
    },
    credentialService: {
      getRefreshDueAt: () => null,
      refresh: async() => { refreshes++; return cookie.replace('test-only-key', 'refreshed-test-key') },
    },
    onRefreshDiagnostic: () => {},
    musicUrlAuthorization: { transition: async(provider, change) => (await change()).value },
  })
  assert.deepEqual(await service.getUserPlaylists([]), [])
  assert.equal(refreshes, 0)
  assert.deepEqual(await service.getUserPlaylists(['collected']), [{ id: '101' }])
  assert.equal(requests, 2)
  assert.equal(refreshes, 1)
})
