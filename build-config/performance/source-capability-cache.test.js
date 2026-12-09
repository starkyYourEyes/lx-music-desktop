const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const load = require('../../scripts/test-utils/load-ts-module')

const root = path.join(__dirname, '../..')

const loadAdapterModule = () => {
  const knownCapabilities = load(path.join(root, 'src/renderer/core/music/playback/knownCapabilities.ts'))
  const module = load(path.join(root, 'src/renderer/core/music/playback/sourceAdapter.ts'), {
    '@common/constants': { QUALITYS: ['flac24bit', 'flac', '320k', '128k'] },
    '@common/utils/playbackSourceError': load(path.join(root, 'src/common/utils/playbackSourceError.ts')),
    '@common/utils/tools': load(path.join(root, 'src/common/utils/tools.ts')),
    '@renderer/utils/ipc': {},
    '@renderer/utils/message': { requestMsg: {} },
    '@renderer/utils/musicSdk/api-source': {},
    './knownCapabilities': knownCapabilities,
    '../utils': { getMusicUrlCacheKey: async() => null },
  })
  return { module, knownCapabilities }
}

const sources = { wy: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } }

const createDeps = (knownCapabilities, ensured) => ({
  isCustomApi: apiId => apiId.startsWith('user_api'),
  ensureUserApi: async apiId => {
    ensured.push(apiId)
    return { ok: true, value: { apiId, status: true, apiInfo: { sources } } }
  },
  getKnownCapabilities: knownCapabilities.getKnownSourceCapabilities,
  rememberCapabilities: knownCapabilities.rememberSourceCapabilities,
  requestUserApi: async() => { throw new Error('unused') },
  cancelUserApi() {},
  acquireRuntime() {},
  releaseRuntime() {},
  getBuiltinCapabilities: () => undefined,
  getBuiltinApi: () => ({ getMusicUrl() {} }),
  getMusicUrlCacheKey: async() => null,
  serverBusyMessages: new Set(),
})

const createAdapter = (module, knownCapabilities, ensured) => module.createPlaybackSourceAdapter(createDeps(knownCapabilities, ensured))

test('a custom source starts its runtime once to declare capabilities, later sessions reuse them', async() => {
  const { module, knownCapabilities } = loadAdapterModule()
  const ensured = []
  const adapter = createAdapter(module, knownCapabilities, ensured)
  const signal = new AbortController().signal
  assert.deepEqual(await adapter.getCapabilities('user_api_a', signal), { sources })
  assert.deepEqual(await adapter.getCapabilities('user_api_a', signal), { sources })
  assert.deepEqual(ensured, ['user_api_a'], 'known capabilities must not start the runtime again')
})

test('forgotten capabilities (script changed or removed) start the runtime again', async() => {
  const { module, knownCapabilities } = loadAdapterModule()
  const ensured = []
  const adapter = createAdapter(module, knownCapabilities, ensured)
  const signal = new AbortController().signal
  await adapter.getCapabilities('user_api_a', signal)
  knownCapabilities.forgetSourceCapabilities('user_api_a')
  await adapter.getCapabilities('user_api_a', signal)
  assert.deepEqual(ensured, ['user_api_a', 'user_api_a'])
})

test('failed initialization is not remembered', async() => {
  const { module, knownCapabilities } = loadAdapterModule()
  const adapter = module.createPlaybackSourceAdapter({
    ...createDeps(knownCapabilities, []),
    ensureUserApi: async() => ({ ok: false, error: { message: 'init failed' } }),
  })
  await assert.rejects(adapter.getCapabilities('user_api_b', new AbortController().signal))
  assert.equal(knownCapabilities.getKnownSourceCapabilities('user_api_b'), undefined)
})
