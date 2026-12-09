const assert = require('node:assert')
const { createHash } = require('node:crypto')
const path = require('node:path')
const actualZlib = require('node:zlib')
const loadTsModule = require('./test-utils/load-ts-module')
const githubUserApi = require('../src/common/utils/githubUserApi')
const { createPoolHarness } = require('../build-config/test-utils/playback-fallback-harness')

const REPOSITORY = 'pdone/lx-music-source'
const IKUN = 'Macrohard0001/lx-ikun-music-sources'
const IKUN_VERSION = 'V260817'
const VERSION = 'main'
const RECOMMENDED_GROUP = 'fish'
const COMMIT_SHA = 'b'.repeat(40)

const validScript = name => `/*\n * @name ${name}\n * @description Test source\n * @version 1.0.0\n */\n`

const makeRemote = (overrides = {}) => ({
  provider: 'github',
  repository: REPOSITORY,
  version: VERSION,
  group: RECOMMENDED_GROUP,
  path: `${RECOMMENDED_GROUP}/latest.js`,
  blobSha: 'a'.repeat(40),
  commitSha: COMMIT_SHA,
  ...overrides,
})

const makeInput = () => [
  {
    script: validScript('Source A'),
    remote: makeRemote(),
  },
  {
    script: validScript('Source B'),
    remote: makeRemote({
      group: 'online',
      path: 'online/latest.js',
      blobSha: 'c'.repeat(40),
    }),
  },
]

const createDeferred = () => {
  let resolveDeferred
  let rejectDeferred
  const promise = new Promise((resolve, reject) => {
    resolveDeferred = resolve
    rejectDeferred = reject
  })
  return { promise, resolve: resolveDeferred, reject: rejectDeferred }
}

const waitForAsyncTurn = () => new Promise(resolve => setImmediate(resolve))

const createRuntimeHarness = (options = {}) => {
  const actions = []
  const logErrors = []
  const committedApiIds = []
  const configUpdates = []
  let storeCommits = 0
  let changeEvents = 0
  let replacementCall = 0
  let stateReads = 0
  let syncCall = 0
  let commitCall = 0
  const stableApi = {
    id: 'stable-id',
  }
  const replacementSteps = options.replacementSteps ?? [[stableApi]]
  const syncSteps = options.syncSteps ?? []
  const commitSteps = options.commitSteps ?? []
  let currentState = {
    apiList: options.initialApis ?? [stableApi],
    scripts: new Map((options.initialApis ?? [stableApi]).map(api => [
      api.id,
      options.initialScripts?.[api.id] ?? `script:${api.id}:old`,
    ])),
  }
  let taskQueue = Promise.resolve()
  const rawMerge = options.mergeReal
    ? createHarness().userApiUtils.mergeGitHubUserApiState
    : null

  const runStep = async(step) => {
    if (step instanceof Error) throw step
    return typeof step === 'function' ? step() : step
  }
  const runUserApiTask = async(task) => {
    const result = taskQueue.then(task)
    taskQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
  const commitState = (state) => {
    const step = commitSteps[commitCall++]
    if (step instanceof Error) throw step
    if (typeof step === 'function') step()
    currentState = state
    storeCommits++
    committedApiIds.push(currentState.apiList.map(api => api.id))
    return currentState.apiList
  }
  const prepareReplacement = async() => {
    actions.push('replace')
    const step = replacementSteps[replacementCall++]
    const apiList = await runStep(step)
    const scriptOverrides = options.replacementScripts?.[replacementCall - 1] ?? {}
    return {
      apiList,
      scripts: new Map(apiList.map(api => [
        api.id,
        scriptOverrides[api.id] ?? currentState.scripts.get(api.id) ?? `script:${api.id}:new`,
      ])),
    }
  }

  const runtimePool = options.runtimePool ?? {
    async ensure(id) {
      actions.push(`ensure:${id}`)
      await runStep(options.ensureSteps?.shift())
    },
    async invalidate(id, kind) {
      actions.push(`invalidate:${id}:${kind}`)
      await runStep(options.invalidateSteps?.shift())
    },
    async dispose(id, disposeOptions) {
      actions.push(`dispose:${id}:${disposeOptions.clearSession}`)
      await runStep(options.disposeSteps?.shift())
    },
  }

  global.lx = {
    appSetting: {
      'common.apiFallbackSources': options.fallbackSources ?? [],
      'common.apiSource': '',
    },
    event_app: {
      update_config(update) {
        configUpdates.push(update)
      },
      user_api_changed() {},
    },
  }

  const runtime = loadTsModule(
    path.join(__dirname, '../src/main/modules/userApi/index.ts'),
    {
      './main': {},
      './queue': { runUserApiTask },
      './utils': {
        getUserApis: () => currentState.apiList,
        getUserApiState: () => {
          stateReads++
          return currentState
        },
        async importApi() {},
        removeApi(ids) {
          actions.push('remove:' + ids.join(','))
          for (let index = currentState.apiList.length - 1; index >= 0; index--) {
            if (!ids.includes(currentState.apiList[index].id)) continue
            currentState.scripts.delete(currentState.apiList[index].id)
            currentState.apiList.splice(index, 1)
          }
        },
        setAllowShowUpdateAlert() {},
        mergeGitHubUserApiState: options.mergeReal
          ? (previous, repository, imported) => rawMerge(previous, repository, imported)
          : (_previous, _repository, imported) => imported,
        prepareApisFromGitHub: async() => ({ state: await prepareReplacement(), skipped: [] }),
        commitUserApiState: commitState,
        notifyUserApiChanged() {
          changeEvents++
        },
        async prepareUserApisFromSync(data) {
          actions.push('sync')
          const step = syncSteps[syncCall++] ?? data.apis
          const apiList = await runStep(step)
          return {
            apiList,
            scripts: new Map(apiList.map(api => [
              api.id,
              currentState.scripts.get(api.id) ?? `script:${api.id}:sync`,
            ])),
          }
        },
        async getUserApiSyncData() {},
        async replaceApisFromGitHub() {
          const state = await prepareReplacement()
          const apiList = commitState(state)
          changeEvents++
          return apiList
        },
      },
      './rendererEvent/rendererEvent': {
        setAllowShowUpdateAlert() {},
        init() {},
      },
      './runtimePool': {
        getUserApiRuntimePool: () => runtimePool,
        initializeUserApiRuntimePool: () => runtimePool,
      },
      '@main/modules/winMain': { sendUserApiListChange() {} },
      '@common/utils': {
        log: {
          error(...args) {
            logErrors.push(args)
          },
        },
      },
    },
  )

  return {
    runtime,
    actions,
    logErrors,
    getStoreCommits: () => storeCommits,
    getChangeEvents: () => changeEvents,
    getCommittedApiIds: () => committedApiIds,
    getConfigUpdates: () => configUpdates,
    getStateReads: () => stateReads,
    getCurrentApiList: () => currentState.apiList,
    getCurrentState: () => currentState,
  }
}

const createDirectDeleteIpcHarness = userApiRuntime => {
  const removeEventName = 'remove_user_api'
  const createIpcNames = values => new Proxy(values, {
    get(target, property) {
      return Reflect.has(target, property) ? Reflect.get(target, property) : String(property)
    },
  })
  const winMainEventNames = createIpcNames({ remove_user_api: removeEventName })
  const emptyEventNames = createIpcNames({})
  const hotKeyGroup = new Proxy({}, {
    get(_target, property) {
      return { name: String(property), action: String(property) }
    },
  })
  const registeredHandlers = new Map()
  const mainRuntimePool = {
    async releaseOwner() {},
    getStatus() {},
    request() {},
    async ensure() {},
    cancel() {},
    acquireLease() {},
    async releaseLease() {},
  }
  const mainRuntime = loadTsModule(
    path.join(__dirname, '../src/main/modules/winMain/rendererEvent/userApi.ts'),
    {
      '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: winMainEventNames },
      '@common/mainIpc': {
        mainHandle(name, handler) {
          registeredHandlers.set(name, handler)
        },
        mainOn() {},
      },
      '@common/utils': { log: { error() {} } },
      '@main/modules/userApi': userApiRuntime,
      '@main/modules/userApi/ipcValidation': loadTsModule(path.join(path.join(__dirname, '..'), 'src/main/modules/userApi/ipcValidation.ts')),
      '@main/modules/userApi/runtimeError': { normalizeRuntimeFailure: error => error },
      '@main/modules/userApi/runtimePool': { getUserApiRuntimePool: () => mainRuntimePool },
      '@main/modules/winMain/main': { sendEvent() {} },
    },
  )
  mainRuntime.default()
  const removeHandler = registeredHandlers.get(removeEventName)
  assert.strictEqual(typeof removeHandler, 'function')

  return loadTsModule(
    path.join(__dirname, '../src/renderer/utils/ipc.ts'),
    {
      '@common/utils': { log: { error() {} } },
      '@common/storage/cache': { STORAGE_CACHE_GENERATION_EVENT: 'cache-generation' },
      './storageState': {},
      './shutdown': {},
      '@common/rendererIpc': {
        rendererSend() {},
        async rendererInvoke(name, params) {
          const handler = registeredHandlers.get(name)
          assert.strictEqual(typeof handler, 'function')
          return structuredClone(await handler({ params }))
        },
        rendererOn() {},
        rendererOff() {},
      },
      '@common/ipcNames': {
        HOTKEY_RENDERER_EVENT_NAME: emptyEventNames,
        WIN_MAIN_RENDERER_EVENT_NAME: winMainEventNames,
        CMMON_EVENT_NAME: emptyEventNames,
      },
      '@common/utils/vueTools': {
        markRaw: value => value,
        toRaw: value => value,
      },
      '@common/hotKey': {
        __esModule: true,
        HOTKEY_PLAYER: hotKeyGroup,
        HOTKEY_COMMON: hotKeyGroup,
        HOTKEY_DESKTOP_LYRIC: hotKeyGroup,
      },
      '@common/constants': {
        APP_EVENT_NAMES: { winMainName: 'main', winLyricName: 'lyric' },
        DATA_KEYS: {},
        DEFAULT_SETTING: {},
      },
    },
  )
}

const oldSerialized = () => [{
  id: 'user_api_old',
  name: 'Old source',
  description: 'Existing local source',
  version: '1.0.0',
  allowShowUpdateAlert: false,
  script: 'old-compressed-script',
}]

const createHarness = (options = {}) => {
  const {
    failStore = false,
    failCompression = false,
    defaultUserApis = [],
    createHashImpl = createHash,
    eventError,
    onDeflate,
  } = options
  const initialStored = Object.prototype.hasOwnProperty.call(options, 'initialStored')
    ? options.initialStored
    : []
  let stored = structuredClone(initialStored)
  const storeSets = []
  let changeEvents = 0
  let deflateCalls = 0
  const logErrors = []
  const store = {
    get(key) {
      assert.strictEqual(key, 'userApis')
      return stored
    },
    set(key, value) {
      assert.strictEqual(key, 'userApis')
      storeSets.push(value)
      if (failStore) throw new Error('simulated store failure')
      stored = value
    },
  }
  const zlib = {
    ...actualZlib,
    deflate(value, callback) {
      deflateCalls++
      if (onDeflate) onDeflate(deflateCalls)
      if (failCompression) {
        callback(new Error('simulated compression failure'))
        return
      }
      actualZlib.deflate(value, callback)
    },
  }

  global.lx = {
    event_app: {
      user_api_changed() {
        changeEvents++
        if (eventError) throw eventError
      },
    },
  }

  const rawUserApiUtils = loadTsModule(
    path.join(__dirname, '../src/main/modules/userApi/utils.ts'),
    {
      './config': { userApis: defaultUserApis },
      '@common/constants': { STORE_NAMES: { USER_API: 'userApi' } },
      '@main/utils/store': () => store,
      '@common/utils/userApiSync': {
        assertUserApiSyncData() {},
        createUserApiSyncData() {},
      },
      '@common/utils': { log: { error: (...args) => logErrors.push(args) } },
      '@common/utils/githubUserApi': githubUserApi,
      'node:zlib': zlib,
      'node:crypto': { createHash: createHashImpl },
    },
  )
  const userApiUtils = {
    ...rawUserApiUtils,
    async replaceApisFromGitHub(repository, items) {
      const { state: imported } = await rawUserApiUtils.prepareApisFromGitHub(repository, items)
      const state = rawUserApiUtils.mergeGitHubUserApiState(
        rawUserApiUtils.getUserApiState(),
        repository,
        imported,
      )
      const apiList = rawUserApiUtils.commitUserApiState(state)
      rawUserApiUtils.notifyUserApiChanged()
      return apiList
    },
  }


  return {
    userApiUtils,
    storeSets,
    getStored: () => stored,
    getChangeEvents: () => changeEvents,
    getDeflateCalls: () => deflateCalls,
    logErrors,
  }
}

const assertAtomicFailure = async(label, mutate, options = {}) => {
  const harness = createHarness({
    initialStored: oldSerialized(),
    failStore: options.failStore,
    failCompression: options.failCompression,
  })
  const beforeApis = structuredClone(harness.userApiUtils.getUserApis())
  const beforeStored = structuredClone(harness.getStored())
  const input = makeInput()
  mutate(input)

  await assert.rejects(
    () => harness.userApiUtils.replaceApisFromGitHub(REPOSITORY, input),
    options.expectedError,
    label,
  )
  assert.deepStrictEqual(harness.userApiUtils.getUserApis(), beforeApis, `${label}: memory changed`)
  assert.deepStrictEqual(harness.getStored(), beforeStored, `${label}: store changed`)
  assert.strictEqual(harness.getChangeEvents(), 0, `${label}: change event emitted`)
  assert.strictEqual(
    harness.storeSets.length,
    options.expectedStoreAttempts ?? 0,
    `${label}: unexpected store writes`,
  )
  if (options.expectedDeflateCalls != null) {
    assert.strictEqual(
      harness.getDeflateCalls(),
      options.expectedDeflateCalls,
      `${label}: unexpected compression calls`,
    )
  }
}


const sha16 = value => createHash('sha256').update(value).digest('hex').substring(0, 16)

const makeIkunInput = (files = ['推荐/new-a.js', '其他/new-b.js']) => files.map((file, index) => ({
  script: validScript(`Ikun ${file}`),
  remote: makeRemote({
    repository: IKUN,
    version: IKUN_VERSION,
    group: file.split('/')[0],
    path: `${IKUN_VERSION}/${file}`,
    blobSha: String(index + 1).repeat(40),
    commitSha: 'e'.repeat(40),
  }),
}))

const PDONE_OLD_ID = 'user_api_github_' + sha16('old-pdone/latest.js')
const IKUN_OLD_ID = 'user_api_github_' + sha16(IKUN + '\nold-ikun.js')
const mixedSerialized = () => [
  { ...oldSerialized()[0] },
  {
    id: PDONE_OLD_ID,
    name: 'Old pdone',
    description: 'pdone source',
    version: '1.0.0',
    allowShowUpdateAlert: true,
    script: 'pdone-compressed-script',
    remote: makeRemote({ group: 'old-pdone', path: 'old-pdone/latest.js' }),
  },
  {
    id: IKUN_OLD_ID,
    name: 'Old ikun',
    description: 'ikun source',
    version: '1.0.0',
    allowShowUpdateAlert: true,
    script: 'ikun-compressed-script',
    remote: makeRemote({
      repository: IKUN,
      version: 'V260724',
      group: 'online',
      path: 'V260724/online/old-ikun.js',
      commitSha: 'f'.repeat(40),
    }),
  },
]

const originalLx = global.lx

const completionTimeout = setTimeout(() => { console.error('GitHub replacement test did not complete'); process.exit(1) }, 15000)
;(async() => {
  try {
    const harness = createHarness()
    const input = makeInput()
    const next = await harness.userApiUtils.replaceApisFromGitHub(REPOSITORY, input)

    assert.strictEqual(next.length, 2)
    assert.match(next[0].id, /^user_api_github_[0-9a-f]{16}$/)
    assert.strictEqual(
      next[0].id,
      'user_api_github_' + createHash('sha256')
        .update(input[0].remote.path)
        .digest('hex')
        .substring(0, 16),
    )
    assert.strictEqual(harness.storeSets.length, 1)
    assert.strictEqual(harness.getChangeEvents(), 1)
    assert.deepStrictEqual(next[0].remote, input[0].remote)
    assert.notStrictEqual(next[0].remote, input[0].remote)

    const firstId = next[0].id
    const repeated = await harness.userApiUtils.replaceApisFromGitHub(REPOSITORY, makeInput())
    assert.strictEqual(repeated[0].id, firstId)
    assert.strictEqual(harness.storeSets.length, 2)
    assert.strictEqual(harness.getChangeEvents(), 2)

    const aliasHarness = createHarness()
    const aliasResult = await aliasHarness.userApiUtils.replaceApisFromGitHub(REPOSITORY, makeInput())
    const persistedBeforeMutation = structuredClone(aliasHarness.getStored())
    aliasResult[0].remote.group = 'mutated-in-memory'
    assert.deepStrictEqual(
      aliasHarness.getStored(),
      persistedBeforeMutation,
    )
    assert.strictEqual(aliasHarness.storeSets.length, 1)

    const persistedRemoteApis = oldSerialized()
    persistedRemoteApis[0].remote = makeRemote()
    const coldLoadAliasHarness = createHarness({ initialStored: persistedRemoteApis })
    const coldStoredBeforeMutation = structuredClone(coldLoadAliasHarness.getStored())
    const coldLoadedApis = coldLoadAliasHarness.userApiUtils.getUserApis()
    coldLoadedApis[0].remote.group = 'mutated-after-cold-load'
    assert.deepStrictEqual(
      coldLoadAliasHarness.getStored(),
      coldStoredBeforeMutation,
    )
    assert.strictEqual(coldLoadAliasHarness.storeSets.length, 0)
    assert.strictEqual(coldLoadAliasHarness.getChangeEvents(), 0)

    const invalidScriptPath = 'online/latest.js'
    const partialHarness = createHarness()
    const partialInput = makeInput()
    partialInput[1].script = 'console.log("missing metadata header")'
    const prepared = await partialHarness.userApiUtils.prepareApisFromGitHub(REPOSITORY, partialInput)
    assert.deepStrictEqual(prepared.skipped, [invalidScriptPath])
    assert.strictEqual(prepared.state.apiList.length, 1)
    assert.strictEqual(prepared.state.apiList[0].remote.path, partialInput[0].remote.path)
    assert.strictEqual(partialHarness.storeSets.length, 0, 'preparation must not persist before commit')
    const validOnly = await partialHarness.userApiUtils.replaceApisFromGitHub(REPOSITORY, partialInput)
    assert.strictEqual(validOnly.length, 1)
    assert.strictEqual(partialHarness.getStored().length, 1)
    assert.strictEqual(partialHarness.getDeflateCalls(), 2)
    await assertAtomicFailure('duplicate path', inputItems => {
      inputItems[1].remote.path = inputItems[0].remote.path
    }, { expectedDeflateCalls: 0 })

    const legacyStored = oldSerialized()
    delete legacyStored[0].version
    legacyStored[0].script = validScript('Legacy source')
    const coldLegacyHarness = createHarness({ initialStored: legacyStored })
    const invalidLegacyInput = makeInput()
    invalidLegacyInput[0].remote.repository = 'someone/another-repository'
    await assert.rejects(
      () => coldLegacyHarness.userApiUtils.replaceApisFromGitHub(REPOSITORY, invalidLegacyInput),
      undefined,
      'cold legacy invalid batch',
    )
    assert.strictEqual(coldLegacyHarness.storeSets.length, 0)
    assert.deepStrictEqual(coldLegacyHarness.getStored(), legacyStored)
    assert.strictEqual(coldLegacyHarness.getChangeEvents(), 0)

    const defaults = oldSerialized()
    const coldDefaultHarness = createHarness({
      initialStored: undefined,
      defaultUserApis: defaults,
    })
    const invalidDefaultInput = makeInput()
    invalidDefaultInput[1].remote.path = invalidDefaultInput[0].remote.path
    await assert.rejects(
      () => coldDefaultHarness.userApiUtils.replaceApisFromGitHub(REPOSITORY, invalidDefaultInput),
      undefined,
      'cold default invalid batch',
    )
    assert.strictEqual(coldDefaultHarness.storeSets.length, 0)
    assert.strictEqual(coldDefaultHarness.getStored(), undefined)
    assert.strictEqual(coldDefaultHarness.getChangeEvents(), 0)
    await assertAtomicFailure('wrong repository', inputItems => {
      inputItems[0].remote.repository = 'someone/another-repository'
    }, { expectedDeflateCalls: 0 })
    for (const invalidPath of ['fish/1.9.0.js', 'fish/archive/latest.js', '.github/latest.js', 'latest.js', '../latest.js']) {
      await assertAtomicFailure(`non-source path: ${invalidPath}`, inputItems => {
        inputItems[0].remote.path = invalidPath
        inputItems[0].remote.group = invalidPath.split('/')[0]
      }, { expectedDeflateCalls: 0 })
    }
    await assertAtomicFailure('oversized script', inputItems => {
      inputItems[0].script = 'x'.repeat(githubUserApi.GITHUB_USER_API_LIMITS.maxScriptBytes + 1)
    }, { expectedDeflateCalls: 0 })
    await assertAtomicFailure('inconsistent version', inputItems => {
      inputItems[1].remote.version = 'v260725'
      inputItems[1].remote.path = 'v260725/online/b.js'
    }, { expectedDeflateCalls: 0 })
    await assertAtomicFailure('inconsistent commit', inputItems => {
      inputItems[1].remote.commitSha = 'd'.repeat(40)
    }, { expectedDeflateCalls: 0 })
    await assertAtomicFailure('invalid path', inputItems => {
      inputItems[0].remote.path = `${RECOMMENDED_GROUP}/not-javascript.txt`
    }, { expectedDeflateCalls: 0 })
    await assertAtomicFailure('invalid group', inputItems => {
      inputItems[0].remote.group = 'online'
    }, { expectedDeflateCalls: 0 })
    await assertAtomicFailure('malformed Unicode path and group', inputItems => {
      const malformedGroup = 'group-\ud800'
      inputItems[0].remote.group = malformedGroup
      inputItems[0].remote.path = `${malformedGroup}/latest.js`
    }, { expectedDeflateCalls: 0 })

    const astralGroup = 'music-\ud83c\udfb5'
    const astralHarness = createHarness()
    const astralInput = [{
      script: validScript('Astral source'),
      remote: makeRemote({
        group: astralGroup,
        path: `${astralGroup}/latest.js`,
      }),
    }]
    const astralResult = await astralHarness.userApiUtils.replaceApisFromGitHub(REPOSITORY, astralInput)
    assert.strictEqual(astralResult.length, 1)
    assert.strictEqual(astralHarness.storeSets.length, 1)
    assert.strictEqual(astralHarness.getChangeEvents(), 1)
    const collisionHarness = createHarness({
      createHashImpl() {
        return {
          update() {
            return this
          },
          digest() {
            return '0'.repeat(64)
          },
        }
      },
    })
    await assert.rejects(
      () => collisionHarness.userApiUtils.replaceApisFromGitHub(REPOSITORY, makeInput()),
      /duplicate GitHub user API ID/,
    )
    assert.strictEqual(collisionHarness.storeSets.length, 0)
    assert.strictEqual(collisionHarness.getChangeEvents(), 0)
    assert.strictEqual(collisionHarness.getDeflateCalls(), 0)


    const notificationError = new Error('simulated notification failure')
    const eventFailureHarness = createHarness({ eventError: notificationError })
    const eventFailureResult = await eventFailureHarness.userApiUtils
      .replaceApisFromGitHub(REPOSITORY, makeInput())
    assert.strictEqual(eventFailureResult.length, 2)
    assert.deepStrictEqual(
      eventFailureHarness.userApiUtils.getUserApis(),
      eventFailureResult,
    )
    assert.strictEqual(eventFailureHarness.getStored().length, 2)
    assert.strictEqual(eventFailureHarness.storeSets.length, 1)
    assert.strictEqual(eventFailureHarness.getChangeEvents(), 1)
    assert.strictEqual(eventFailureHarness.logErrors.length, 1)

    await assertAtomicFailure('inherited item fields', inputItems => {
      inputItems[0] = Object.create(inputItems[0])
    }, { expectedDeflateCalls: 0 })
    await assertAtomicFailure('inherited remote fields', inputItems => {
      inputItems[0].remote = Object.create(inputItems[0].remote)
    }, { expectedDeflateCalls: 0 })

    let getterReads = 0
    await assertAtomicFailure('getter-backed remote field', inputItems => {
      const remote = { ...inputItems[0].remote }
      Object.defineProperty(remote, 'path', {
        enumerable: true,
        get() {
          getterReads++
          return `${RECOMMENDED_GROUP}/latest.js`
        },
      })
      inputItems[0].remote = remote
    }, { expectedDeflateCalls: 0 })
    assert.strictEqual(getterReads, 0)
    let symbolGetterReads = 0
    await assertAtomicFailure('symbol accessor item', inputItems => {
      Object.defineProperty(inputItems[0], Symbol('item'), {
        enumerable: true,
        get() {
          symbolGetterReads++
          return 'hidden'
        },
      })
    }, { expectedDeflateCalls: 0 })
    await assertAtomicFailure('symbol accessor remote', inputItems => {
      Object.defineProperty(inputItems[0].remote, Symbol('remote'), {
        enumerable: true,
        get() {
          symbolGetterReads++
          return 'hidden'
        },
      })
    }, { expectedDeflateCalls: 0 })
    assert.strictEqual(symbolGetterReads, 0)

    let mutableInput
    const snapshotHarness = createHarness({
      onDeflate(call) {
        if (call != 1) return
        mutableInput[1].script = 'invalid after validation'
        mutableInput[1].remote.group = 'mutated'
        mutableInput[1].remote.path = 'mutated/latest.js'
      },
    })
    mutableInput = makeInput()
    const originalSecondItem = structuredClone(mutableInput[1])
    const snapshotResult = await snapshotHarness.userApiUtils
      .replaceApisFromGitHub(REPOSITORY, mutableInput)
    assert.strictEqual(snapshotResult.length, 2)
    assert.strictEqual(snapshotResult[1].name, 'Source B')
    assert.deepStrictEqual(snapshotResult[1].remote, originalSecondItem.remote)
    assert.deepStrictEqual(
      snapshotHarness.getStored()[1].remote,
      originalSecondItem.remote,
    )
    assert.strictEqual(snapshotHarness.storeSets.length, 1)
    assert.strictEqual(snapshotHarness.getChangeEvents(), 1)

    await assertAtomicFailure('invalid SHA', inputItems => {
      inputItems[0].remote.blobSha = 'not-a-sha'
    }, { expectedDeflateCalls: 0 })
    await assertAtomicFailure('compression failure', () => {}, {
      failCompression: true,
      expectedDeflateCalls: 1,
    })
    await assertAtomicFailure('store failure', () => {}, {
      failStore: true,
      expectedStoreAttempts: 1,
      expectedDeflateCalls: 2,
    })
    const retainedRuntime = createRuntimeHarness()
    const retainedList = await retainedRuntime.runtime.replaceApisFromGitHub(REPOSITORY, makeInput())
    assert.deepStrictEqual(retainedList, { apiList: [{ id: 'stable-id' }], skipped: [] })
    assert.deepStrictEqual(retainedRuntime.actions, ['replace'])

    const changedRuntime = createRuntimeHarness({
      replacementScripts: [{ 'stable-id': 'script:stable-id:changed' }],
    })
    await changedRuntime.runtime.replaceApisFromGitHub(REPOSITORY, makeInput())
    assert.deepStrictEqual(changedRuntime.actions, [
      'replace',
      'invalidate:stable-id:sourceChanged',
    ])

    const removedRuntime = createRuntimeHarness({ replacementSteps: [[]] })
    const removedList = await removedRuntime.runtime.replaceApisFromGitHub(REPOSITORY, makeInput())
    assert.deepStrictEqual(removedList, { apiList: [], skipped: [] })
    assert.deepStrictEqual(removedRuntime.actions, [
      'replace',
      'dispose:stable-id:true',
    ])

    const commitError = new Error('simulated commit failure')
    const failedRuntime = createRuntimeHarness({
      replacementScripts: [{ 'stable-id': 'script:stable-id:changed' }],
      commitSteps: [commitError],
    })
    await assert.rejects(
      () => failedRuntime.runtime.replaceApisFromGitHub(REPOSITORY, makeInput()),
      commitError,
    )
    assert.deepStrictEqual(failedRuntime.actions, ['replace'])
    assert.deepStrictEqual(await failedRuntime.runtime.getApiList(), [{ id: 'stable-id' }])

    const githubLifecycleError = new Error('simulated GitHub invalidation failure')
    const githubPreviousApis = [
      { id: 'changed-id', name: 'Changed before failure' },
      { id: 'untouched-id', name: 'Untouched before failure' },
    ]
    const githubRollbackRuntime = createRuntimeHarness({
      initialApis: githubPreviousApis,
      initialScripts: {
        'changed-id': 'script:changed-id:old',
        'untouched-id': 'script:untouched-id:old',
      },
      replacementSteps: [[
        { id: 'changed-id', name: 'Changed after commit' },
        { id: 'untouched-id', name: 'Untouched after commit' },
      ]],
      replacementScripts: [{
        'changed-id': 'script:changed-id:new',
        'untouched-id': 'script:untouched-id:old',
      }],
      invalidateSteps: [githubLifecycleError],
    })
    await assert.rejects(
      () => githubRollbackRuntime.runtime.replaceApisFromGitHub(REPOSITORY, makeInput()),
      error => {
        assert.strictEqual(error, githubLifecycleError)
        return true
      },
    )
    assert.deepStrictEqual(githubRollbackRuntime.getCurrentState(), {
      apiList: githubPreviousApis,
      scripts: new Map([
        ['changed-id', 'script:changed-id:old'],
        ['untouched-id', 'script:untouched-id:old'],
      ]),
    })
    assert.deepStrictEqual(githubRollbackRuntime.actions, [
      'replace',
      'invalidate:changed-id:sourceChanged',
    ])
    assert.deepStrictEqual(githubRollbackRuntime.getCommittedApiIds(), [
      ['changed-id', 'untouched-id'],
      ['changed-id', 'untouched-id'],
    ])
    assert.strictEqual(githubRollbackRuntime.getChangeEvents(), 0)
    assert.deepStrictEqual(githubRollbackRuntime.getConfigUpdates(), [])

    const syncLifecycleError = new Error('simulated sync disposal failure')
    const syncPreviousApis = [
      { id: 'removed-id', name: 'Removed before failure' },
      { id: 'untouched-id', name: 'Untouched before failure' },
    ]
    const syncRollbackRuntime = createRuntimeHarness({
      initialApis: syncPreviousApis,
      initialScripts: {
        'removed-id': 'script:removed-id:old',
        'untouched-id': 'script:untouched-id:old',
      },
      fallbackSources: ['removed-id', 'untouched-id'],
      syncSteps: [[{ id: 'untouched-id', name: 'Untouched after commit' }]],
      disposeSteps: [syncLifecycleError],
    })
    await assert.rejects(
      () => syncRollbackRuntime.runtime.overwriteUserApisFromSync({ apis: [] }),
      error => {
        assert.strictEqual(error, syncLifecycleError)
        return true
      },
    )
    assert.deepStrictEqual(syncRollbackRuntime.getCurrentState(), {
      apiList: syncPreviousApis,
      scripts: new Map([
        ['removed-id', 'script:removed-id:old'],
        ['untouched-id', 'script:untouched-id:old'],
      ]),
    })
    assert.deepStrictEqual(syncRollbackRuntime.actions, [
      'sync',
      'dispose:removed-id:true',
    ])
    assert.strictEqual(syncRollbackRuntime.getChangeEvents(), 0)
    assert.deepStrictEqual(syncRollbackRuntime.getConfigUpdates(), [])

    const deleteLifecycleError = new Error('simulated direct deletion disposal failure')
    const deletePreviousApis = [
      { id: 'removed-id', name: 'Removed before failure' },
      { id: 'untouched-id', name: 'Untouched before failure' },
    ]
    const deleteRollbackRuntime = createRuntimeHarness({
      initialApis: deletePreviousApis,
      initialScripts: {
        'removed-id': 'script:removed-id:old',
        'untouched-id': 'script:untouched-id:old',
      },
      fallbackSources: ['removed-id', 'untouched-id'],
      disposeSteps: [deleteLifecycleError],
    })
    await assert.rejects(
      () => deleteRollbackRuntime.runtime.removeApi(['removed-id']),
      error => {
        assert.strictEqual(error, deleteLifecycleError)
        return true
      },
    )
    assert.deepStrictEqual(deleteRollbackRuntime.getCurrentState(), {
      apiList: deletePreviousApis,
      scripts: new Map([
        ['removed-id', 'script:removed-id:old'],
        ['untouched-id', 'script:untouched-id:old'],
      ]),
    })
    assert.deepStrictEqual(deleteRollbackRuntime.actions, [
      'dispose:removed-id:true',
    ])
    assert.strictEqual(deleteRollbackRuntime.getChangeEvents(), 0)
    assert.deepStrictEqual(deleteRollbackRuntime.getConfigUpdates(), [])

    const syncRollbackCommitError = new Error('simulated sync rollback commit failure')
    const syncSecondaryLifecycleError = new Error('simulated sync lifecycle failure')
    const syncRetainedApis = [{
      id: 'untouched-id',
      name: 'Sync retained source',
      remote: makeRemote(),
    }]
    const expectedSyncFailureApiList = structuredClone(syncRetainedApis)
    const syncSecondaryFailureRuntime = createRuntimeHarness({
      initialApis: [
        { id: 'removed-id', name: 'Removed before sync failure' },
        { id: 'untouched-id', name: 'Untouched before sync failure' },
      ],
      initialScripts: {
        'removed-id': 'script:removed-id:old',
        'untouched-id': 'script:untouched-id:old',
      },
      fallbackSources: ['removed-id', 'untouched-id'],
      syncSteps: [syncRetainedApis],
      disposeSteps: [syncSecondaryLifecycleError],
      commitSteps: [undefined, syncRollbackCommitError],
    })
    await assert.rejects(
      () => syncSecondaryFailureRuntime.runtime.overwriteUserApisFromSync({ apis: [] }),
      error => {
        assert.strictEqual(error, syncSecondaryLifecycleError)
        return true
      },
    )
    assert.deepStrictEqual(syncSecondaryFailureRuntime.getCurrentState(), {
      apiList: syncRetainedApis,
      scripts: new Map([['untouched-id', 'script:untouched-id:old']]),
    })
    assert.deepStrictEqual(syncSecondaryFailureRuntime.actions, [
      'sync',
      'dispose:removed-id:true',
    ])
    assert.deepStrictEqual(syncSecondaryFailureRuntime.getConfigUpdates(), [{
      'common.apiFallbackSources': ['untouched-id'],
    }])
    assert.strictEqual(syncSecondaryFailureRuntime.getChangeEvents(), 1)
    assert.strictEqual(syncSecondaryFailureRuntime.getStoreCommits(), 1)
    assert.strictEqual(syncSecondaryFailureRuntime.logErrors.length, 1)
    const syncReadsBeforeRecovery = syncSecondaryFailureRuntime.getStateReads()
    assert.deepStrictEqual(
      await syncSecondaryFailureRuntime.runtime.removeApi(['missing-id']),
      syncRetainedApis,
    )
    assert.strictEqual(
      syncSecondaryFailureRuntime.getStateReads(),
      syncReadsBeforeRecovery + 1,
    )
    const activeSyncList = syncSecondaryFailureRuntime.getCurrentApiList()
    activeSyncList[0].name = 'Mutated retained sync source'
    activeSyncList[0].remote.group = 'mutated-sync-group'
    activeSyncList.push({ id: 'added-after-sync-failure' })
    assert.deepStrictEqual(
      syncSecondaryFailureRuntime.runtime
        .takeReplacementFailureApiList(syncSecondaryLifecycleError),
      expectedSyncFailureApiList,
    )
    assert.strictEqual(
      syncSecondaryFailureRuntime.runtime
        .takeReplacementFailureApiList(syncSecondaryLifecycleError),
      undefined,
    )

    const deleteRollbackCommitError = new Error('simulated deletion rollback commit failure')
    const deleteSecondaryLifecycleError = new Error('simulated deletion lifecycle failure')
    const deleteRetainedApi = {
      id: 'untouched-id',
      name: 'Deletion retained source',
      remote: makeRemote(),
    }
    const expectedDeleteFailureApiList = structuredClone([deleteRetainedApi])
    const deleteSecondaryFailureRuntime = createRuntimeHarness({
      initialApis: [
        { id: 'removed-id', name: 'Removed before deletion failure' },
        deleteRetainedApi,
      ],
      initialScripts: {
        'removed-id': 'script:removed-id:old',
        'untouched-id': 'script:untouched-id:old',
      },
      fallbackSources: ['removed-id', 'untouched-id'],
      disposeSteps: [deleteSecondaryLifecycleError],
      commitSteps: [undefined, deleteRollbackCommitError],
    })
    await assert.rejects(
      () => deleteSecondaryFailureRuntime.runtime.removeApi(['removed-id']),
      error => {
        assert.strictEqual(error, deleteSecondaryLifecycleError)
        return true
      },
    )
    assert.deepStrictEqual(deleteSecondaryFailureRuntime.getCurrentState(), {
      apiList: [deleteRetainedApi],
      scripts: new Map([['untouched-id', 'script:untouched-id:old']]),
    })
    assert.deepStrictEqual(deleteSecondaryFailureRuntime.actions, [
      'dispose:removed-id:true',
    ])
    assert.deepStrictEqual(deleteSecondaryFailureRuntime.getConfigUpdates(), [{
      'common.apiFallbackSources': ['untouched-id'],
    }])
    assert.strictEqual(deleteSecondaryFailureRuntime.getChangeEvents(), 1)
    assert.strictEqual(deleteSecondaryFailureRuntime.getStoreCommits(), 1)
    assert.strictEqual(deleteSecondaryFailureRuntime.logErrors.length, 1)
    const deleteReadsBeforeRecovery = deleteSecondaryFailureRuntime.getStateReads()
    assert.deepStrictEqual(
      await deleteSecondaryFailureRuntime.runtime.removeApi(['missing-id']),
      [deleteRetainedApi],
    )
    assert.strictEqual(
      deleteSecondaryFailureRuntime.getStateReads(),
      deleteReadsBeforeRecovery + 1,
    )
    const activeDeleteList = deleteSecondaryFailureRuntime.getCurrentApiList()
    activeDeleteList[0].name = 'Mutated retained deletion source'
    activeDeleteList[0].remote.group = 'mutated-delete-group'
    activeDeleteList.push({ id: 'added-after-delete-failure' })
    assert.deepStrictEqual(
      deleteSecondaryFailureRuntime.runtime
        .takeReplacementFailureApiList(deleteSecondaryLifecycleError),
      expectedDeleteFailureApiList,
    )
    assert.strictEqual(
      deleteSecondaryFailureRuntime.runtime
        .takeReplacementFailureApiList(deleteSecondaryLifecycleError),
      undefined,
    )

    const primitiveDeleteLifecycleError = 'primitive deletion lifecycle failure'
    const primitiveRetainedApi = {
      id: 'untouched-id',
      name: 'Primitive retained source',
      description: 'Forward state retained after rollback failure',
      allowShowUpdateAlert: false,
    }
    const primitiveDeleteRuntime = createRuntimeHarness({
      initialApis: [
        {
          id: 'removed-id',
          name: 'Removed before primitive failure',
          description: 'Removed source',
          allowShowUpdateAlert: false,
        },
        primitiveRetainedApi,
      ],
      initialScripts: {
        'removed-id': 'script:removed-id:old',
        'untouched-id': 'script:untouched-id:old',
      },
      fallbackSources: ['removed-id', 'untouched-id'],
      disposeSteps: [() => { throw primitiveDeleteLifecycleError }],
      commitSteps: [
        undefined,
        new Error('simulated primitive deletion rollback commit failure'),
      ],
    })
    const directDeleteIpc = createDirectDeleteIpcHarness(primitiveDeleteRuntime.runtime)
    const primitiveDeleteEvents = []
    await assert.rejects(
      () => directDeleteIpc.removeUserApi(['removed-id'], apiList => {
        primitiveDeleteEvents.push({ type: 'published', apiList })
      }),
      error => {
        primitiveDeleteEvents.push({ type: 'rejected', error })
        assert(error instanceof Error)
        assert.strictEqual(error.message, 'User API removal failed')
        assert.deepStrictEqual(error.apiList, [primitiveRetainedApi])
        return true
      },
    )
    assert.deepStrictEqual(
      primitiveDeleteEvents.map(event => event.type),
      ['published', 'rejected'],
    )
    assert.deepStrictEqual(primitiveDeleteEvents[0].apiList, [primitiveRetainedApi])
    assert.deepStrictEqual(primitiveDeleteRuntime.getCurrentState(), {
      apiList: [primitiveRetainedApi],
      scripts: new Map([['untouched-id', 'script:untouched-id:old']]),
    })

    const sharedPrimitiveLifecycleError = 'shared primitive deletion failure'
    const samePrimitiveRuntime = createRuntimeHarness({
      initialApis: [
        { id: 'first-id', name: 'First source' },
        { id: 'second-id', name: 'Second source' },
        { id: 'retained-id', name: 'Retained source' },
      ],
      initialScripts: {
        'first-id': 'script:first-id:old',
        'second-id': 'script:second-id:old',
        'retained-id': 'script:retained-id:old',
      },
      disposeSteps: [
        () => { throw sharedPrimitiveLifecycleError },
        () => { throw sharedPrimitiveLifecycleError },
      ],
      commitSteps: [
        undefined,
        new Error('simulated first rollback commit failure'),
        undefined,
        new Error('simulated second rollback commit failure'),
      ],
    })
    const firstCarrier = samePrimitiveRuntime.runtime.createReplacementFailureApiListCarrier()
    const secondCarrier = samePrimitiveRuntime.runtime.createReplacementFailureApiListCarrier()
    const samePrimitiveResults = await Promise.allSettled([
      samePrimitiveRuntime.runtime.removeApi(['first-id'], firstCarrier),
      samePrimitiveRuntime.runtime.removeApi(['second-id'], secondCarrier),
    ])
    assert.strictEqual(samePrimitiveResults[0].status, 'rejected')
    assert.strictEqual(samePrimitiveResults[0].reason, sharedPrimitiveLifecycleError)
    assert.strictEqual(samePrimitiveResults[1].status, 'rejected')
    assert.strictEqual(samePrimitiveResults[1].reason, sharedPrimitiveLifecycleError)
    assert.deepStrictEqual(
      samePrimitiveRuntime.runtime.takeReplacementFailureApiList(firstCarrier),
      [
        { id: 'second-id', name: 'Second source' },
        { id: 'retained-id', name: 'Retained source' },
      ],
    )
    assert.deepStrictEqual(
      samePrimitiveRuntime.runtime.takeReplacementFailureApiList(secondCarrier),
      [{ id: 'retained-id', name: 'Retained source' }],
    )
    assert.strictEqual(
      samePrimitiveRuntime.runtime.takeReplacementFailureApiList(firstCarrier),
      undefined,
    )
    assert.strictEqual(
      samePrimitiveRuntime.runtime.takeReplacementFailureApiList(secondCarrier),
      undefined,
    )

    const lifecycleGate = createDeferred()
    const serializedLifecycleError = new Error('simulated deferred lifecycle failure')
    const lifecycleSerializedRuntime = createRuntimeHarness({
      replacementSteps: [[{ id: 'stable-id' }]],
      replacementScripts: [{ 'stable-id': 'script:stable-id:new' }],
      invalidateSteps: [() => lifecycleGate.promise],
      syncSteps: [[{ id: 'sync-id' }]],
    })
    const lifecycleFirstWrite = lifecycleSerializedRuntime.runtime
      .replaceApisFromGitHub(REPOSITORY, makeInput())
    const lifecycleFirstRejected = assert.rejects(lifecycleFirstWrite, error => {
      assert.strictEqual(error, serializedLifecycleError)
      return true
    })
    await waitForAsyncTurn()
    const lifecycleSecondWrite = lifecycleSerializedRuntime.runtime
      .overwriteUserApisFromSync({ apis: [] })
    await waitForAsyncTurn()
    assert.deepStrictEqual(lifecycleSerializedRuntime.actions, [
      'replace',
      'invalidate:stable-id:sourceChanged',
    ])
    assert.deepStrictEqual(lifecycleSerializedRuntime.getCommittedApiIds(), [['stable-id']])
    lifecycleGate.reject(serializedLifecycleError)
    await Promise.all([lifecycleFirstRejected, lifecycleSecondWrite])
    assert.deepStrictEqual(lifecycleSerializedRuntime.getCommittedApiIds(), [
      ['stable-id'],
      ['stable-id'],
      ['sync-id'],
    ])
    assert.deepStrictEqual(await lifecycleSerializedRuntime.runtime.getApiList(), [{ id: 'sync-id' }])

    const secondLifecycleGate = createDeferred()
    const firstParallelLifecycleError = new Error('simulated first parallel lifecycle failure')
    const parallelLifecycleRuntime = createRuntimeHarness({
      initialApis: [{ id: 'first-id' }, { id: 'second-id' }, { id: 'untouched-id' }],
      replacementSteps: [[
        { id: 'first-id' },
        { id: 'second-id' },
        { id: 'untouched-id' },
      ]],
      replacementScripts: [{
        'first-id': 'script:first-id:new',
        'second-id': 'script:second-id:new',
        'untouched-id': 'script:untouched-id:old',
      }],
      invalidateSteps: [firstParallelLifecycleError, () => secondLifecycleGate.promise],
      syncSteps: [[{ id: 'sync-after-settlement' }]],
    })
    const parallelFirstWrite = parallelLifecycleRuntime.runtime
      .replaceApisFromGitHub(REPOSITORY, makeInput())
    const parallelFirstRejected = assert.rejects(parallelFirstWrite, error => {
      assert.strictEqual(error, firstParallelLifecycleError)
      return true
    })
    await waitForAsyncTurn()
    const parallelSecondWrite = parallelLifecycleRuntime.runtime
      .overwriteUserApisFromSync({ apis: [] })
    await waitForAsyncTurn()
    assert.deepStrictEqual(parallelLifecycleRuntime.actions, [
      'replace',
      'invalidate:first-id:sourceChanged',
      'invalidate:second-id:sourceChanged',
    ])
    assert.deepStrictEqual(parallelLifecycleRuntime.getCommittedApiIds(), [
      ['first-id', 'second-id', 'untouched-id'],
    ])
    secondLifecycleGate.resolve()
    await Promise.all([parallelFirstRejected, parallelSecondWrite])
    assert.deepStrictEqual(parallelLifecycleRuntime.getCommittedApiIds(), [
      ['first-id', 'second-id', 'untouched-id'],
      ['first-id', 'second-id', 'untouched-id'],
      ['sync-after-settlement'],
    ])

    const compensationError = new Error('simulated lifecycle compensation commit failure')
    const compensationLifecycleError = new Error('simulated lifecycle failure before compensation')
    const forwardApiList = [{
      id: 'stable-id',
      name: 'Forward committed source',
      remote: makeRemote(),
    }]
    const expectedFailureApiList = structuredClone(forwardApiList)
    const compensationFailureRuntime = createRuntimeHarness({
      replacementSteps: [forwardApiList],
      replacementScripts: [{ 'stable-id': 'script:stable-id:new' }],
      invalidateSteps: [compensationLifecycleError],
      commitSteps: [undefined, compensationError],
    })
    await assert.rejects(
      () => compensationFailureRuntime.runtime.replaceApisFromGitHub(REPOSITORY, makeInput()),
      error => {
        assert.strictEqual(error, compensationLifecycleError)
        return true
      },
    )
    assert.deepStrictEqual(compensationFailureRuntime.getCurrentState(), {
      apiList: forwardApiList,
      scripts: new Map([['stable-id', 'script:stable-id:new']]),
    })
    const activeForwardList = compensationFailureRuntime.getCurrentApiList()
    activeForwardList[0].name = 'Mutated active source'
    activeForwardList[0].remote.group = 'mutated-active-group'
    activeForwardList.push({ id: 'added-after-failure' })
    assert.deepStrictEqual(
      compensationFailureRuntime.runtime
        .takeReplacementFailureApiList(compensationLifecycleError),
      expectedFailureApiList,
    )
    assert.strictEqual(
      compensationFailureRuntime.runtime
        .takeReplacementFailureApiList(compensationLifecycleError),
      undefined,
    )
    assert.strictEqual(compensationFailureRuntime.getChangeEvents(), 1)
    assert.strictEqual(compensationFailureRuntime.logErrors.length, 1)

    const directRemoveRuntime = createRuntimeHarness()
    const removedAfterDirectDelete = await directRemoveRuntime.runtime.removeApi(['stable-id'])
    assert.deepStrictEqual(removedAfterDirectDelete, [])
    assert.deepStrictEqual(directRemoveRuntime.actions, [
      'dispose:stable-id:true',
    ])
    assert.strictEqual(directRemoveRuntime.getChangeEvents(), 1)

    const removalCreationGate = createDeferred()
    const removalPool = createPoolHarness({
      autoInit: false,
      createGate: removalCreationGate.promise,
      disposeFailures: [['a', 1]],
      initialConfiguredIds: ['a'],
    })
    const removalEnsureError = removalPool.pool.ensure('a').then(
      () => null,
      error => error,
    )
    await removalPool.waitForCreateCall('a')
    const creationRemovalRuntime = createRuntimeHarness({
      initialApis: [{ id: 'a' }],
      initialScripts: { a: 'script:a:old' },
      runtimePool: removalPool.pool,
    })
    const removingDuringCreation = creationRemovalRuntime.runtime.removeApi(['a'])
    removalCreationGate.resolve()
    await assert.rejects(removingDuringCreation, /dispose a failed/)
    await removalEnsureError
    assert.deepStrictEqual(creationRemovalRuntime.getCurrentState(), {
      apiList: [{ id: 'a' }],
      scripts: new Map([['a', 'script:a:old']]),
    })
    await assert.rejects(() => removalPool.pool.ensure('a'), /dispose a failed/)
    await removalPool.pool.dispose('a', { clearSession: true })
    const removalRecovery = removalPool.pool.ensure('a')
    await removalPool.waitForRuntimeCreated('a', 2)
    await removalPool.init('a', { sources: {} })
    assert.strictEqual((await removalRecovery).id, 'a')
    assert.strictEqual(removalPool.pool.getStatus('a').status, true)

    const invalidationCreationGate = createDeferred()
    const invalidationPool = createPoolHarness({
      autoInit: false,
      createGate: invalidationCreationGate.promise,
      disposeFailures: [['a', 1]],
      initialConfiguredIds: ['a'],
    })
    const invalidationEnsureError = invalidationPool.pool.ensure('a').then(
      () => null,
      error => error,
    )
    await invalidationPool.waitForCreateCall('a')
    const creationInvalidationRuntime = createRuntimeHarness({
      initialApis: [{ id: 'a' }],
      initialScripts: { a: 'script:a:old' },
      replacementSteps: [[{ id: 'a' }]],
      replacementScripts: [{ a: 'script:a:new' }],
      runtimePool: invalidationPool.pool,
    })
    const invalidatingDuringCreation = creationInvalidationRuntime.runtime.replaceApisFromGitHub(REPOSITORY, makeInput())
    invalidationCreationGate.resolve()
    await assert.rejects(invalidatingDuringCreation, /dispose a failed/)
    await invalidationEnsureError
    assert.deepStrictEqual(creationInvalidationRuntime.getCurrentState(), {
      apiList: [{ id: 'a' }],
      scripts: new Map([['a', 'script:a:old']]),
    })
    await assert.rejects(() => invalidationPool.pool.ensure('a'), /dispose a failed/)
    await invalidationPool.pool.dispose('a', { clearSession: false })
    const invalidationRecovery = invalidationPool.pool.ensure('a')
    await invalidationPool.waitForRuntimeCreated('a', 2)
    await invalidationPool.init('a', { sources: {} })
    assert.strictEqual((await invalidationRecovery).id, 'a')
    assert.strictEqual(invalidationPool.pool.getStatus('a').status, true)

    const shapedRemovalError = Object.assign(new Error('shaped removal teardown failed'), {
      name: 'PlaybackSourceError',
      kind: 'sourceChanged',
    })
    const shapedRemovalGate = createDeferred()
    const shapedRemovalErrors = new Map([['a', shapedRemovalError]])
    const shapedRemovalPool = createPoolHarness({
      autoInit: false,
      createGate: shapedRemovalGate.promise,
      disposeErrors: shapedRemovalErrors,
      initialConfiguredIds: ['a'],
    })
    const shapedRemovalEnsureError = shapedRemovalPool.pool.ensure('a').then(
      () => null,
      error => error,
    )
    await shapedRemovalPool.waitForCreateCall('a')
    const shapedRemovalRuntime = createRuntimeHarness({
      initialApis: [{ id: 'a' }],
      initialScripts: { a: 'script:a:old' },
      runtimePool: shapedRemovalPool.pool,
    })
    const shapedRemoval = shapedRemovalRuntime.runtime.removeApi(['a'])
    shapedRemovalGate.resolve()
    await assert.rejects(shapedRemoval, error => error === shapedRemovalError)
    assert.strictEqual(await shapedRemovalEnsureError, shapedRemovalError)
    assert.deepStrictEqual(shapedRemovalRuntime.getCurrentState(), {
      apiList: [{ id: 'a' }],
      scripts: new Map([['a', 'script:a:old']]),
    })
    shapedRemovalErrors.clear() // The failed teardown must succeed before the retained retirement can be retried.
    await assert.rejects(() => shapedRemovalPool.pool.ensure('a'), error => error === shapedRemovalError)
    await shapedRemovalPool.pool.dispose('a', { clearSession: true })
    const shapedRemovalRecovery = shapedRemovalPool.pool.ensure('a')
    await shapedRemovalPool.waitForRuntimeCreated('a', 2)
    await shapedRemovalPool.init('a', { sources: {} })
    assert.strictEqual((await shapedRemovalRecovery).id, 'a')
    assert.strictEqual(shapedRemovalPool.pool.getStatus('a').status, true)

    const shapedInvalidationError = Object.assign(new Error('shaped invalidation teardown failed'), {
      name: 'PlaybackSourceError',
      kind: 'sourceChanged',
    })
    const shapedInvalidationGate = createDeferred()
    const shapedInvalidationErrors = new Map([['a', shapedInvalidationError]])
    const shapedInvalidationPool = createPoolHarness({
      autoInit: false,
      createGate: shapedInvalidationGate.promise,
      disposeErrors: shapedInvalidationErrors,
      initialConfiguredIds: ['a'],
    })
    const shapedInvalidationEnsureError = shapedInvalidationPool.pool.ensure('a').then(
      () => null,
      error => error,
    )
    await shapedInvalidationPool.waitForCreateCall('a')
    const shapedInvalidationRuntime = createRuntimeHarness({
      initialApis: [{ id: 'a' }],
      initialScripts: { a: 'script:a:old' },
      replacementSteps: [[{ id: 'a' }]],
      replacementScripts: [{ a: 'script:a:new' }],
      runtimePool: shapedInvalidationPool.pool,
    })
    const shapedInvalidation = shapedInvalidationRuntime.runtime.replaceApisFromGitHub(REPOSITORY, makeInput())
    shapedInvalidationGate.resolve()
    await assert.rejects(shapedInvalidation, error => error === shapedInvalidationError)
    assert.strictEqual((await shapedInvalidationEnsureError).kind, 'sourceChanged')
    assert.deepStrictEqual(shapedInvalidationRuntime.getCurrentState(), {
      apiList: [{ id: 'a' }],
      scripts: new Map([['a', 'script:a:old']]),
    })
    shapedInvalidationErrors.clear() // The failed teardown must succeed before the retained retirement can be retried.
    await assert.rejects(() => shapedInvalidationPool.pool.ensure('a'), error => error === shapedInvalidationError)
    await shapedInvalidationPool.pool.dispose('a', { clearSession: false })
    const shapedInvalidationRecovery = shapedInvalidationPool.pool.ensure('a')
    await shapedInvalidationPool.waitForRuntimeCreated('a', 2)
    await shapedInvalidationPool.init('a', { sources: {} })
    assert.strictEqual((await shapedInvalidationRecovery).id, 'a')
    assert.strictEqual(shapedInvalidationPool.pool.getStatus('a').status, true)

    const selectedRuntime = createRuntimeHarness()
    await selectedRuntime.runtime.setApi('stable-id')
    await selectedRuntime.runtime.setApi('built-in-source')
    assert.deepStrictEqual(selectedRuntime.actions, ['ensure:stable-id'])

    const noOpRemoveRuntime = createRuntimeHarness()
    const listAfterNoOpDelete = await noOpRemoveRuntime.runtime.removeApi(['missing-id'])
    assert.deepStrictEqual(listAfterNoOpDelete, [{ id: 'stable-id' }])
    assert.deepStrictEqual(noOpRemoveRuntime.actions, [])
    assert.strictEqual(noOpRemoveRuntime.getStoreCommits(), 0)
    assert.strictEqual(noOpRemoveRuntime.getChangeEvents(), 0)

    const firstPreparation = createDeferred()
    const serializedRuntime = createRuntimeHarness({
      initialApis: [],
      replacementSteps: [() => firstPreparation.promise],
      syncSteps: [[{ id: 'sync-id' }]],
    })
    const firstWrite = serializedRuntime.runtime.replaceApisFromGitHub(REPOSITORY, makeInput())
    await waitForAsyncTurn()
    const secondWrite = serializedRuntime.runtime.overwriteUserApisFromSync({ apis: [] })
    await waitForAsyncTurn()
    assert.deepStrictEqual(serializedRuntime.actions, ['replace'])
    firstPreparation.resolve([{ id: 'github-id' }])
    await Promise.all([firstWrite, secondWrite])
    assert.deepStrictEqual(serializedRuntime.actions, [
      'replace',
      'sync',
      'dispose:github-id:true',
    ])
    assert.deepStrictEqual(serializedRuntime.getCommittedApiIds(), [
      ['github-id'],
      ['sync-id'],
    ])
    assert.deepStrictEqual(await serializedRuntime.runtime.getApiList(), [{ id: 'sync-id' }])

    // per-repository replacement
    const retainedRows = (harness, repository) => harness.userApiUtils.getUserApis()
      .filter(api => repository == null ? api.remote == null : api.remote?.repository === repository)
      .map(api => [api.id, structuredClone(api.remote), harness.userApiUtils.getUserApiState().scripts.get(api.id)])
    const mixedBefore = createHarness({ initialStored: mixedSerialized() })
    const localRows = retainedRows(mixedBefore, undefined)
    const pdoneRows = retainedRows(mixedBefore, REPOSITORY)
    const ikunRows = retainedRows(mixedBefore, IKUN)
    assert.strictEqual(localRows.length + pdoneRows.length + ikunRows.length, 3)

    // ikun replace keeps pdone and local sources
    const ikunReplace = createHarness({ initialStored: mixedSerialized() })
    const ikunResult = await ikunReplace.userApiUtils.replaceApisFromGitHub(IKUN, makeIkunInput())
    assert.deepStrictEqual(ikunResult.map(api => api.name), ['Old source', 'Old pdone', 'Ikun 推荐/new-a.js', 'Ikun 其他/new-b.js'])
    assert.deepStrictEqual(retainedRows(ikunReplace, undefined), localRows)
    assert.deepStrictEqual(retainedRows(ikunReplace, REPOSITORY), pdoneRows)
    assert.deepStrictEqual(
      retainedRows(ikunReplace, IKUN).map(row => row[0]),
      [
        'user_api_github_' + sha16(IKUN + '\nnew-a.js'),
        'user_api_github_' + sha16(IKUN + '\nnew-b.js'),
      ],
    )
    assert.ok(!ikunResult.some(api => api.id === IKUN_OLD_ID))

    // pdone replace keeps ikun and local sources
    const pdoneReplace = createHarness({ initialStored: mixedSerialized() })
    const pdoneResult = await pdoneReplace.userApiUtils.replaceApisFromGitHub(REPOSITORY, makeInput())
    assert.deepStrictEqual(pdoneResult.map(api => api.name), ['Old source', 'Old ikun', 'Source A', 'Source B'])
    assert.deepStrictEqual(retainedRows(pdoneReplace, undefined), localRows)
    assert.deepStrictEqual(retainedRows(pdoneReplace, IKUN), ikunRows)
    assert.ok(!pdoneResult.some(api => api.id === PDONE_OLD_ID))

    // legacy ikun records (old ID formula, lowercase version) are replaced by an ikun update
    const legacyId = 'user_api_github_' + sha16('v260724/online/old.js')
    const legacyIkunStored = mixedSerialized()
    legacyIkunStored[2] = {
      ...legacyIkunStored[2],
      id: legacyId,
      remote: { ...legacyIkunStored[2].remote, version: 'v260724', path: 'v260724/online/old.js', group: 'online' },
    }
    const legacyHarness = createHarness({ initialStored: legacyIkunStored })
    const legacyResult = await legacyHarness.userApiUtils.replaceApisFromGitHub(IKUN, makeIkunInput())
    assert.ok(!legacyResult.some(api => api.id === legacyId))
    assert.deepStrictEqual(retainedRows(legacyHarness, undefined), localRows)
    assert.deepStrictEqual(retainedRows(legacyHarness, REPOSITORY), pdoneRows)
    assert.strictEqual(retainedRows(legacyHarness, IKUN).length, 2)

    const assertMixedUnchanged = (label, harness) => {
      assert.deepStrictEqual(harness.getStored(), mixedSerialized(), `${label}: store changed`)
      assert.strictEqual(harness.storeSets.length, 0, `${label}: store written`)
      assert.strictEqual(harness.getChangeEvents(), 0, `${label}: change event emitted`)
    }

    const wrongRepoHarness = createHarness({ initialStored: mixedSerialized() })
    await assert.rejects(() => wrongRepoHarness.userApiUtils.replaceApisFromGitHub(IKUN, makeInput()))
    assertMixedUnchanged('rejects items from another repository', wrongRepoHarness)
    const wrongRepoHarness2 = createHarness({ initialStored: mixedSerialized() })
    await assert.rejects(() => wrongRepoHarness2.userApiUtils.replaceApisFromGitHub(REPOSITORY, makeIkunInput()))
    assertMixedUnchanged('rejects ikun items for pdone', wrongRepoHarness2)

    const unknownRepoHarness = createHarness({ initialStored: mixedSerialized() })
    const unknownInput = makeInput().map(item => ({ ...item, remote: { ...item.remote, repository: 'someone/else' } }))
    await assert.rejects(() => unknownRepoHarness.userApiUtils.replaceApisFromGitHub('someone/else', unknownInput))
    await assert.rejects(() => unknownRepoHarness.userApiUtils.replaceApisFromGitHub('someone/else', makeInput()))
    assertMixedUnchanged('rejects an unknown repository', unknownRepoHarness)

    // imported id colliding with a retained source
    const collidingStored = mixedSerialized()
    collidingStored[0].id = 'user_api_github_' + sha16(IKUN + '\nnew-a.js')
    const retainedCollisionHarness = createHarness({ initialStored: collidingStored })
    await assert.rejects(
      () => retainedCollisionHarness.userApiUtils.replaceApisFromGitHub(IKUN, makeIkunInput()),
      /duplicate GitHub user API ID/,
    )
    assert.deepStrictEqual(retainedCollisionHarness.getStored(), collidingStored)
    assert.strictEqual(retainedCollisionHarness.storeSets.length, 0)
    assert.strictEqual(retainedCollisionHarness.getChangeEvents(), 0)

    // astral and full-width ikun file names
    const wideHarness = createHarness()
    const wideResult = await wideHarness.userApiUtils.replaceApisFromGitHub(IKUN, makeIkunInput([
      '其他/𝖧౿ᥣᥣ𝗈 Ԝ𝗈𝗋ᥣᑯ260809.js',
      '其他/(推荐)裤佬SVIP音源（酷狗挂了）.js',
    ]))
    assert.strictEqual(wideResult.length, 2)

    // runtime failure rolls back all three kinds
    const rollbackPrevious = [
      { id: 'local-id', name: 'Local' },
      { id: PDONE_OLD_ID, name: 'pdone', remote: makeRemote() },
      { id: IKUN_OLD_ID, name: 'ikun', remote: makeRemote({ repository: IKUN }) },
    ]
    const rollbackScripts = {
      'local-id': 'script:local-id:old',
      [PDONE_OLD_ID]: 'script:pdone:old',
      [IKUN_OLD_ID]: 'script:ikun:old',
    }
    const mixedRollbackError = new Error('simulated mixed runtime failure')
    const mixedRollbackRuntime = createRuntimeHarness({
      initialApis: rollbackPrevious,
      initialScripts: rollbackScripts,
      mergeReal: true,
      replacementSteps: [[
        { id: 'new-ikun', name: 'new ikun', remote: makeRemote({ repository: IKUN }) },
      ]],
      replacementScripts: [{ 'new-ikun': 'script:new-ikun:new' }],
      disposeSteps: [mixedRollbackError],
    })
    await assert.rejects(
      () => mixedRollbackRuntime.runtime.replaceApisFromGitHub(IKUN, makeInput()),
      error => error === mixedRollbackError,
    )
    assert.deepStrictEqual(mixedRollbackRuntime.getCurrentState(), {
      apiList: rollbackPrevious,
      scripts: new Map(Object.entries(rollbackScripts)),
    })

    console.log('GitHub user API replacement tests passed')
  } finally {
    clearTimeout(completionTimeout)
    global.lx = originalLx
  }
})().catch(err => {
  console.error(err)
  process.exit(1)
})
