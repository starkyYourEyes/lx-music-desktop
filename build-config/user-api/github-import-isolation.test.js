const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const path = require('node:path')
const test = require('node:test')
const actualZlib = require('node:zlib')
const loadTsModule = require('../../scripts/test-utils/load-ts-module')
const githubUserApi = require('../../src/common/utils/githubUserApi')

const REPOSITORY = 'pdone/lx-music-source'
const IKUN = 'Macrohard0001/lx-ikun-music-sources'
const VERSION = 'main'
const COMMIT_SHA = 'a'.repeat(40)

const validScript = name => `/*\n * @name ${name}\n * @description Test source\n * @version 1.0.0\n */\n`

const githubItem = (fileName, script, shaCharacter = 'b') => ({
  script,
  remote: {
    provider: 'github',
    repository: REPOSITORY,
    version: VERSION,
    group: fileName.replace(/\.js$/, ''),
    path: `${fileName.replace(/\.js$/, '')}/latest.js`,
    blobSha: shaCharacter.repeat(40),
    commitSha: COMMIT_SHA,
  },
})

const oldSerializedState = () => [{
  id: 'old-source',
  name: 'Old source',
  description: 'Existing local source',
  version: '1.0.0',
  allowShowUpdateAlert: false,
  script: 'old-compressed-script',
}]

const createUtilsHarness = (options = {}) => {
  let stored = oldSerializedState()
  let storeSetCount = 0
  const store = {
    get: () => structuredClone(stored),
    set(_key, value) {
      storeSetCount++
      stored = structuredClone(value)
    },
  }
  const compressionError = options.compressionError
  const zlib = {
    ...actualZlib,
    deflate(value, callback) {
      if (compressionError) {
        queueMicrotask(() => callback(compressionError))
        return
      }
      actualZlib.deflate(value, callback)
    },
  }
  const utils = loadTsModule(path.join(__dirname, '../../src/main/modules/userApi/utils.ts'), {
    './config': { userApis: [] },
    '@common/constants': { STORE_NAMES: { USER_API: 'userApi' } },
    '@main/utils/store': () => store,
    '@common/utils': { log: { error() {} } },
    '@common/utils/githubUserApi': githubUserApi,
    'node:zlib': zlib,
  })

  return {
    utils,
    getStoreSetCount: () => storeSetCount,
    getStored: () => structuredClone(stored),
  }
}

const createReplacementHarness = items => {
  const utilsHarness = createUtilsHarness()
  const runtimeActions = []
  const runtimePool = {
    async invalidate(id, kind) { runtimeActions.push(`invalidate:${id}:${kind}`) },
    async dispose(id) { runtimeActions.push(`dispose:${id}`) },
    async ensure() {},
  }
  const originalLx = global.lx
  global.lx = {
    appSetting: {
      'common.apiSource': 'old-source',
      'common.apiFallbackSources': ['old-source'],
    },
    event_app: {
      update_config(update) { Object.assign(global.lx.appSetting, update) },
      user_api_changed() {},
    },
  }
  const module = loadTsModule(path.join(__dirname, '../../src/main/modules/userApi/index.ts'), {
    '@common/utils': { log: { error() {} } },
    '@main/modules/winMain': { sendShowUpdateAlert() {}, sendStatusChange() {} },
    './main': {},
    './queue': { runUserApiTask: task => task() },
    './rendererEvent/rendererEvent': { init() {} },
    './runtimePool': {
      getUserApiRuntimePool: () => runtimePool,
      initializeUserApiRuntimePool: () => runtimePool,
    },
    './utils': utilsHarness.utils,
  })
  const previousState = {
    apiList: structuredClone(utilsHarness.utils.getUserApiState().apiList),
    scripts: new Map(utilsHarness.utils.getUserApiState().scripts),
  }
  const previousSettings = structuredClone(global.lx.appSetting)

  return {
    items,
    module,
    previousState,
    previousSettings,
    runtimeActions,
    get commitCount() { return utilsHarness.getStoreSetCount() },
    get currentState() {
      const state = utilsHarness.utils.getUserApiState()
      return {
        apiList: structuredClone(state.apiList),
        scripts: new Map(state.scripts),
      }
    },
    get currentSettings() { return structuredClone(global.lx.appSetting) },
    restore() { global.lx = originalLx },
  }
}

test('mixed GitHub batch keeps valid scripts in order and reports every invalid path', async() => {
  const { utils } = createUtilsHarness()
  const result = await utils.prepareApisFromGitHub(REPOSITORY, [
    githubItem('valid-a.js', validScript('A'), 'b'),
    githubItem('invalid-b.js', 'console.log("missing metadata")', 'c'),
    githubItem('valid-c.js', validScript('C'), 'd'),
    githubItem('invalid-d.js', '', 'e'),
  ])

  assert.deepEqual(result.state.apiList.map(api => api.name), ['A', 'C'])
  assert.deepEqual(result.skipped, [
    'invalid-b/latest.js',
    'invalid-d/latest.js',
  ])
  assert.equal(result.state.scripts.size, 2)
})

test('mixed GitHub replacement commits valid scripts and returns skipped paths', async() => {
  const harness = createReplacementHarness([
    githubItem('valid-a.js', validScript('A'), 'b'),
    githubItem('invalid-b.js', 'console.log("missing metadata")', 'c'),
    githubItem('valid-c.js', validScript('C'), 'd'),
  ])
  try {
    const result = await harness.module.replaceApisFromGitHub(REPOSITORY, harness.items)

    assert.deepEqual(result.apiList.map(api => api.name), ['Old source', 'A', 'C'])
    assert.deepEqual(result.skipped, ['invalid-b/latest.js'])
    assert.equal(harness.commitCount, 1)
    assert.deepEqual(harness.currentState.apiList.map(api => api.name), ['Old source', 'A', 'C'])
  } finally {
    harness.restore()
  }
})

test('all-invalid GitHub batch rejects before replacement commits', async() => {
  const harness = createReplacementHarness([
    githubItem('invalid-a.js', '', 'b'),
    githubItem('invalid-b.js', 'const value = 1', 'c'),
  ])
  try {
    await assert.rejects(
      () => harness.module.replaceApisFromGitHub(REPOSITORY, harness.items),
      error => error.code == 'GITHUB_INVALID_SCRIPT' &&
        error.detail.includes('invalid-a/latest.js') &&
        error.detail.includes('invalid-b/latest.js'),
    )
    assert.equal(harness.commitCount, 0)
    assert.deepEqual(harness.currentState, harness.previousState)
    assert.deepEqual(harness.currentSettings, harness.previousSettings)
    assert.deepEqual(harness.runtimeActions, [])
  } finally {
    harness.restore()
  }
})

test('compression failure still aborts the whole batch', async() => {
  const compressionError = new Error('compression failed')
  const { utils } = createUtilsHarness({ compressionError })

  await assert.rejects(
    () => utils.prepareApisFromGitHub(REPOSITORY, [
      githubItem('valid.js', validScript('A')),
    ]),
    error => error === compressionError,
  )
})

test('GitHub import copies the recognized remote fields for a versioned script', async() => {
  const { utils } = createUtilsHarness()
  const remote = {
    provider: 'github',
    repository: IKUN,
    version: 'v260724',
    group: 'v260724',
    path: 'v260724/source.JS',
    blobSha: 'a'.repeat(40),
    commitSha: COMMIT_SHA,
  }
  const input = { ...remote, extra: 'discard' }
  const { state } = await utils.prepareApisFromGitHub(IKUN, [{ script: validScript('A'), remote: input }])
  input.group = 'changed'
  assert.deepEqual(state.apiList[0].remote, remote)
})

test('GitHub import rejects malformed remote metadata before writing any sources', async() => {
  const harness = createUtilsHarness()
  const item = githubItem('fish.js', validScript('Fish'))
  for (const changes of [
    { provider: 'gitlab' },
    { provider: ['github'] },
    { provider: Object('github') },
    { provider: { [Symbol.toPrimitive]: () => 'github' } },
    { repository: [REPOSITORY] },
    { repository: Object(REPOSITORY) },
    { repository: { [Symbol.toPrimitive]: () => REPOSITORY } },
    { group: '' },
    { path: 'fish\\latest.js' },
    { blobSha: 'a'.repeat(39) },
    { commitSha: 'not-a-sha' },
  ]) {
    await assert.rejects(harness.utils.prepareApisFromGitHub(REPOSITORY, [
      { ...item, remote: { ...item.remote, ...changes } },
    ]), /Invalid GitHub user API/)
  }
  assert.equal(harness.getStoreSetCount(), 0)
})

const sha = value => createHash('sha256').update(value).digest('hex').substring(0, 16)
test('pdone ids keep the existing formula', () => {
  const { utils } = createUtilsHarness()
  assert.deepEqual(utils.createGitHubUserApiIds('pdone/lx-music-source', 'main', ['fish/latest.js']),
    ['user_api_github_' + sha('fish/latest.js')])
})
test('ikun ids ignore version and group folders', () => {
  const { utils } = createUtilsHarness()
  const [a] = utils.createGitHubUserApiIds(IKUN, 'V260817', ['V260817/推荐/a.js'])
  const [b] = utils.createGitHubUserApiIds(IKUN, 'V260901', ['V260901/其他/a.js'])
  assert.equal(a, b)
  assert.equal(a, 'user_api_github_' + sha(IKUN + '\na.js'))
})
test('release ids ignore version and group folders like ikun', () => {
  const { utils } = createUtilsHarness()
  const GUOYUE = 'guoyue2010/lxmusic-'
  const [a] = utils.createGitHubUserApiIds(GUOYUE, 'V261205', ['V261205/一般/a.js'])
  const [b] = utils.createGitHubUserApiIds(GUOYUE, 'V261208', ['V261208/优质/a.js'])
  assert.equal(a, b)
  assert.equal(a, 'user_api_github_' + sha(GUOYUE + '\na.js'))
})
test('graded rank and grade prefixes stay out of ikun ids', () => {
  const { utils } = createUtilsHarness()
  const [a] = utils.createGitHubUserApiIds(IKUN, 'V261204', ['V261204/B级/045_[B]星海音乐源_v3.2.15.js'])
  const [b] = utils.createGitHubUserApiIds(IKUN, 'V261220', ['V261220/A级/004_[A]星海音乐源_v3.2.15.js'])
  assert.equal(a, b)
  assert.equal(a, 'user_api_github_' + sha(IKUN + '\n星海音乐源_v3.2.15.js'))
  // A name that only looks numbered keeps its prefix.
  const [plain] = utils.createGitHubUserApiIds(IKUN, 'V261204', ['V261204/A级/2024_音源.js'])
  assert.equal(plain, 'user_api_github_' + sha(IKUN + '\n2024_音源.js'))
})
test('ikun duplicate file names fall back to the relative path', () => {
  const { utils } = createUtilsHarness()
  const ids = utils.createGitHubUserApiIds(IKUN, 'V260506', ['V260506/甲/a.js', 'V260506/乙/a.js', 'V260506/乙/b.js'])
  assert.deepEqual(ids, [
    'user_api_github_' + sha(IKUN + '\n甲/a.js'),
    'user_api_github_' + sha(IKUN + '\n乙/a.js'),
    'user_api_github_' + sha(IKUN + '\nb.js'),
  ])
})
