const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const test = require('node:test')
const babel = require('@babel/core')
const { parse } = require('@vue/compiler-sfc')

const PDONE = 'pdone/lx-music-source'
const IKUN = 'Macrohard0001/lx-ikun-music-sources'
const GUOYUE = 'guoyue2010/lxmusic-'
const remoteOf = (repository, group = 'g', version = 'v1') => ({ provider: 'github', repository, version, group })

const loadUserApiModal = mocks => {
  const filename = path.join(__dirname, '../../src/renderer/views/Setting/components/UserApiModal.vue')
  const source = fs.readFileSync(filename, 'utf8')
  const parsed = parse(source, { filename })
  assert.deepEqual(parsed.errors, [])
  assert(parsed.descriptor.script)
  const { code } = babel.transformSync(parsed.descriptor.script.content, {
    babelrc: false,
    configFile: false,
    filename: `${filename}.js`,
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  })
  const loadedModule = new Module(filename, module)
  loadedModule.filename = filename
  loadedModule.paths = Module._nodeModulePaths(path.dirname(filename))
  const originalLoad = Module._load
  Module._load = (request, parent, isMain) => {
    if (Object.hasOwn(mocks, request)) return mocks[request]
    return originalLoad(request, parent, isMain)
  }
  try {
    loadedModule._compile(code, filename)
  } finally {
    Module._load = originalLoad
  }
  return loadedModule.exports.default
}

const createHarness = (options = {}) => {
  const removed = { id: 'removed', name: 'Removed source' }
  const retainedList = [{ id: 'retained', name: 'Retained source' }]
  const userApi = { list: options.list ?? [removed] }
  const appSetting = {
    'common.apiSource': removed.id,
    'common.apiFallbackSources': [removed.id],
  }
  const sourceChanges = []
  const dialogs = []
  const retainedFailure = Object.assign(new Error('runtime close failed after commit'), {
    apiList: retainedList,
  })
  const replaceCalls = []
  const snapshotCalls = []
  const confirms = []
  const replaceImplementation = async(...args) => {
    replaceCalls.push(args)
    if (options.replaceResult != null) return options.replaceResult
    throw options.replaceError ?? retainedFailure
  }
  let removeImplementation = async() => retainedList
  const component = loadUserApiModal({
    '@renderer/utils/ipc': {
      importUserApi() {},
      removeUserApi: (...args) => removeImplementation(...args),
      replaceUserApisFromGitHub: replaceImplementation,
      showSelectDialog() {},
      setAllowShowUserApiUpdateAlert() {},
    },
    '@renderer/utils/githubUserApi': {
      getGitHubUserApiSnapshot: async repository => {
        snapshotCalls.push(repository)
        return { repository, version: 'v1', files: [{}], commitSha: '1234567890' }
      },
      downloadGitHubUserApiSnapshot: async() => [],
    },
    '@common/utils/githubUserApi': require('../../src/common/utils/githubUserApi'),
    '@common/utils/nodejs': { readFile() {} },
    '@common/utils/electron': { openUrl() {} },
    '@renderer/utils/musicSdk/api-source-info': {
      __esModule: true,
      default: [{ id: 'builtin', disabled: false }],
    },
    '@renderer/store': { userApi },
    '@renderer/store/setting': {
      appSetting,
      setApiSource: id => {
        sourceChanges.push(id)
        appSetting['common.apiSource'] = id
      },
    },
    '@common/utils/vueTools': {
      computed: callback => callback,
      ref: value => ({ value }),
    },
    '@renderer/plugins/Dialog': { dialog: message => { dialogs.push(message) } },
    '@common/projectIdentity': { PROJECT_IDENTITY: { repositoryUrl: 'https://example.test' } },
    './UserApiOnlineImportModal.vue': {},
  })
  const vm = {
    modelValue: true,
    githubAction: '',
    githubStatus: '',
    githubViewGeneration: 1,
    apiList: userApi.list,
    $dialog: { confirm: async params => { confirms.push(params); return true } },
    $t: (key, params = {}) => ({ key, params }),
  }
  Object.defineProperty(vm, 'apiSections', { get: () => component.computed.apiSections.call(vm) })
  vm.formatRepoStatus = (...args) => component.methods.formatRepoStatus.call(vm, ...args)
  vm.isGitHubViewCurrent = (...args) => component.methods.isGitHubViewCurrent.call(vm, ...args)
  vm.formatGitHubError = (...args) => component.methods.formatGitHubError.call(vm, ...args)
  vm.reconcileApiList = (...args) => component.methods.reconcileApiList.call(vm, ...args)
  vm.formatSkippedGitHubScripts = (...args) => component.methods.formatSkippedGitHubScripts.call(vm, ...args)

  return {
    appSetting,
    component,
    confirms,
    dialogs,
    replaceCalls,
    snapshotCalls,
    removed,
    retainedFailure,
    retainedList,
    sourceChanges,
    userApi,
    vm,
    setRemoveImplementation(value) { removeImplementation = value },
  }
}

test('retained GitHub failure publishes its committed list and replaces a removed selected source', async() => {
  const harness = createHarness()
  await harness.component.methods.handleGitHubImport.call(harness.vm, PDONE)

  assert.equal(harness.userApi.list, harness.retainedList)
  assert.deepEqual(harness.sourceChanges, ['builtin'])
  assert.equal(harness.appSetting['common.apiSource'], 'builtin')
  assert.deepEqual(harness.dialogs, [{
    key: 'user_api__github_error_generic',
    params: { message: 'runtime close failed after commit' },
  }])
})

test('delete modal applies the committed callback list before surfacing cleanup failure', async() => {
  const harness = createHarness()
  harness.setRemoveImplementation(async(_ids, onCommittedList) => {
    onCommittedList(harness.retainedList)
    throw harness.retainedFailure
  })

  await assert.rejects(
    () => harness.component.methods.handleRemove.call(harness.vm, harness.removed),
    error => error === harness.retainedFailure,
  )
  assert.equal(harness.userApi.list, harness.retainedList)
  assert.deepEqual(harness.sourceChanges, ['builtin'])
})

test('mixed GitHub import reconciles valid sources and shows one skipped summary', async() => {
  const validList = [{ id: 'valid', name: 'Valid source', remote: remoteOf(PDONE) }]
  const harness = createHarness({
    replaceResult: {
      apiList: validList,
      skipped: ['v260813/group/bad-a.js', 'v260813/group/bad-b.js'],
    },
  })

  await harness.component.methods.handleGitHubImport.call(harness.vm, PDONE)

  assert.equal(harness.userApi.list, validList)
  assert.deepEqual(harness.vm.githubStatus, {
    key: 'user_api__github_repo_status',
    params: {
      repo: 'pdone',
      message: { key: 'user_api__github_import_success', params: { version: 'v1', count: 1 } },
    },
  })
  assert.deepEqual(harness.dialogs, [{
    key: 'user_api__github_skipped_invalid_scripts',
    params: {
      count: 2,
      paths: 'v260813/group/bad-a.js\nv260813/group/bad-b.js',
    },
  }])
})

test('skipped summary bounds untrusted remote paths', () => {
  const harness = createHarness()
  const paths = Array.from({ length: 25 }, (_, index) =>
    `v260813/group/${index}-${'x'.repeat(200)}\nsecret`,
  )

  const formatted = harness.component.methods.formatSkippedGitHubScripts.call(harness.vm, paths)

  assert.equal(formatted.split('\n').length, 20)
  assert.ok(formatted.length <= 2_000)
  assert.doesNotMatch(formatted, /secret/)
})

test('all-invalid GitHub failure keeps the current list and shows only the error dialog', async() => {
  const error = Object.assign(new Error('invalid scripts'), {
    code: 'GITHUB_INVALID_SCRIPT',
    detail: 'v260813/group/bad.js',
  })
  const harness = createHarness({ replaceError: error })
  const previous = harness.userApi.list

  await harness.component.methods.handleGitHubImport.call(harness.vm, PDONE)

  assert.equal(harness.userApi.list, previous)
  assert.deepEqual(harness.dialogs, [{
    key: 'user_api__github_error_invalid_script',
    params: { message: 'v260813/group/bad.js' },
  }])
})

const mixedList = () => [
  { id: 'p1', name: 'P1', remote: remoteOf(PDONE, 'changqing', '') },
  { id: 'k1', name: 'K1', remote: remoteOf(IKUN, 'rec', 'V260817') },
  { id: 'l1', name: 'L1' },
]

test('sections list every repository even when empty, then local', () => {
  const harness = createHarness({ list: [{ id: 'l1', name: 'L1' }] })
  const sections = harness.vm.apiSections
  assert.deepEqual(sections.map(section => section.key), [`repo:${PDONE}`, `repo:${IKUN}`, `repo:${GUOYUE}`, 'local:'])
  assert.deepEqual(sections[0].apis, [])
  assert.deepEqual(sections[1].apis, [])
  assert.deepEqual(sections[2].apis, [])
  assert.equal(sections[3].repo, null)
  assert.equal(sections[3].apis.length, 1)
  assert.deepEqual(sections[3].groups.map(group => [group.key, group.name, group.apis]), [['local:', '', sections[3].apis]])
})

test('sections carry version and group keys scoped by repository', () => {
  const harness = createHarness({ list: mixedList() })
  const [pdone, ikun] = harness.vm.apiSections
  assert.equal(pdone.version, '')
  assert.equal(ikun.version, 'V260817')
  assert.deepEqual(pdone.groups.map(group => group.key), [`group:${PDONE}:changqing`])
  assert.deepEqual(ikun.groups.map(group => group.key), [`group:${IKUN}:rec`])
})

test('import confirm counts only the target repository', async() => {
  const harness = createHarness({ list: mixedList(), replaceResult: { apiList: mixedList(), skipped: [] } })
  await harness.component.methods.handleGitHubImport.call(harness.vm, PDONE)
  assert.deepEqual(harness.confirms[0].message, {
    key: 'user_api__github_import_confirm',
    params: { repo: 'pdone', localCount: 1, version: 'v1', remoteCount: 1 },
  })
  assert.equal(harness.replaceCalls[0][0], PDONE)
  assert.deepEqual(harness.snapshotCalls, [PDONE])
})

test('selected source in another repository survives an update', async() => {
  const harness = createHarness({ list: mixedList(), replaceResult: { apiList: mixedList(), skipped: [] } })
  harness.appSetting['common.apiSource'] = 'k1'
  await harness.component.methods.handleGitHubImport.call(harness.vm, PDONE)
  assert.deepEqual(harness.sourceChanges, [])
  assert.equal(harness.appSetting['common.apiSource'], 'k1')
})

test('selected source removed by its repository update falls back', async() => {
  const harness = createHarness({
    list: mixedList(),
    replaceResult: { apiList: mixedList().filter(api => api.id != 'p1'), skipped: [] },
  })
  harness.appSetting['common.apiSource'] = 'p1'
  await harness.component.methods.handleGitHubImport.call(harness.vm, PDONE)
  assert.deepEqual(harness.sourceChanges, ['builtin'])
})

test('status line is prefixed with the repository label', async() => {
  const harness = createHarness()
  await harness.component.methods.handleGitHubTest.call(harness.vm, IKUN)
  assert.deepEqual(harness.vm.githubStatus, {
    key: 'user_api__github_repo_status',
    params: {
      repo: 'ikun',
      message: {
        key: 'user_api__github_test_success',
        params: { version: 'v1', count: 1, commit: '1234567' },
      },
    },
  })
})

test('a running action blocks the other repository', async() => {
  const harness = createHarness()
  harness.vm.githubAction = `import:${PDONE}`
  await harness.component.methods.handleGitHubTest.call(harness.vm, IKUN)
  assert.deepEqual(harness.snapshotCalls, [])
  assert.equal(harness.vm.githubAction, `import:${PDONE}`)
})
