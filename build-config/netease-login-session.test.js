const assert = require('node:assert/strict')
const { test } = require('node:test')
const load = require('../scripts/test-utils/load-ts-module')

const library = new Map()
const runtime = load('src/main/modules/platformRuntime.ts', {}, library)
const clientModule = load('src/main/modules/netease/client.ts', {
  '../platformRuntime': runtime,
  '@main/storage/settings/neteaseInstallId': { getNeteaseInstallId: async() => 'a'.repeat(32) },
}, library)
const accountModule = load('src/main/modules/netease/account.ts', { './client': clientModule }, library)
const { PlatformRequestError } = load('src/common/platform-api/errors.ts')
const { NETEASE_USER_AGENT } = load('src/common/platform-api/netease/request.ts', {}, library)
const { deriveNeteaseDevice } = load('src/common/platform-api/netease/device.ts', {}, library)
const { parseCookie: cookieMap } = load('src/common/platform-api/cookie.ts')
const parseCookie = text => Object.fromEntries(cookieMap(text))
const response = (body, setCookie = [], status = 200) => ({ status, body, setCookie })
const loggedOut = { isLoggedIn: false, profile: null }
const expiredQr = { code: 800, message: '二维码已过期，请重新获取', ...loggedOut }
const statusPath = '/weapi/w/nuser/account/get'
const keyPath = '/api/login/qrcode/unikey'
const checkPath = '/api/login/qrcode/client/login'

const createService = (client, now = () => 100_000, transition = async(_provider, action) => (await action()).value) => {
  let account = null
  const saves = []
  const clears = []
  const accounts = {
    getCookie: () => account?.cookie ?? null,
    getStatus: () => account ?? {},
    save: async(_provider, value) => { saves.push(value); account = value },
    clear: async provider => { clears.push(provider); account = null },
  }
  const service = accountModule.createNeteaseAccountService({
    accounts,
    client,
    musicUrlAuthorization: { transition },
    now,
  })
  return { service, accounts, saves, clears }
}

const fakeClient = ({
  key, check = () => response({ code: 801 }), status = () => response({ profile: { userId: 7 } }),
  logout = () => response({ code: 200 }),
} = {}) => {
  let nextKey = 0
  const calls = []
  const handlers = {
    [keyPath]: key ?? (() => response({ data: { unikey: `key-${++nextKey}` } })),
    [checkPath]: check,
    [statusPath]: status,
    '/weapi/logout': logout,
  }
  const record = mode => async(path, data, cookie) => {
    calls.push({ mode, path, data, cookie })
    return handlers[path](data, cookie)
  }
  return { calls, eapi: record('eapi'), weapi: record('weapi') }
}

// Exercise the real library's encryption, headers and cookie serialization entirely offline.
test('QR login uses the installed device for eapi and saves only authorization and status cookies', async t => {
  const responses = [
    response({ code: 200, unikey: 'test-key' }, ['NMTID=key-session; Path=/; HttpOnly', '__csrf=first; Path=/']),
    response({ code: 801, message: 'waiting' }, ['NMTID=scanned-session; Path=/']),
    response({ code: 803, message: 'authorized' }, ['MUSIC_U=auth%2Bvalue%3D; Path=/; Secure; HttpOnly']),
    response({ code: 200, profile: { userId: 7, nickname: 'Test' } }, ['__csrf=updated; Path=/; SameSite=None']),
  ]
  const requests = []
  t.mock.method(global, 'fetch', async(url, settings) => {
    requests.push({ url, ...settings })
    const result = responses.shift()
    assert.ok(result, 'unexpected HTTP request')
    return Response.json(result.body, { headers: result.setCookie.map(value => ['set-cookie', value]) })
  })
  const { service, accounts } = createService(clientModule.neteaseClient)
  const qr = await service.createLoginQr()
  const device = deriveNeteaseDevice('a'.repeat(32))
  const firstCookie = parseCookie(requests[0].headers.Cookie)
  assert.match(firstCookie.deviceId, /^[A-F0-9]{52}$/)
  assert.equal(firstCookie.deviceId, device.deviceId)
  assert.equal(firstCookie.sDeviceId, undefined)
  const qrUrl = new URL(qr.qrurl)
  assert.equal(qrUrl.searchParams.get('codekey'), 'test-key')
  assert.equal(qr.qrurl, 'https://music.163.com/login?codekey=test-key')
  assert.match(qr.qrimg, /^data:image\/png;base64,/)
  assert.equal(requests.length, 1, 'QR image generation must not request HTTP')

  assert.equal((await service.checkLoginQr(qr.key)).code, 801)
  const status = await service.checkLoginQr(qr.key)
  assert.equal(status.isLoggedIn, true)
  assert.equal(status.profile.userId, 7)
  assert.deepEqual(requests.map(request => new URL(request.url).pathname), [
    '/eapi/login/qrcode/unikey', '/eapi/login/qrcode/client/login',
    '/eapi/login/qrcode/client/login', '/weapi/w/nuser/account/get',
  ])
  for (const [index, request] of requests.entries()) {
    const eapi = index < 3
    assert.equal(new URL(request.url).origin, eapi ? 'https://interface.music.163.com' : 'https://music.163.com')
    assert.equal(request.headers.Referer, eapi ? undefined : 'https://music.163.com/')
    assert.match(request.headers['User-Agent'], /Windows NT 10\.0.*Chrome\//)
    assert.equal(request.headers['User-Agent'], NETEASE_USER_AGENT)
    const cookie = parseCookie(request.headers.Cookie)
    assert.equal(cookie.deviceId, eapi ? firstCookie.deviceId : undefined)
    assert.equal(cookie.sDeviceId, undefined)
    assert.equal(cookie._ntes_nuid, eapi ? undefined : device.nuid)
    assert.equal(cookie.os, 'pc')
    assert.doesNotMatch(request.headers.Cookie, /undefined|(?:^|;\s*)(?:Path|Domain|SameSite)=/)
  }
  assert.equal(parseCookie(requests[1].headers.Cookie).NMTID, undefined)
  assert.equal(parseCookie(requests[2].headers.Cookie).NMTID, undefined)
  assert.equal(parseCookie(requests[3].headers.Cookie).MUSIC_U, 'auth%2Bvalue%3D')
  const saved = parseCookie(accounts.getCookie())
  assert.equal(saved.MUSIC_U, 'auth%2Bvalue%3D')
  assert.equal(saved.__csrf, 'updated')
  assert.equal(saved.sDeviceId, undefined)
  assert.equal(accounts.getCookie(), 'MUSIC_U=auth%2Bvalue%3D; __csrf=updated')
  assert.equal((await service.checkLoginQr(qr.key)).code, 800)
  assert.equal(requests.length, 4)
})

test('QR key and checks use cookie-free eapi, and only 803 Set-Cookie reaches confirmation', async() => {
  const checks = [801, 802, 8821, 803]
  const client = fakeClient({
    key: () => response({ unikey: 'test-key' }, ['NMTID=temporary']),
    check: () => {
      const code = checks.shift()
      return response({ code, message: `status ${code}`, cookie: 'ignored=body' }, code == 803
        ? ['MUSIC_U=auth=with=equals; Path=/', 'temporary=remove-me; Path=/']
        : ['poll=ignored'])
    },
    status: () => response({ code: 200, profile: { userId: 7 }, cookie: 'ignored=body' }, ['__csrf=new; Path=/', 'temporary=gone; Max-Age=0; Path=/']),
  })
  const { service, accounts } = createService(client)
  await accounts.save('netease', { cookie: 'MUSIC_U=prior; sDeviceId=stable-device' })
  const qr = await service.createLoginQr()
  assert.equal(qr.key, 'test-key')
  assert.equal(qr.qrurl, 'https://music.163.com/login?codekey=test-key')
  assert.deepEqual(await service.checkLoginQr('unknown-key'), expiredQr)
  for (const code of [801, 802, 8821]) {
    assert.deepEqual(await service.checkLoginQr(qr.key), { code, message: `status ${code}`, ...loggedOut })
  }
  assert.equal((await service.checkLoginQr(qr.key)).isLoggedIn, true)
  assert.deepEqual(client.calls, [
    { mode: 'eapi', path: keyPath, data: { type: 3 }, cookie: '' },
    ...Array(4).fill({ mode: 'eapi', path: checkPath, data: { key: 'test-key', type: 3 }, cookie: '' }),
    { mode: 'weapi', path: statusPath, data: {}, cookie: 'MUSIC_U=auth=with=equals; temporary=remove-me' },
  ])
  const saved = parseCookie(accounts.getCookie())
  assert.equal(saved.MUSIC_U, 'auth=with=equals')
  assert.equal(saved.__csrf, 'new')
  assert.equal(saved.temporary, undefined)
  assert.equal(accounts.getCookie(), 'MUSIC_U=auth=with=equals; __csrf=new')
})

const deferred = () => {
  let resolvePromise
  const promise = new Promise(resolve => { resolvePromise = resolve })
  return { promise, resolve: resolvePromise }
}

test('refreshing a QR invalidates an older in-flight authorization and keeps the new session usable', async() => {
  const pending = deferred()
  const client = fakeClient({
    check: ({ key }) => key == 'key-1' ? pending.promise : response({ code: 801 }),
  })
  const { service, saves } = createService(client)
  const oldQr = await service.createLoginQr()
  const checking = service.checkLoginQr(oldQr.key)
  const newQr = await service.createLoginQr()
  pending.resolve(response({ code: 803 }, ['MUSIC_U=stale']))
  assert.equal((await checking).code, 800)
  assert.equal((await service.checkLoginQr(oldQr.key)).code, 800)
  assert.equal((await service.checkLoginQr(newQr.key)).code, 801)
  const queries = client.calls.filter(call => call.path == checkPath)
  assert.equal(queries.length, 2)
  assert.deepEqual(queries.map(query => query.cookie), ['', ''])
  assert.equal(saves.length, 0)
})

test('late QR creation cannot replace a newer QR or revive a logged-out session', async() => {
  const pending = deferred()
  let attempts = 0
  const { service } = createService(fakeClient({
    key: async() => ++attempts == 1 ? pending.promise : response({ data: { unikey: 'new-key' } }),
  }))
  const oldCreate = service.createLoginQr()
  const rejected = assert.rejects(oldCreate, { message: '二维码已更新，请使用最新二维码' })
  const newQr = await service.createLoginQr()
  pending.resolve(response({ data: { unikey: 'old-key' } }))
  await rejected
  assert.equal((await service.checkLoginQr(newQr.key)).code, 801)
  await service.logout()
  assert.equal((await service.checkLoginQr(newQr.key)).code, 800)
})

test('a late QR image cannot replace a newer QR session', async t => {
  const drawing = deferred()
  const image = deferred()
  t.mock.method(require('qrcode'), 'toDataURL', async url => {
    if (url.endsWith('key-1')) {
      drawing.resolve()
      return image.promise
    }
    return 'new-image'
  })
  const client = fakeClient()
  const { service } = createService(client)
  const first = service.createLoginQr()
  await drawing.promise
  const second = await service.createLoginQr()
  image.resolve('old-image')
  await assert.rejects(first, { message: '二维码已更新，请使用最新二维码' })
  assert.equal((await service.checkLoginQr(second.key)).code, 801)
  assert.deepEqual(await service.checkLoginQr('key-1'), expiredQr)
  assert.deepEqual(client.calls.filter(call => call.path == checkPath).map(call => call.data.key), ['key-2'])
})

test('expired QR cookies are discarded and cannot leak into a new login', async() => {
  const client = fakeClient({
    key: () => response({ unikey: `key-${client.calls.length}` }, ['NMTID=temporary; Path=/']),
    check: () => response({ code: 800, message: 'expired' }),
  })
  const { service } = createService(client)
  const first = await service.createLoginQr()
  assert.deepEqual(await service.checkLoginQr(first.key), { code: 800, message: 'expired', ...loggedOut })
  assert.deepEqual(await service.checkLoginQr(first.key), expiredQr)
  await service.createLoginQr()
  assert.equal(client.calls.length, 3)
  assert.equal(client.calls[0].cookie, '')
  assert.equal(client.calls[2].cookie, '')
})

test('opening a QR while logout is in flight still clears the saved account', async() => {
  const pendingLogout = deferred()
  const { service, accounts } = createService(fakeClient({ logout: async() => pendingLogout.promise }))
  await accounts.save('netease', { cookie: 'MUSIC_U=old-account', profile: { userId: 1, nickname: 'Old' } })

  const loggingOut = service.logout()
  await service.createLoginQr()
  pendingLogout.resolve(response({ code: 200 }))
  await loggingOut

  assert.equal(accounts.getCookie('netease'), null)
})

test('refreshing the QR while an authorized scan confirms its profile discards that login', async() => {
  const pendingStatus = deferred()
  const statusStarted = deferred()
  const { service, accounts } = createService(fakeClient({
    check: () => response({ code: 803 }, ['MUSIC_U=scanned']),
    status: async() => {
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
  pendingStatus.resolve(response({ profile: { userId: 7 } }))

  assert.equal((await checking).isLoggedIn, false)
  assert.equal(accounts.getCookie('netease'), 'MUSIC_U=current-account')
})

// Liked songs sync compares the identity before and after each platform call.
test('the liked sync account identity survives a profile fill-in and never contains the cookie', async() => {
  const { service, accounts } = createService(fakeClient({
    status: () => response({ profile: { userId: 7 } }, ['__csrf=rotated; Path=/']),
  }))
  // A saved login whose profile is not known yet, as after an interrupted first status refresh.
  await accounts.save('netease', { cookie: 'MUSIC_U=secret-token' })
  const before = service.getAccountIdentity()
  assert.notEqual(before, '')
  assert.equal(before.includes('secret-token'), false)
  assert.equal((await service.getAccountStatus()).isLoggedIn, true)
  assert.notEqual(accounts.getCookie('netease'), 'MUSIC_U=secret-token')
  assert.equal(service.getAccountIdentity(), before)
})

test('the liked sync account identity changes on a new QR login and on logout, neither of which is login expiry', async() => {
  const { service, accounts } = createService(fakeClient({
    check: () => response({ code: 803 }, ['MUSIC_U=second']),
  }))
  await accounts.save('netease', { cookie: 'MUSIC_U=first', profile: { userId: 1, nickname: 'First' } })
  const first = service.getAccountIdentity()
  const qr = await service.createLoginQr()
  assert.equal((await service.checkLoginQr(qr.key)).isLoggedIn, true)
  const second = service.getAccountIdentity()
  assert.notEqual(second, '')
  assert.notEqual(second, first)
  await service.logout()
  assert.equal(service.getAccountIdentity(), '')
  assert.equal(service.wasLoginExpired(first), false)
  assert.equal(service.wasLoginExpired(second), false)
  assert.equal(service.wasLoginExpired(''), false)
})

test('301 preserves even a credential without a saved profile', async() => {
  const { service, accounts } = createService(fakeClient({ status: () => response({ code: 301 }) }))
  await accounts.save('netease', { cookie: 'MUSIC_U=expired' })
  const before = service.getAccountIdentity()
  assert.equal((await service.getAccountStatus()).isLoggedIn, false)
  assert.equal(accounts.getCookie('netease'), 'MUSIC_U=expired')
  assert.equal(service.getAccountIdentity(), before)
  assert.equal(service.wasLoginExpired(before), false)
})

const saved = { cookie: 'MUSIC_U=local', profile: { userId: 42, nickname: 'Local', avatarUrl: '' }, updatedAtMs: 1 }
const fresh = { userId: 7, nickname: 'Fresh', avatarUrl: '', backgroundUrl: 'background', signature: 'Hello' }
const savedStatus = { isLoggedIn: true, profile: { ...saved.profile, backgroundUrl: undefined, signature: undefined } }
const offline = () => { throw new PlatformRequestError('network', 'unavailable') }

// §3.3: the same response has different consequences for a refresh and for confirmation.
for (const [name, body, outcome, httpStatus = 200] of [
  ['top-level profile', { code: 200, profile: fresh }, 'save', 201],
  ['absent profile', { code: 200 }, 'clear'],
  ['null profile', { code: 200, profile: null }, 'clear'],
  ['missing userId', { code: 200, profile: {} }, 'keep'],
  ['zero userId', { code: 200, profile: { userId: 0 } }, 'keep'],
  ['nested profile', { code: 200, data: { profile: fresh } }, 'save'],
  ['string 200', { code: '200', profile: fresh }, 'keep'],
  ...[201, 302, 400, 502, 800, 801, 802, 803, 'bad', 0, null, 301, -460].map(code => [`code ${code}`, { code }, 'keep']),
  ['missing code with profile', { profile: fresh }, 'save'],
  ['missing code without profile', {}, 'clear'],
  ['non-JSON', '<html>', 'keep'],
  ['empty body', '', 'keep'],
  ['HTTP failure', { code: 200, profile: fresh }, 'keep', 503],
  ['request failure', undefined, 'keep'],
]) {
  test(`login status ${name} → ${outcome} on refresh and QR confirmation`, async() => {
    for (const qr of [false, true]) {
      const client = fakeClient({
        check: () => response({ code: 803, message: 'accepted' }, ['MUSIC_U=scan; HttpOnly']),
        status: body === undefined ? offline : () => response(body, ['__csrf=rotated; Path=/'], httpStatus),
      })
      const { service, accounts, saves, clears } = createService(client, () => 300_001)
      await accounts.save('netease', saved)
      saves.length = 0
      const identity = service.getAccountIdentity()
      const result = qr ? await service.checkLoginQr((await service.createLoginQr()).key) : await service.getAccountStatus()
      const cookie = qr ? 'MUSIC_U=scan' : saved.cookie
      assert.deepEqual(client.calls.at(-1), { mode: 'weapi', path: statusPath, data: {}, cookie })
      const expected = outcome == 'save' ? { isLoggedIn: true, profile: fresh } : outcome == 'keep' && !qr ? savedStatus : loggedOut
      assert.deepEqual(result, qr ? { code: 803, message: 'accepted', ...expected } : expected)
      assert.deepEqual(saves, outcome == 'save' ? [{ cookie: `${cookie}; __csrf=rotated`, profile: fresh, updatedAtMs: 300_001 }] : [])
      assert.deepEqual(clears, outcome == 'clear' ? ['netease'] : [])
      assert.equal(service.wasLoginExpired(identity), outcome == 'clear' && !qr)
      if (outcome == 'keep') {
        assert.equal(service.getAccountIdentity(), identity)
        assert.deepEqual(accounts.getStatus(), saved)
      } else if (outcome == 'clear') {
        assert.equal(accounts.getCookie('netease'), null)
        assert.equal(service.getAccountIdentity(), '')
      }
    }
  })
}

test('a no-profile refresh cannot clear or expire an account replaced before the transition', async() => {
  const client = fakeClient({ status: () => response({ code: 200, profile: null }) })
  const replacement = { cookie: 'MUSIC_U=replacement', profile: fresh, updatedAtMs: 300_001 }
  let identity
  const { service, accounts, clears } = createService(client, () => 300_001, async(_provider, action) => {
    await accounts.save('netease', replacement)
    identity = service.getAccountIdentity()
    return (await action()).value
  })
  await accounts.save('netease', saved)
  await service.getAccountStatus()
  assert.deepEqual(clears, [])
  assert.deepEqual(accounts.getStatus(), replacement)
  assert.equal(service.getAccountIdentity(), identity)
  assert.equal(service.wasLoginExpired(identity), false)
})

test('fresh account access stays local up to the five-minute boundary', async() => {
  const client = fakeClient()
  const { service, accounts } = createService(client, () => 300_000)
  assert.deepEqual(await service.getAccountStatus(), loggedOut)
  await accounts.save('netease', saved)
  assert.equal(service.getCookie(), 'MUSIC_U=local')
  assert.equal(service.getProfile().userId, 42)
  assert.deepEqual(await service.getAccountStatus(), savedStatus)
  assert.deepEqual(client.calls, [])
})

test('803 without Set-Cookie cannot confirm using a credential from the body or the prior login', async() => {
  const client = fakeClient({ check: () => response({ code: 803, cookie: 'MUSIC_U=body' }) })
  const { service, accounts } = createService(client)
  await accounts.save('netease', saved)
  const { key } = await service.createLoginQr()
  assert.deepEqual(await service.checkLoginQr(key), { code: 803, message: '', ...loggedOut })
  assert.equal(client.calls.length, 2)
  assert.deepEqual(accounts.getStatus(), saved)
})

test('logout sends the saved cookie before clearing and tolerates request failure', async() => {
  const pending = Promise.withResolvers()
  const client = fakeClient({ logout: () => pending.promise })
  const { service, accounts, clears } = createService(client)
  await accounts.save('netease', saved)
  const loggingOut = service.logout()
  assert.deepEqual(client.calls, [{ mode: 'weapi', path: '/weapi/logout', data: {}, cookie: saved.cookie }])
  assert.deepEqual(clears, [])
  pending.reject(new Error('offline'))
  await loggingOut
  assert.deepEqual(clears, ['netease'])
  assert.equal(accounts.getCookie(), null)
})

test('a synchronous status request failure leaves the previous login intact during confirmation', async() => {
  const client = fakeClient({ check: () => response({ code: 803 }, ['MUSIC_U=scan']) })
  const { service, accounts } = createService({ ...client, weapi: offline })
  await accounts.save('netease', saved)
  const { key } = await service.createLoginQr()
  assert.deepEqual(await service.checkLoginQr(key), { code: 803, message: '', ...loggedOut })
  assert.deepEqual(accounts.getStatus(), saved)
})

test('a synchronous logout request failure still clears the saved account', async() => {
  const { service, accounts } = createService({ weapi: offline })
  await accounts.save('netease', saved)
  await service.logout()
  assert.equal(accounts.getCookie(), null)
})

const plainError = message => error => {
  assert.equal(Object.getPrototypeOf(error), Error.prototype)
  assert.equal(error.name, 'Error')
  assert.equal(error.message, message)
  assert.deepEqual(new Set(Reflect.ownKeys(error)), new Set(['stack', 'message']))
  assert.doesNotMatch(JSON.stringify(error), /MUSIC_U|secret/)
  return true
}

test('QR key failures return plain errors with platform text or the key fallback', async() => {
  for (const [key, message = 'Failed to create login QR key'] of [
    [offline],
    [() => response({ code: 200, message: '' })],
    [() => response({ code: 200, message: 'ok', data: {} })],
    [() => response({ unikey: 'invalid' }, ['MUSIC_U=secret'], 500)],
    [() => response({ code: 403, data: { msg: 'denied' } }, ['MUSIC_U=secret']), 'denied'],
  ]) {
    const { service } = createService(fakeClient({ key }))
    await assert.rejects(service.createLoginQr(), plainError(message))
  }
})

test('image generation uses the QR URL alone and maps rendering failures to the existing text', async t => {
  const render = t.mock.method(require('qrcode'), 'toDataURL', async() => { throw new Error('render failed') })
  const { service } = createService(fakeClient())
  await assert.rejects(service.createLoginQr(), plainError('Failed to create login QR image'))
  assert.deepEqual(render.mock.calls[0].arguments, ['https://music.163.com/login?codekey=key-1'])
  assert.deepEqual(await service.checkLoginQr('key-1'), expiredQr)
})

test('QR check failures are safe and retryable, including HTTP errors with an authorization body', async t => {
  const checks = [
    offline,
    () => { throw new PlatformRequestError('timeout', 'timed out') },
    () => { throw new Error('connection reset') },
    () => response({ code: 803, message: 'unauthorized' }, ['MUSIC_U=secret'], 401),
    () => response({ code: 801 }),
  ]
  const client = fakeClient({ check: () => checks.shift()() })
  const { service } = createService(client)
  const { key } = await service.createLoginQr()
  t.mock.method(client, 'eapi', offline, { times: 1 })
  await assert.rejects(service.checkLoginQr(key), plainError('Failed to check login QR status'))
  while (checks.length > 1) await assert.rejects(service.checkLoginQr(key), plainError('Failed to check login QR status'))
  assert.equal((await service.checkLoginQr(key)).code, 801)
})

test('preparation is local and overlapping recommendations exclude account and private FM requests', async() => {
  const previousLx = global.lx
  global.lx = {
    appSetting: {},
    accountRepository: { getCookie: () => saved.cookie, getStatus: () => saved },
    musicUrlAuthorization: {},
  }
  const pending = new Map()
  const states = []
  const start = name => new Promise((resolve, reject) => { pending.set(name, { resolve, reject }) })
  const client = load('src/main/modules/netease/client.ts', {
    '../platformRuntime': {},
    '@main/storage/settings/neteaseInstallId': {},
    '@common/platform-api/netease/request': { createNeteaseClient: () => ({ weapi: start }) },
  })
  const main = load('src/main/modules/netease.ts', {
    './netease/client': client,
    '@common/performance/featurePolicy': { getFeatureMode: () => 'onDemand' },
    '@main/services/optionalResources': { reportOptionalResourceState: (_feature, state) => states.push(state) },
    './netease/account': accountModule,
    './netease/userPlaylists': {},
  })
  try {
    main.prepareNeteaseRecommendation()
    assert.deepEqual(states, [{ loaded: true, restartRequired: false, error: undefined }])
    assert.equal(pending.size, 0)
    const activity = () => states.filter(state => Object.hasOwn(state, 'active')).map(state => state.active)
    assert.deepEqual(activity(), [])
    const account = main.getAccountStatus()
    assert.deepEqual(activity(), [])
    const fm = main.getPrivateFmSongs()
    assert.deepEqual(activity(), [])
    const playlists = main.getRecommendPlaylists()
    assert.deepEqual(activity(), [true])
    pending.get('/weapi/v1/discovery/recommend/resource').resolve({ status: 200, body: { code: 200 } })
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(activity(), [true])
    const failed = assert.rejects(playlists, /recommendation unavailable/)
    pending.get('/weapi/personalized/playlist').reject(new Error('recommendation unavailable'))
    await failed
    assert.deepEqual(activity(), [true, false])
    pending.get('/weapi/v1/radio/get').resolve({ status: 200, body: { code: 200 } })
    pending.get(statusPath).resolve(response({ code: 301 }))
    await fm
    assert.deepEqual(await account, savedStatus)
    assert.deepEqual(activity(), [true, false])
  } finally { global.lx = previousLx }
})
