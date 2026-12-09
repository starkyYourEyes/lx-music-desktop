const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const load = require('../../scripts/test-utils/load-ts-module')

// Records which files of the pinned kugoumusicapi package the main process requires.
const withFakePackage = run => {
  const root = path.join(path.sep, 'fake', 'kugoumusicapi')
  const loads = []
  const previous = global.__non_webpack_require__
  global.__non_webpack_require__ = Object.assign(id => {
    loads.push(path.relative(root, id))
    if (id.endsWith('config.json')) return { appid: 1, clientver: 2, liteAppid: 3, liteClientver: 4 }
    if (id.endsWith('helper.js')) {
      return {
        signKey: () => 'key',
        signatureAndroidParams: () => 'android',
        signatureRegisterParams: () => 'register',
        signatureWebParams: () => 'web',
      }
    }
    return async() => ({ status: 1, body: { data: [] } })
  }, { resolve: () => path.join(root, 'index.js') })
  try {
    return run(loads)
  } finally {
    if (previous === undefined) delete global.__non_webpack_require__
    else global.__non_webpack_require__ = previous
  }
}

const fakeFetch = async() => ({
  status: 200,
  text: async() => '{"status":1}',
  headers: { get: () => null, getSetCookie: () => [] },
})

test('creating the KuGou request loads no SDK file; the first request loads signing once', async() => {
  await withFakePackage(async loads => {
    const { createKugouRequest } = load('src/main/modules/kugouMusic/request.ts')
    const request = createKugouRequest(fakeFetch)
    assert.deepEqual(loads, [], 'module evaluation and request creation must not load the SDK')
    await request({ url: '/v1/test', params: { a: 1 } })
    await request({ url: '/v1/test', params: { a: 2 } })
    assert.deepEqual(loads.sort(), [path.join('util', 'config.json'), path.join('util', 'helper.js')])
  })
})

test('creating the KuGou API client loads no endpoint; the first call loads the pinned set', async() => {
  await withFakePackage(async loads => {
    const { createKugouApiClient } = load('src/main/modules/kugouMusic/api.ts', {
      './request': { createKugouRequest: () => async() => ({ status: 1, body: {} }) },
    })
    const client = createKugouApiClient()
    assert.deepEqual(loads, [], 'account status at startup must not load endpoint modules')
    await client.topPlaylist({})
    const endpoints = loads.filter(file => file.startsWith('module'))
    assert.equal(endpoints.length, 12)
    await client.rankList({})
    assert.equal(loads.filter(file => file.startsWith('module')).length, 12, 'endpoints load once')
  })
})
