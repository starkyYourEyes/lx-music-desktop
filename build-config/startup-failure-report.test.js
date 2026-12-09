const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const loadTsModule = require('../scripts/test-utils/load-ts-module')

const portableRoot = path.join('/portable', 'LX Music', 'portable')
const electronPaths = {
  electronUserDataRoot: path.join(portableRoot, 'runtime', 'electron-user-data'),
  sessionDataRoot: path.join(portableRoot, 'runtime', 'session-data'),
}

const startup = async({
  portable = true,
  retire = async() => ({ state: 'none' }),
  prepare = async() => ({ state: 'ready', token: null }),
  initialize = async() => { throw new Error('storage roots are not usable') },
  prepareElectron = () => electronPaths,
  showStartupFailure = async() => {},
} = {}) => {
  const failures = []
  const order = []
  let exitCode
  let applicationLoaded = false
  const { bootstrap } = loadTsModule(path.join(__dirname, '../src/main/bootstrap.ts'), {
    electron: { app: {}, dialog: {} },
    './migration/legacyUserData': {
      preparePortableUserDataPaths: () => portable
        ? { appDataPath: portableRoot, userDataPath: path.join(portableRoot, 'userData') }
        : null,
      migrateLegacyUserData: async() => ({ userDataPathReady: true, userDataPath: '/app-data/lx', legacyPath: '/app-data/old' }),
    },
    './migration/portableProfile': {
      retireAcknowledgedPortableSource: retire,
      preparePortableProfile: prepare,
    },
    './utils/storagePaths': {
      initializeStoragePaths: initialize,
      prepareElectronBootstrapPaths: prepareElectron,
      resolveApplicationCacheRoot: () => '/cache',
      resolveApplicationRuntimeRoot: () => '/runtime',
    },
  })
  const electronApp = {
    getPath: name => ({ exe: '/portable/LX Music/LX Music.exe', appData: '/app-data', home: '/home/user', temp: '/tmp' })[name],
    setPath: name => { order.push(`setPath:${name}`) },
    requestSingleInstanceLock: () => true,
    exit: code => {
      order.push('exit')
      exitCode = code
    },
  }
  const originalError = console.error
  console.error = () => {}
  try {
    await bootstrap(electronApp, async() => { applicationLoaded = true }, {
      platform: 'win32',
      env: {},
      showStartupFailure: async failure => {
        order.push('report')
        failures.push(failure)
        await showStartupFailure(failure)
      },
    })
  } finally {
    console.error = originalError
    delete global.portableProfileStartup
    delete global.isPortableProfileCutoverStartup
    delete global.runTempReservation
  }
  return { exitCode, failures, order, applicationLoaded }
}

test('a failed portable profile retirement is reported before startup exits', async() => {
  const error = new Error('Portable profile destination identity does not match the migration record')
  const result = await startup({ retire: async() => ({ state: 'failed', error }) })
  assert.equal(result.exitCode, 1)
  assert.equal(result.applicationLoaded, false)
  assert.deepEqual(result.failures, [{ kind: 'portable-profile', dataPath: portableRoot, error }])
  assert.deepEqual(result.order.slice(-2), ['report', 'exit'])
})

test('a thrown portable profile check is reported before startup exits', async() => {
  const error = new Error('Portable profile retirement isolation is ambiguous and was retained')
  const result = await startup({ retire: async() => { throw error } })
  assert.equal(result.exitCode, 1)
  assert.deepEqual(result.failures, [{ kind: 'portable-profile', dataPath: portableRoot, error }])
})

test('a failed portable profile migration is reported before startup exits', async() => {
  const error = new Error('Portable profile destination manifest does not match the journal')
  const result = await startup({ prepare: async() => ({ state: 'failed', error }) })
  assert.equal(result.exitCode, 1)
  assert.deepEqual(result.failures, [{ kind: 'portable-profile', dataPath: portableRoot, error }])
})

test('a storage root that fails validation is reported before startup exits', async() => {
  const result = await startup()
  assert.equal(result.exitCode, 1)
  assert.equal(result.failures.length, 1)
  assert.equal(result.failures[0].kind, 'storage')
  assert.equal(result.failures[0].dataPath, path.join(portableRoot, 'profile'))
  assert.match(result.failures[0].error.message, /storage roots are not usable/)
})

test('a failure before the Electron data folder is set exits without waiting to show a window', async() => {
  // Waiting for 'ready' here would let Chromium create a profile in its default location.
  const result = await startup({ prepareElectron: () => { throw new Error('ancestor is a symbolic link') } })
  assert.equal(result.exitCode, 1)
  assert.deepEqual(result.failures, [])
  assert.equal(result.order.includes('setPath:userData'), false)
})

test('startup still exits when the failure report itself throws', async() => {
  const result = await startup({
    retire: async() => ({ state: 'failed', error: new Error('retirement failed') }),
    showStartupFailure: async() => { throw new Error('dialog unavailable') },
  })
  assert.equal(result.exitCode, 1)
  assert.equal(result.failures.length, 1)
})
