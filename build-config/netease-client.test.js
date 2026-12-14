const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const load = (file, mocks) => loadTsModule(path.resolve(__dirname, '../src', file), mocks)
const { PlatformRequestError } = load('common/platform-api/errors.ts')
const installKey = 'netease.installId'

const createSettings = saved => {
  let snapshot = { setting: { version: '3.0.0', [installKey]: saved } }
  let writes = 0
  const store = {
    get: key => snapshot[key],
    async updateDurable(update) {
      writes++
      await Promise.resolve()
      snapshot = update(structuredClone(snapshot))
    },
  }
  const restart = () => load('main/storage/settings/neteaseInstallId.ts', {
    '@common/constants': { STORE_NAMES: { APP_SETTINGS: 'config_v2' } },
    '@main/utils/store': name => {
      assert.equal(name, 'config_v2')
      return store
    },
  })
  return { store, restart, writes: () => writes }
}

test('install id is lazy, saved once for concurrent callers and reused after restart', async() => {
  const settings = createSettings()
  const { getNeteaseInstallId } = settings.restart()
  assert.equal(settings.writes(), 0)
  const [id, other] = await Promise.all([getNeteaseInstallId(), getNeteaseInstallId()])
  assert.ok(/^[a-f0-9]{32}$/.test(id))
  assert.ok(id === other && id === settings.store.get('setting')[installKey])
  assert.equal(settings.store.get('setting').version, '3.0.0')
  assert.ok(await getNeteaseInstallId() === id)
  assert.ok(await settings.restart().getNeteaseInstallId() === id)
  assert.equal(settings.writes(), 1)
})

test('install id replaces invalid persisted values and retries a failed save', async() => {
  for (const invalid of ['a'.repeat(31), 'G'.repeat(32), 'A'.repeat(32), ['0'.repeat(32)]]) {
    const settings = createSettings(invalid)
    const { getNeteaseInstallId } = settings.restart()
    const save = settings.store.updateDurable
    settings.store.updateDurable = async() => { throw new Error('write failed') }
    await assert.rejects(getNeteaseInstallId(), /write failed/)
    settings.store.updateDurable = save
    const id = await getNeteaseInstallId()
    assert.ok(typeof id == 'string' && /^[a-f0-9]{32}$/.test(id))
    assert.ok(settings.store.get('setting')[installKey] === id)
    assert.equal(settings.writes(), 1)
  }
})

const runtime = load('common/platform-api/runtime.ts')
const loadClient = (mocks = {}) => load('main/modules/netease/client.ts', {
  get '../platformRuntime'() {
    return load('main/modules/platformRuntime.ts', { '@common/platform-api/runtime': runtime })
  },
  '@common/platform-api/runtime': runtime,
  '@main/storage/settings/neteaseInstallId': { getNeteaseInstallId: async() => 'a'.repeat(32) },
  ...mocks,
})

test('client configures the runtime and derives the same device on each use', async() => {
  const settings = createSettings()
  let options
  const transport = {}
  const client = loadClient({
    '@main/storage/settings/neteaseInstallId': settings.restart(),
    '@common/platform-api/netease/request': { createNeteaseClient(value) { options = value; return transport } },
  })
  assert.equal(client.neteaseClient, transport)
  assert.equal(options.timeoutMs, 15000)
  assert.equal(client.NETEASE_LONG_TIMEOUT_MS, 60000)
  assert.equal(settings.writes(), 0)
  const device = await options.getDevice()
  const { deriveNeteaseDevice } = load('common/platform-api/netease/device.ts', { '../runtime': runtime })
  assert.deepEqual(device, deriveNeteaseDevice(settings.store.get('setting')[installKey]))
  assert.deepEqual(await options.getDevice(), device)
  assert.equal(settings.writes(), 1)
})

test('the real request helpers send only derived device values to the mocked transport', async t => {
  const requests = []
  t.mock.method(global, 'fetch', async(url, options) => {
    requests.push({ url, ...options })
    return Response.json({ code: 200 })
  })
  const { neteaseClient } = loadClient()
  await neteaseClient.weapi('/weapi/test', {})
  await neteaseClient.eapi('/api/test', {})
  assert.equal(requests.length, 2)
  assert.ok(!JSON.stringify(requests).includes('a'.repeat(32)))
  assert.ok(requests[0].headers.Cookie.includes('_ntes_nuid='))
  assert.ok(requests[1].headers.Cookie.includes('deviceId='))
})

const checkError = (error, message) => {
  assert.ok(error instanceof Error)
  assert.equal(error.name, 'Error')
  assert.equal(error.message, message)
  assert.ok(!('cause' in error))
  assert.deepEqual(new Set(Reflect.ownKeys(error)), new Set(['stack', 'message']))
  assert.deepEqual(Object.keys(error), [])
  assert.equal(JSON.stringify(error), '{}')
  return true
}

test('HTTP failures use platform text even when the body code is successful', () => {
  const { assertNeteaseResponse } = loadClient()
  for (const [status, body, message] of [
    [502, { code: 200, message: 'one', msg: 'two' }, 'one'],
    [403, { message: null, msg: 'second' }, 'second'],
    [502, { msg: 'two' }, 'two'],
    [199, { data: { message: 'three' } }, 'three'],
    [300, { data: { msg: 'four' } }, 'four'],
    [502, { message: '', msg: 'ignored' }, 'fallback'],
    [502, 'bad gateway', 'fallback'],
    [502, null, 'fallback'],
    [NaN, { code: 200 }, 'fallback'],
  ]) {
    assert.throws(() => assertNeteaseResponse({ status, body }, 'fallback'), error => checkError(error, message))
  }
})

test('2xx responses use the shared loose and strict code checks', () => {
  const { assertNeteaseResponse } = loadClient()
  const check = (body, requireCode, status = 200) => assertNeteaseResponse({ status, body }, 'fallback', { requireCode })
  check({ code: 200 }, true)
  check({ code: '200' }, true, 299)
  check({})
  for (const body of [{}, 'text', { code: null }, { code: 403, message: '' }]) {
    assert.throws(() => check(body, true), error => checkError(error, 'fallback'))
  }
  assert.throws(() => check({ code: 403, data: { msg: 'denied' } }), error => checkError(error, 'denied'))
})

test('toNeteaseError returns plain errors without request fields for shared, ordinary and unknown failures', () => {
  const { toNeteaseError } = loadClient()
  const fields = { cookie: ['fixture'], setCookie: ['fixture'], body: {} }
  for (const [error, message] of [
    [new PlatformRequestError('response', 'internal', { platformMessage: 'denied' }), 'denied'],
    [new PlatformRequestError('response', 'internal', { platformMessage: '' }), 'fallback'],
    [new PlatformRequestError('response', 'internal'), 'fallback'],
    [new PlatformRequestError('network', 'internal'), 'fallback'],
    [new PlatformRequestError('timeout', 'internal'), 'fallback'],
    [Object.assign(new Error('x'), fields), 'x'],
    [{ ...fields, body: { message: 'untrusted' } }, 'fallback'],
    [null, 'fallback'],
  ]) checkError(toNeteaseError(error, 'fallback'), message)
})

test('callNetease forwards successful results and normalizes rejected promises and synchronous throws', async() => {
  const { callNetease } = loadClient()
  const response = { status: 200, body: {} }
  assert.equal(await callNetease('fallback', async() => response), response)
  await assert.rejects(callNetease('fallback', async() => {
    throw new PlatformRequestError('timeout', 'internal')
  }), error => checkError(error, 'fallback'))
  await assert.rejects(callNetease('fallback', () => {
    throw new PlatformRequestError('response', 'internal', { platformMessage: 'denied' })
  }), error => checkError(error, 'denied'))
})
