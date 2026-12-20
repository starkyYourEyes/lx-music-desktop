const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')
const { createAdapterHarness, onlineMusic, deferred } = require('./test-utils/playback-fallback-harness')

const sdkPath = path.join(__dirname, '../src/renderer/utils/musicSdk')
const sourceInfo = loadTsModule(path.join(sdkPath, 'api-source-info.ts'))
const gdModule = loadTsModule(path.join(sdkPath, 'gdstudio.ts'), {
  '@common/utils/playbackSourceError': loadTsModule(path.join(__dirname, '../src/common/utils/playbackSourceError.ts')),
  '../request': { httpFetch: () => { throw new Error('Unexpected live HTTP request') } },
})
const createApi = (responses, now) => {
  const calls = []
  const api = gdModule.createGdStudioApi((url, options) => {
    const index = calls.length
    calls.push({ url: new URL(url), options })
    const response = responses[index] ?? responses.at(-1)
    return { promise: Promise.resolve(response), cancelHttp() {} }
  }, now)
  return { api, calls }
}
const ok = body => ({ statusCode: 200, body })
const track = { songmid: '35847388' }

test('GD is an independent built-in choice and switching it preserves imported APIs', () => {
  const builtin = sourceInfo.default.find(source => source.id === 'gdstudio')
  assert.equal(builtin.disabled, false)
  assert.deepEqual(Object.keys(builtin.supportQualitys), ['wy'])
  const originalApi = { getMusicUrl() {} }
  const store = { apiSource: { value: 'user_api_existing' }, userApi: { apis: { wy: originalApi } } }
  const appSetting = { 'common.apiSource': store.apiSource.value }
  const registry = loadTsModule(path.join(sdkPath, 'api-source.js'), {
    './api-source-info': sourceInfo,
    './gdstudio': gdModule,
    '@renderer/store': store,
    '@renderer/store/setting': { appSetting },
  })
  assert.equal(registry.apis('wy'), originalApi)
  appSetting['common.apiSource'] = 'gdstudio'
  assert.equal(registry.apis('wy'), gdModule.default)
  assert.throws(() => registry.getApiById('gdstudio', 'tx'), /not found/)
  appSetting['common.apiSource'] = 'user_api_existing'
  assert.equal(registry.apis('wy'), originalApi)
  assert.deepEqual(registry.supportQuality.gdstudio.wy, ['128k', '192k', '320k', 'flac', 'flac24bit'])
  appSetting['common.apiSourceByPlatform'] = { wy: 'gdstudio' }
  assert.equal(registry.apis('wy'), gdModule.default)
  assert.equal(appSetting['common.apiSource'], 'user_api_existing')
  appSetting['common.apiSource'] = 'gdstudio'
  appSetting['common.apiSourceByPlatform'] = { wy: 'user_api_existing' }
  assert.equal(registry.apis('wy'), originalApi)
})

test('a saved GD selection initializes without loading or replacing a custom runtime', async() => {
  const apiSource = { value: '' }
  const qualityList = { value: {} }
  const userApi = { status: false, message: 'initing' }
  const appSetting = { 'common.apiSource': 'gdstudio' }
  const selection = loadTsModule(path.join(__dirname, '../src/renderer/core/apiSource.ts'), {
    '@renderer/store': { apiSource, qualityList, userApi },
    '@renderer/store/setting': { appSetting, setApiSource() { assert.fail('Saved selection must not be rewritten') } },
    '@renderer/core/music/playback/sourceSelectors': {},
    '@renderer/utils/ipc': { ensureUserApi() { assert.fail('Built-in source must not start a custom runtime') } },
    '@renderer/utils/musicSdk/api-source': { supportQuality: { gdstudio: sourceInfo.default[0].supportQualitys } },
  })
  await selection.setUserApi('gdstudio')
  assert.equal(apiSource.value, 'gdstudio')
  assert.equal(userApi.status, true)
  assert.deepEqual(qualityList.value, sourceInfo.default[0].supportQualitys)
})

test('GD can be explicitly added as fallback without altering the primary or other fallbacks', () => {
  const settings = loadTsModule(path.join(__dirname, '../src/common/utils/playbackSourceSetting.ts'))
  const previous = {
    'common.apiSource': 'user_api_existing',
    'common.apiFallbackSources': ['user_api_backup', 'gdstudio'],
    'common.apiFallbackMode': 'serial',
  }
  assert.deepEqual(settings.reconcilePlaybackSourceRegistry(
    previous, ['gdstudio'], ['user_api_existing', 'user_api_backup'], true,
  )['common.apiFallbackSources'], ['user_api_backup', 'gdstudio'])
  assert.deepEqual(settings.changePrimaryPlaybackSource(previous, 'gdstudio'), {
    'common.apiSourceByPlatform': {},
    'common.apiSource': 'gdstudio',
    'common.apiFallbackSources': ['user_api_backup'],
    'common.apiFallbackMode': 'serial',
  })
  assert.equal(previous['common.apiSource'], 'user_api_existing')
})

test('NetEase IDs and selected quality map to the public endpoint, reporting actual quality', async() => {
  const { api, calls } = createApi([ok(JSON.stringify({ url: 'https://audio.example/song.mp3', br: 192 }))])
  const result = await api.getMusicUrl(track, '320k').promise
  assert.equal(calls[0].url.origin + calls[0].url.pathname, 'https://music-api.gdstudio.xyz/api.php')
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), {
    types: 'url', source: 'netease', id: '35847388', br: '320',
  })
  assert.equal(result.type, '192k')
  assert.equal(result.persistentCache, false)
  assert.equal(calls.length, 1)
})

test('empty URL falls back only below the requested quality', async() => {
  const { api, calls } = createApi([ok({ url: '' }), ok({ url: null }), ok({ url: 'https://audio.example/128.mp3', br: 128 })])
  assert.equal((await api.getMusicUrl(track, '320k').promise).type, '128k')
  assert.deepEqual(calls.map(call => call.url.searchParams.get('br')), ['320', '192', '128'])
})

test('lossless preferences map separately to 16-bit and 24-bit bitrate codes', async() => {
  const { api, calls } = createApi([ok({ url: 'https://audio.example/song.flac', br: 740 })])
  assert.equal((await api.getMusicUrl(track, 'flac24bit').promise).type, 'flac')
  await api.getMusicUrl(track, 'flac').promise
  assert.deepEqual(calls.map(call => call.url.searchParams.get('br')), ['999', '740'])
})

test('unsupported IDs and qualities fail before issuing HTTP requests', async() => {
  const { api, calls } = createApi([])
  for (const [info, quality] of [[{}, '320k'], [{ songmid: 'wy_123' }, '320k'], [track, 'wav'], [track, null]]) {
    await assert.rejects(api.getMusicUrl(info, quality).promise, { kind: 'unsupported' })
  }
  assert.equal(calls.length, 0)
})

test('empty results fail without returning a cacheable placeholder', async() => {
  const { api, calls } = createApi([ok({ url: '' })])
  await assert.rejects(api.getMusicUrl(track, '128k').promise, { kind: 'emptyUrl', scope: 'candidate' })
  assert.equal(calls.length, 1)
})

test('HTTP limits, outages and invalid response bodies stop quality retries', async() => {
  for (const [response, kind] of [
    [{ statusCode: 429, body: '' }, 'rateLimit'],
    [{ statusCode: 503, body: '' }, 'serverBusy'],
    [{ statusCode: 403, body: '' }, 'request'],
    [ok('<html>challenge</html>'), 'request'],
    [ok([]), 'request'],
    [ok({ detail: 'Value of source is not supported.' }), 'request'],
    [ok({ error: 'Too many requests' }), 'rateLimit'],
    [ok({ url: './gdstudio-no-url' }), 'request'],
    [ok({ url: 'javascript:alert(1)' }), 'request'],
    [ok({ url: 'https://user:password@audio.example/song' }), 'request'],
  ]) {
    const { api, calls } = createApi([response])
    await assert.rejects(api.getMusicUrl(track, 'flac24bit').promise, { kind, scope: 'source' })
    assert.equal(calls.length, 1)
  }
})

test('the shared five-minute request budget blocks the 51st call and then recovers', async() => {
  let time = 0
  const { api, calls } = createApi([ok({ url: 'https://audio.example/song.mp3', br: 128 })], () => time)
  await Promise.all(Array.from({ length: 50 }, () => api.getMusicUrl(track, '128k').promise))
  await assert.rejects(api.getMusicUrl(track, '128k').promise, { kind: 'rateLimit', scope: 'source' })
  assert.equal(calls.length, 50)
  time = 5 * 60 * 1000
  await api.getMusicUrl(track, '128k').promise
  assert.equal(calls.length, 51)
})

test('cancelling GD rejects promptly and a late empty response cannot trigger another quality', async() => {
  const gate = deferred()
  let calls = 0
  let cancellations = 0
  const api = gdModule.createGdStudioApi(() => {
    calls++
    return { promise: gate.promise, cancelHttp() { cancellations++ } }
  })
  const request = api.getMusicUrl(track, '320k')
  request.cancelHttp()
  request.cancelHttp()
  await assert.rejects(request.promise, { kind: 'cancelled' })
  gate.resolve(ok({ url: '' }))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 1)
  assert.equal(cancellations, 1)
})

test('playback cancellation/timeout invokes the built-in HTTP cancellation and ignores late success', async() => {
  for (const timeout of [false, true]) {
    const gate = deferred()
    let cancellations = 0
    const adapter = createAdapterHarness({
      builtinRequest: () => ({ promise: gate.promise, cancelHttp() { cancellations++ } }),
    })
    const controller = new AbortController()
    const pending = adapter.getMusicUrl({ apiId: 'gdstudio', musicInfo: onlineMusic, quality: '320k', signal: controller.signal })
    controller.abort(timeout ? { scope: 'source', kind: 'timeout' } : undefined)
    await assert.rejects(pending, { kind: timeout ? 'timeout' : 'cancelled' })
    gate.resolve({ url: 'https://audio.example/late.mp3', type: '320k' })
    assert.equal(cancellations, 1)
  }
})

test('GD does not request account cache authorization when it is either primary or fallback', async() => {
  let authorizations = 0
  const adapter = createAdapterHarness({
    canCacheMusicUrl: sourceInfo.isPersistentMusicUrlApi,
    getMusicUrlCacheKey: async() => { authorizations++; return 'official-cache-key' },
  })
  const request = { apiId: 'gdstudio', musicInfo: onlineMusic, quality: '320k', signal: new AbortController().signal }
  assert.equal(await adapter.authorizeMusicUrl(request), null)
  assert.equal(authorizations, 0)
  assert.equal(await adapter.authorizeMusicUrl({ ...request, apiId: 'builtin' }), 'official-cache-key')
  assert.equal(authorizations, 1)
  assert.equal(await adapter.authorizeMusicUrl({ ...request, apiId: 'user_api_existing' }), null)
})

test('strict GD requests reject empty, downgraded, or unreported quality without retrying lower bitrates', async() => {
  for (const body of [{ url: '' }, { url: 'https://audio.test/1', br: 320 }, { url: 'https://audio.test/1' }]) {
    const { api, calls } = createApi([ok(body)])
    await assert.rejects(api.getMusicUrl(track, 'flac', true).promise)
    assert.equal(calls.length, 1)
  }
  const { api } = createApi([ok({ url: 'https://audio.test/1' })])
  const result = await api.getMusicUrl(track, 'flac').promise
  assert.equal(result.type, undefined)
  assert.equal(result.resolvedQuality, 'flac')
})

test('unexpected GD bitrate values do not confirm any quality', async() => {
  for (const br of [1, 800, 128000]) {
    const { api } = createApi([ok({ url: 'https://audio.example/track', br })])
    assert.equal((await api.getMusicUrl(track, 'flac24bit').promise).type, undefined)
    await assert.rejects(api.getMusicUrl(track, 'flac24bit', true).promise)
  }
})
