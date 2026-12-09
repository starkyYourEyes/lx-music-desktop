const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { compileFunction } = require('node:vm')
const { test } = require('node:test')
const load = require('../scripts/test-utils/load-ts-module')

const { createNeteaseAccountService } = load('src/main/modules/netease/account.ts')
const { createNeteaseApiClient } = load('src/main/modules/netease/api.ts')
global.__non_webpack_require__ = createRequire(path.resolve('package.json'))

const parseCookie = text => Object.fromEntries(text.split(';').filter(Boolean).map(part => {
  const separator = part.indexOf('=')
  return [part.slice(0, separator).trim(), part.slice(separator + 1).trim()]
}))

const createService = api => {
  let account = null
  const saves = []
  const accounts = {
    getCookie: () => account?.cookie ?? null,
    getStatus: () => account ?? {},
    save: async(_provider, value) => { saves.push(value); account = value },
    clear: async() => { account = null },
  }
  const service = createNeteaseAccountService({
    accounts,
    api,
    musicUrlAuthorization: { transition: async(_provider, action) => (await action()).value },
    now: () => 100_000,
  })
  return { service, accounts, saves }
}

// Exercise the installed SDK's actual HTTP serialization and encryption without
// sending a login request or touching the user's credentials.
const offlineApi = responses => {
  const requests = []
  const requestPath = require.resolve('@neteasecloudmusicapienhanced/api/util/request.js')
  const nativeRequire = createRequire(requestPath)
  const scopedRequire = id => {
    if (id == 'fs') {
      return {
        ...fs,
        readFileSync: (file, ...args) => path.basename(String(file)) == 'anonymous_token' ? '' : fs.readFileSync(file, ...args),
      }
    }
    if (id == 'axios') {
      return {
        default: async settings => {
          requests.push(settings)
          const response = responses.shift()
          assert.ok(response, 'unexpected HTTP request')
          return { status: 200, data: response.body, headers: { 'set-cookie': response.cookie ?? [] } }
        },
      }
    }
    return nativeRequire(id)
  }
  const requestModule = { exports: {} }
  compileFunction(fs.readFileSync(requestPath, 'utf8'), ['exports', 'require', 'module', '__filename', '__dirname'], {
    filename: requestPath,
  })(requestModule.exports, scopedRequire, requestModule, requestPath, path.dirname(requestPath))
  return { api: createNeteaseApiClient({ loadRequest: () => requestModule.exports }), requests }
}

test('QR login uses a consistent browser identity, chainId and cookies through actual SDK requests', async() => {
  const { api, requests } = offlineApi([
    { body: { code: 200, unikey: 'test-key' }, cookie: ['NMTID=key-session; Path=/; HttpOnly', '__csrf=first; Path=/'] },
    { body: { code: 801, message: 'waiting' }, cookie: ['NMTID=scanned-session; Path=/'] },
    { body: { code: 803, message: 'authorized' }, cookie: ['MUSIC_U=auth%2Bvalue%3D; Path=/; Secure; HttpOnly'] },
    { body: { code: 200, profile: { userId: 7, nickname: 'Test' } }, cookie: ['__csrf=updated; Path=/; SameSite=None'] },
  ])
  const { service, accounts } = createService(api)
  const qr = await service.createLoginQr()
  const firstCookie = parseCookie(requests[0].headers.Cookie)
  assert.match(firstCookie.deviceId, /^[a-f0-9]{32}$/)
  assert.equal(firstCookie.sDeviceId, firstCookie.deviceId)
  const qrUrl = new URL(qr.qrurl)
  assert.equal(qrUrl.searchParams.get('codekey'), 'test-key')
  assert.ok(qrUrl.searchParams.get('chainId').startsWith(`v1_${firstCookie.sDeviceId}_web_login_`))
  assert.match(qr.qrimg, /^data:image\/png;base64,/)

  assert.equal((await service.checkLoginQr(qr.key)).code, 801)
  const status = await service.checkLoginQr(qr.key)
  assert.equal(status.isLoggedIn, true)
  assert.equal(status.profile.userId, 7)
  assert.deepEqual(requests.map(request => new URL(request.url).pathname), [
    '/weapi/login/qrcode/unikey', '/weapi/login/qrcode/client/login',
    '/weapi/login/qrcode/client/login', '/weapi/w/nuser/account/get',
  ])
  for (const request of requests) {
    assert.equal(new URL(request.url).origin, 'https://music.163.com')
    assert.equal(request.headers.Referer, 'https://music.163.com')
    assert.match(request.headers['User-Agent'], /Windows NT 10\.0.*Chrome\//)
    assert.doesNotMatch(request.headers['User-Agent'], /iPhone|NeteaseMusic/)
    const cookie = parseCookie(request.headers.Cookie)
    assert.equal(cookie.deviceId, firstCookie.deviceId)
    assert.equal(cookie.sDeviceId, firstCookie.sDeviceId)
    assert.equal(cookie._ntes_nuid, firstCookie._ntes_nuid)
    assert.equal(cookie.os, 'pc')
    assert.doesNotMatch(request.headers.Cookie, /undefined|(?:^|;\s*)(?:Path|Domain|SameSite)=/)
  }
  assert.equal(parseCookie(requests[1].headers.Cookie).NMTID, 'key-session')
  assert.equal(parseCookie(requests[2].headers.Cookie).NMTID, 'scanned-session')
  assert.equal(parseCookie(requests[3].headers.Cookie).MUSIC_U, 'auth%2Bvalue%3D')
  const saved = parseCookie(accounts.getCookie())
  assert.equal(saved.MUSIC_U, 'auth%2Bvalue%3D')
  assert.equal(saved.__csrf, 'updated')
  assert.equal(saved.sDeviceId, firstCookie.sDeviceId)
  assert.equal((await service.checkLoginQr(qr.key)).code, 800)
  assert.equal(requests.length, 4)
})

test('Web QR generation accepts either string or object cookies without losing sDeviceId', async() => {
  const api = createNeteaseApiClient({ loadRequest: () => assert.fail('QR image generation must not request HTTP') })
  for (const cookie of ['sDeviceId=stable-device', { sDeviceId: 'stable-device' }]) {
    const result = await api.login_qr_create({ key: 'test-key', platform: 'web', cookie })
    const chainId = new URL(result.body.data.qrurl).searchParams.get('chainId')
    assert.match(chainId, /^v1_stable-device_web_login_\d+$/)
  }
})

const deferred = () => {
  let resolvePromise
  const promise = new Promise(resolve => { resolvePromise = resolve })
  return { promise, resolve: resolvePromise }
}

const fakeApi = overrides => {
  let nextKey = 0
  return {
    login_qr_key: async() => ({ body: { data: { unikey: `key-${++nextKey}` } } }),
    login_qr_create: async({ key }) => ({ body: { data: { qrurl: `https://music.163.com/login?codekey=${key}`, qrimg: 'data:image/png;base64,test' } } }),
    login_qr_check: async() => ({ body: { code: 801 } }),
    login_status: async() => ({ body: { profile: { userId: 7 } } }),
    logout: async() => ({}),
    ...overrides,
  }
}

test('refreshing a QR invalidates an older in-flight authorization and keeps the new session usable', async() => {
  const pending = deferred()
  const queries = []
  const { service, saves } = createService(fakeApi({
    login_qr_check: async query => {
      queries.push(query)
      return query.key == 'key-1' ? pending.promise : { body: { code: 801 } }
    },
  }))
  const oldQr = await service.createLoginQr()
  const checking = service.checkLoginQr(oldQr.key)
  const newQr = await service.createLoginQr()
  pending.resolve({ body: { code: 803 }, cookie: ['MUSIC_U=stale'] })
  assert.equal((await checking).code, 800)
  assert.equal((await service.checkLoginQr(oldQr.key)).code, 800)
  assert.equal((await service.checkLoginQr(newQr.key)).code, 801)
  assert.equal(queries.length, 2)
  assert.equal(queries[0].cookie.deviceId, queries[1].cookie.deviceId)
  assert.equal(saves.length, 0)
})

test('late QR creation cannot replace a newer QR or revive a logged-out session', async() => {
  const pending = deferred()
  let attempts = 0
  const { service } = createService(fakeApi({
    login_qr_key: async() => ++attempts == 1 ? pending.promise : { body: { data: { unikey: 'new-key' } } },
  }))
  const oldCreate = service.createLoginQr()
  const rejected = assert.rejects(oldCreate, /二维码已更新/)
  const newQr = await service.createLoginQr()
  pending.resolve({ body: { data: { unikey: 'old-key' } } })
  await rejected
  assert.equal((await service.checkLoginQr(newQr.key)).code, 801)
  await service.logout()
  assert.equal((await service.checkLoginQr(newQr.key)).code, 800)
})

test('expired QR cookies are discarded and cannot leak into a new login', async() => {
  const queries = []
  const { service } = createService(fakeApi({
    login_qr_key: async query => {
      queries.push(query)
      return { body: { data: { unikey: `key-${queries.length}` } }, cookie: ['NMTID=temporary; Path=/'] }
    },
    login_qr_check: async() => ({ body: { code: 800 } }),
  }))
  const first = await service.createLoginQr()
  assert.equal((await service.checkLoginQr(first.key)).code, 800)
  await service.createLoginQr()
  assert.equal(queries[1].cookie.NMTID, undefined)
  assert.equal(queries[1].cookie.deviceId, queries[0].cookie.deviceId)
})

test('partial profile refresh retains credentials and honors deleted cookies', async() => {
  const { api } = offlineApi([
    { body: { code: 200, unikey: 'test-key' }, cookie: ['temporary=remove-me; Path=/'] },
    { body: { code: 803 }, cookie: ['MUSIC_U=auth=with=equals; Path=/'] },
    { body: { code: 200, profile: { userId: 7 } }, cookie: ['__csrf=new; Path=/', 'temporary=gone; Max-Age=0; Path=/'] },
  ])
  const { service, accounts } = createService(api)
  const qr = await service.createLoginQr()
  assert.equal((await service.checkLoginQr(qr.key)).isLoggedIn, true)
  const saved = parseCookie(accounts.getCookie())
  assert.equal(saved.MUSIC_U, 'auth=with=equals')
  assert.equal(saved.__csrf, 'new')
  assert.equal(saved.temporary, undefined)
})

test('opening a QR while logout is in flight still clears the saved account', async() => {
  const pendingLogout = deferred()
  const { service, accounts } = createService(fakeApi({ logout: async() => pendingLogout.promise }))
  await accounts.save('netease', { cookie: 'MUSIC_U=old-account', profile: { userId: 1, nickname: 'Old' } })

  const loggingOut = service.logout()
  await service.createLoginQr()
  pendingLogout.resolve({ body: { code: 200 } })
  await loggingOut

  assert.equal(accounts.getCookie('netease'), null)
})

test('refreshing the QR while an authorized scan confirms its profile discards that login', async() => {
  const pendingStatus = deferred()
  const statusStarted = deferred()
  const { service, accounts } = createService(fakeApi({
    login_qr_check: async() => ({ body: { code: 803 }, cookie: ['MUSIC_U=scanned'] }),
    login_status: async() => {
      statusStarted.resolve()
      return pendingStatus.promise
    },
  }))
  // Switching accounts: an existing login stays saved while the user scans a new QR.
  await accounts.save('netease', { cookie: 'MUSIC_U=current-account', profile: { userId: 1, nickname: 'Current' } })
  const qr = await service.createLoginQr()
  const checking = service.checkLoginQr(qr.key)
  await statusStarted.promise
  await service.createLoginQr()
  pendingStatus.resolve({ body: { profile: { userId: 7 } } })

  assert.equal((await checking).isLoggedIn, false)
  assert.equal(accounts.getCookie('netease'), 'MUSIC_U=current-account')
})
