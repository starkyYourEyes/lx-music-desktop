const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { afterEach, describe, it } = require('node:test')
const typescript = require('typescript')

// Electron ABI tests transpile the source modules in-process.
// eslint-disable-next-line n/no-deprecated-api
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8')
  const output = typescript.transpileModule(source, {
    compilerOptions: { target: typescript.ScriptTarget.ESNext, module: typescript.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  module._compile(output, filename)
}

const Database = require('better-sqlite3')
const { migrations } = require('../../src/main/worker/dbService/migrations/index.ts')
const { runMigrations } = require('../../src/main/worker/dbService/migrate.ts')
const tables = require('../../src/main/worker/dbService/tables.ts').default
const { createTestStorageRoot } = require('../storage/helpers/test-storage-root.js')

const OWNER_MARKER = '.lx-test-storage-root-owner'
const PRESERVE_ID = '44444444-4444-4444-8444-444444444444'
const retentionModulePath = '../../src/main/worker/dbService/artifactRetention.ts'
const dbModulePaths = [
  '../../src/main/worker/dbService/db.ts',
  '../../src/main/worker/dbService/databaseBackup.ts',
  '../../src/main/worker/dbService/verifyDB.ts',
  retentionModulePath,
]
const cacheModulePaths = [
  '../../src/main/worker/dbService/migrations/index.ts',
  '../../src/main/worker/dbService/migrations/0007_cache_cleanup.ts',
  '../../src/main/worker/dbService/cacheDb.ts',
  '../../src/main/worker/dbService/modules/phase3/index.ts',
  '../../src/main/worker/dbService/modules/lyric/raw/repository.ts',
  '../../src/main/worker/dbService/modules/music_url/index.ts',
  '../../src/main/worker/dbService/modules/music_other_source/index.ts',
  '../../src/main/worker/dbService/modules/cacheLifecycle/prune.ts',
  '../../src/main/migration/cache/rawLyrics.ts',
  '../../src/main/migration/cache/cutover.ts',
]

const fixtures = []
const databases = []
const cleanups = []

const resetModules = modulePaths => {
  for (const filename of modulePaths) {
    try { delete require.cache[require.resolve(filename)] } catch {}
  }
}

afterEach(async() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try { await cleanup() } catch {}
  }
  for (const db of databases.splice(0)) {
    if (db.open) db.close()
  }
  resetModules([...dbModulePaths, ...cacheModulePaths])
  for (const fixture of fixtures.splice(0).reverse()) fixture.cleanup()
})

const tempDir = prefix => {
  const fixture = createTestStorageRoot(prefix)
  fixtures.push(fixture)
  return fixture.path
}

const makePaths = prefix => {
  const root = tempDir(prefix)
  const dataPath = path.join(root, 'profile')
  const cacheRoot = path.join(root, 'cache')
  const backupsRoot = path.join(root, 'backups')
  fs.mkdirSync(dataPath)
  fs.mkdirSync(backupsRoot)
  return { root, dataPath, cacheRoot, backupsRoot, databasePath: path.join(dataPath, 'lx.data.db') }
}

const initOptions = paths => ({
  dataPath: paths.dataPath,
  cacheRoot: paths.cacheRoot,
  backupsRoot: paths.backupsRoot,
  previousShutdownWasClean: true,
  targetSchemaVersion: 6,
})

const openTracked = (filename, options) => {
  const db = new Database(filename, options)
  databases.push(db)
  return db
}

// Schema 2 has no migration ledger; migrating it forward to `targetSchemaVersion` gives a database with one.
const createDatabase = (databasePath, targetSchemaVersion = 2) => {
  const db = openTracked(databasePath)
  db.exec(`
    ${Array.from(tables.values()).join('\n')}
    INSERT INTO db_info(field_name, field_value) VALUES ('version', '2');
  `)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  if (targetSchemaVersion > 2) runMigrations(db, migrations, { targetSchemaVersion, now: () => 1000 })
  return db
}

const loadDbService = () => {
  resetModules(dbModulePaths)
  const dbService = require('../../src/main/worker/dbService/db.ts')
  cleanups.push(() => { dbService.close() })
  return dbService
}

const hex32 = () => crypto.randomBytes(16).toString('hex')
const isoSeconds = seconds => new Date(seconds * 1000)

const seedFile = (directory, basename, seconds, { mode = 0o600 } = {}) => {
  const filePath = path.join(directory, basename)
  fs.writeFileSync(filePath, `seed ${basename}`, { flag: 'wx', mode })
  fs.chmodSync(filePath, mode)
  fs.utimesSync(filePath, isoSeconds(seconds), isoSeconds(seconds))
  return basename
}

const seedBackup = (backupsRoot, prefix, seconds, options) =>
  seedFile(backupsRoot, `${prefix}.${hex32()}.backup`, seconds, options)

const entries = directory => fs.readdirSync(directory).filter(name => name != OWNER_MARKER).sort()

const captureWarnings = () => {
  const original = console.warn
  const lines = []
  console.warn = (...args) => { lines.push(args.map(String).join(' ')) }
  cleanups.push(() => { console.warn = original })
  return lines
}

const patchFs = (name, implementation) => {
  const original = fs[name]
  fs[name] = function(...args) {
    return implementation.call(this, original, ...args)
  }
  const restore = () => { fs[name] = original }
  cleanups.push(restore)
  return restore
}

const createSymlinkOrSkip = (t, target, link) => {
  try {
    fs.symlinkSync(target, link, 'file')
    return true
  } catch (error) {
    if (process.platform == 'win32' && ['EPERM', 'EACCES', 'ENOSYS'].includes(error?.code)) {
      t.skip(`file symlinks are unavailable: ${error.code}`)
      return false
    }
    throw error
  }
}

const sha256Text = value => crypto.createHash('sha256').update(value, 'utf8').digest('hex')

const insertMarker = (db, name, details) => {
  const detailsJson = JSON.stringify(details)
  db.prepare(`
    INSERT INTO migration_markers(name, source_sha256, completed_at_ms, details_json)
    VALUES (?, ?, ?, ?)
  `).run(name, sha256Text(detailsJson), 1, detailsJson)
}

describe('database backup retention', () => {
  it('keeps the newest three pre-migration backups, counting every version range as one kind', async() => {
    const paths = makePaths('lx-retention-fourth-backup')
    createDatabase(paths.databasePath).close()
    const oldest = seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v2-to-v6', 1000)
    const second = seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v5-to-v6', 2000)
    const third = seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v6-to-v7', 3000)
    // Other kinds are older than everything above, so a kind-blind rule would remove them first.
    const otherKinds = [
      seedBackup(paths.backupsRoot, 'lx.data.db.pre-restore', 100),
      seedBackup(paths.backupsRoot, 'cache.db.pre-migration-v1-to-v2', 200),
      seedBackup(paths.backupsRoot, 'lx.data.db.backup', 300),
      seedBackup(paths.backupsRoot, 'lx.data.db.backup', 301),
      seedBackup(paths.backupsRoot, 'lx.data.db.backup', 302),
      seedBackup(paths.backupsRoot, 'lx.data.db.backup', 303),
    ]

    const dbService = loadDbService()
    const result = await dbService.init(initOptions(paths))

    assert.equal(result.status, 'ready')
    assert.equal(result.schemaVersion, 6)
    const created = path.basename(result.backupPath)
    assert.match(created, /^lx\.data\.db\.pre-migration-v2-to-v6\.[0-9a-f]{32}\.backup$/)
    assert.deepEqual(entries(paths.backupsRoot), [second, third, created, ...otherKinds].sort())
    assert.equal(fs.existsSync(path.join(paths.backupsRoot, oldest)), false)
  })

  it('keeps the backup just completed even when every older one has a later timestamp', async() => {
    const paths = makePaths('lx-retention-current-kept')
    createDatabase(paths.databasePath).close()
    const future = Math.floor(Date.now() / 1000) + 1_000_000
    const kept = [
      seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v4-to-v6', future + 30),
      seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v4-to-v6', future + 20),
    ]
    const pruned = seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v4-to-v6', future + 10)

    const dbService = loadDbService()
    const result = await dbService.init(initOptions(paths))

    assert.equal(result.status, 'ready')
    const created = path.basename(result.backupPath)
    assert.deepEqual(entries(paths.backupsRoot), [...kept, created].sort())
    assert.equal(fs.existsSync(path.join(paths.backupsRoot, pruned)), false)
  })

  it('keeps a backup that a durable migration marker still names', async() => {
    const paths = makePaths('lx-retention-referenced')
    const source = createDatabase(paths.databasePath, 5)
    const referenced = seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v4-to-v5', 1000)
    const pruned = seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v4-to-v5', 2000)
    const kept = [
      seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v4-to-v5', 3000),
      seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v4-to-v5', 4000),
    ]
    insertMarker(source, 'test.backup_reference', { nested: [{ backupBasename: referenced }], version: 1 })
    source.close()

    const dbService = loadDbService()
    const result = await dbService.init(initOptions(paths))

    assert.equal(result.status, 'ready')
    const created = path.basename(result.backupPath)
    assert.match(created, /^lx\.data\.db\.pre-migration-v5-to-v6\./)
    assert.deepEqual(entries(paths.backupsRoot), [referenced, ...kept, created].sort())
    assert.equal(fs.existsSync(path.join(paths.backupsRoot, pruned)), false)
  })

  it('collects every basename the cutover markers name', () => {
    const { collectMarkerReferencedBasenames } = require(retentionModulePath)
    const db = openTracked(':memory:')
    assert.deepEqual([...collectMarkerReferencedBasenames(db)], [])

    db.exec(`CREATE TABLE migration_markers (
      name TEXT PRIMARY KEY, source_sha256 TEXT NOT NULL, completed_at_ms INTEGER NOT NULL, details_json TEXT NOT NULL
    )`)
    const prepared = `lx.data.db.pre-migration-v6-to-v7.${hex32()}.backup`
    const recorded = `lx.data.db.pre-migration-v6-to-v7.${hex32()}.backup`
    insertMarker(db, 'legacy_cache_v1.backup_prepared', {
      backupBasename: prepared, readWriteMarkerSha256: 'a'.repeat(64), sourceSchemaVersion: 6, version: 1,
    })
    insertMarker(db, 'legacy_cache_v1.cutover', {
      backupBasename: recorded, backupByteLength: 4096, backupRequired: true, version: 2,
    })
    insertMarker(db, 'test.path_reference', { path: path.join('/elsewhere', 'named-by-path.backup') })

    const referenced = collectMarkerReferencedBasenames(db)
    assert.ok(referenced.has(prepared))
    assert.ok(referenced.has(recorded))
    assert.ok(referenced.has('named-by-path.backup'))

    db.prepare("UPDATE migration_markers SET details_json = '{' WHERE name = 'test.path_reference'").run()
    assert.throws(() => collectMarkerReferencedBasenames(db))
  })

  it('logs a pruning failure and still completes the backup and the migration', async() => {
    const paths = makePaths('lx-retention-unlink-failure')
    createDatabase(paths.databasePath).close()
    const stuck = seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v2-to-v6', 1000)
    const kept = [
      seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v2-to-v6', 2000),
      seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v2-to-v6', 3000),
    ]
    const warnings = captureWarnings()
    patchFs('unlinkSync', function(original, filename, ...rest) {
      if (path.basename(String(filename)) == stuck) {
        throw Object.assign(new Error('EPERM: operation not permitted, unlink'), { code: 'EPERM' })
      }
      return original.call(this, filename, ...rest)
    })

    const dbService = loadDbService()
    const result = await dbService.init(initOptions(paths))

    assert.equal(result.status, 'ready')
    assert.equal(result.schemaVersion, 6)
    const created = path.basename(result.backupPath)
    assert.deepEqual(entries(paths.backupsRoot), [stuck, ...kept, created].sort())
    const restored = openTracked(result.backupPath, { readonly: true, fileMustExist: true })
    assert.equal(restored.pragma('quick_check', { simple: true }), 'ok')
    assert.ok(warnings.some(line => line.includes(stuck) && line.includes('EPERM')), warnings.join('\n'))
  })

  it('logs an unreadable backups root and still completes the backup and the migration', async() => {
    const paths = makePaths('lx-retention-scan-failure')
    createDatabase(paths.databasePath).close()
    const seeded = [1000, 2000, 3000].map(seconds =>
      seedBackup(paths.backupsRoot, 'lx.data.db.pre-migration-v2-to-v6', seconds))
    const warnings = captureWarnings()
    const restoreReaddir = patchFs('readdirSync', function(original, directory, ...rest) {
      if (path.resolve(String(directory)) == path.resolve(paths.backupsRoot)) {
        throw Object.assign(new Error('EACCES: permission denied, scandir'), { code: 'EACCES' })
      }
      return original.call(this, directory, ...rest)
    })

    const dbService = loadDbService()
    const result = await dbService.init(initOptions(paths))
    restoreReaddir()

    assert.equal(result.status, 'ready')
    assert.equal(result.schemaVersion, 6)
    assert.deepEqual(entries(paths.backupsRoot), [...seeded, path.basename(result.backupPath)].sort())
    assert.ok(warnings.some(line => line.includes('EACCES')), warnings.join('\n'))
  })

  it('never removes links, foreign names, directories, files in use, or anything outside the backups root', async(t) => {
    const paths = makePaths('lx-retention-untouchable')
    createDatabase(paths.databasePath).close()
    const prefix = 'lx.data.db.pre-migration-v1-to-v2'
    const outsideTarget = seedFile(paths.root, 'outside-target.db', 10)
    const outsideTargetBytes = fs.readFileSync(path.join(paths.root, outsideTarget))
    const symlinkName = `${prefix}.${hex32()}.backup`
    if (!createSymlinkOrSkip(t, path.join(paths.root, outsideTarget), path.join(paths.backupsRoot, symlinkName))) return
    const hardLinked = seedBackup(paths.backupsRoot, prefix, 11)
    fs.linkSync(path.join(paths.backupsRoot, hardLinked), path.join(paths.root, 'hard-link-elsewhere.db'))
    const inUse = seedBackup(paths.backupsRoot, prefix, 12)
    seedFile(paths.backupsRoot, `${inUse}-wal`, 12)
    const directoryName = `${prefix}.${hex32()}.backup`
    fs.mkdirSync(path.join(paths.backupsRoot, directoryName))
    const nested = seedBackup(path.join(paths.backupsRoot, directoryName), prefix, 13)
    const foreign = [
      seedFile(paths.backupsRoot, `${prefix}.backup`, 14),
      seedFile(paths.backupsRoot, `${prefix}.${hex32()}.backup.txt`, 15),
      seedFile(paths.backupsRoot, `${prefix}.${hex32().toUpperCase()}.backup`, 16),
      seedFile(paths.backupsRoot, `lx.data.db.pre-migration-v6-to-v7.${'b'.repeat(64)}.backup`, 17),
      seedFile(paths.backupsRoot, `.${prefix}.${hex32()}.backup`, 18),
      seedFile(paths.backupsRoot, 'notes.txt', 19),
    ]
    const widened = process.platform == 'win32' ? [] : [seedBackup(paths.backupsRoot, prefix, 20, { mode: 0o644 })]
    const outsideRoot = seedBackup(paths.root, prefix, 21)
    const pruned = seedBackup(paths.backupsRoot, prefix, 1000)
    const kept = [seedBackup(paths.backupsRoot, prefix, 2000), seedBackup(paths.backupsRoot, prefix, 3000)]

    const dbService = loadDbService()
    const result = await dbService.init(initOptions(paths))

    assert.equal(result.status, 'ready')
    const created = path.basename(result.backupPath)
    assert.deepEqual(entries(paths.backupsRoot), [
      symlinkName, hardLinked, inUse, `${inUse}-wal`, directoryName, ...foreign, ...widened, ...kept, created,
    ].sort())
    assert.equal(fs.existsSync(path.join(paths.backupsRoot, pruned)), false)
    assert.ok(fs.lstatSync(path.join(paths.backupsRoot, symlinkName)).isSymbolicLink())
    assert.deepEqual(fs.readFileSync(path.join(paths.root, outsideTarget)), outsideTargetBytes)
    assert.equal(fs.lstatSync(path.join(paths.backupsRoot, hardLinked)).nlink, 2)
    assert.deepEqual(entries(path.join(paths.backupsRoot, directoryName)), [nested])
    assert.ok(fs.existsSync(path.join(paths.root, outsideRoot)))
  })

  it('does nothing when the backups root is reached through a symlink', t => {
    const root = tempDir('lx-retention-linked-root')
    const realRoot = path.join(root, 'real-backups')
    fs.mkdirSync(realRoot)
    const prefix = 'lx.data.db.pre-migration-v5-to-v6'
    const seeded = [1000, 2000, 3000, 4000, 5000].map(seconds => seedBackup(realRoot, prefix, seconds))
    const linkedRoot = path.join(root, 'backups')
    try {
      fs.symlinkSync(realRoot, linkedRoot, 'dir')
    } catch (error) {
      if (process.platform == 'win32') return t.skip(`directory symlinks are unavailable: ${error?.code}`)
      throw error
    }
    const events = []
    const { pruneDatabaseBackups } = require(retentionModulePath)

    const report = pruneDatabaseBackups({
      backupsRoot: linkedRoot,
      completedBasename: seeded.at(-1),
      log: event => { events.push(event) },
    })

    assert.equal(report.status, 'skipped')
    assert.deepEqual(report.removed, [])
    assert.deepEqual(entries(realRoot), [...seeded].sort())
    assert.equal(events.length, 1)
  })

  it('prunes after the cutover and v7-to-v8 backups while the cutover marker keeps its backup', async() => {
    const paths = makePaths('lx-retention-advance')
    createDatabase(paths.databasePath, 6).close()
    resetModules([...dbModulePaths, ...cacheModulePaths])
    const dbService = require('../../src/main/worker/dbService/db.ts')
    let cacheDb = null
    cleanups.push(async() => {
      try { await cacheDb?.closeCacheDatabase() } finally { dbService.close() }
    })
    const initialized = await dbService.init(initOptions(paths))
    assert.equal(initialized.status, 'ready')
    assert.equal(initialized.backupPath, null)
    const database = dbService.getAppDB()
    const phase3 = require('../../src/common/storage/phase3.ts')
    const manifest = phase3.createPhase3Manifest({
      version: 1,
      completedAtMs: 1,
      checks: {
        credentials: { state: 'complete', evidenceSha256: 'a'.repeat(64) },
        accountProfile: { state: 'complete', evidenceSha256: 'b'.repeat(64) },
        phase2: { state: 'complete', evidenceSha256: 'c'.repeat(64) },
        playbackActivity: { state: 'complete', evidenceSha256: 'd'.repeat(64) },
        quarantine: { state: 'complete', evidenceSha256: 'e'.repeat(64) },
        playbackWriter: { state: 'complete', evidenceSha256: 'f'.repeat(64) },
        playbackReader: { state: 'complete', evidenceSha256: '0'.repeat(64) },
      },
    })
    database.prepare(`
      INSERT INTO migration_markers(name, source_sha256, completed_at_ms, details_json)
      VALUES (?, ?, ?, ?)
    `).run('legacy_data_v1.cross_artifact_complete', phase3.phase3ManifestSha256(manifest), 1, phase3.phase3ManifestJson(manifest))
    cacheDb = require('../../src/main/worker/dbService/cacheDb.ts')
    assert.equal((await cacheDb.openCacheDatabase()).status, 'created')
    const rawLyrics = require('../../src/main/migration/cache/rawLyrics.ts')
    assert.equal((await rawLyrics.migrateRawLyrics({ nowMs: 10 })).status, 'complete')
    const cutover = require('../../src/main/migration/cache/cutover.ts')
    assert.equal((await cutover.attestSchema6TypedOwnership(database, 20)).status, 'completed')

    const prefix = 'lx.data.db.pre-migration-v3-to-v6'
    const first = seedBackup(paths.backupsRoot, prefix, 1000)
    const second = seedBackup(paths.backupsRoot, prefix, 2000)
    const third = seedBackup(paths.backupsRoot, prefix, 3000)

    const cutoverResult = await dbService.advanceAppDatabase({ targetSchemaVersion: 7, backupsRoot: paths.backupsRoot })

    assert.equal(cutoverResult.schemaVersion, 7)
    const cutoverBackup = path.basename(cutoverResult.backupPath)
    assert.equal(cutover.verifySchema7SteadyState(database).cutoverDetails.backupBasename, cutoverBackup)
    assert.equal(cutover.readBackupPreparedMarker(database), null)
    assert.deepEqual(entries(paths.backupsRoot), [second, third, cutoverBackup].sort())

    // A later start knows the cutover backup only from its marker. Make it the oldest of its kind too.
    await cacheDb.closeCacheDatabase()
    dbService.close()
    fs.utimesSync(cutoverResult.backupPath, isoSeconds(10), isoSeconds(10))
    const fourth = seedBackup(paths.backupsRoot, prefix, 4000)
    const restarted = await dbService.init(initOptions(paths))
    assert.equal(restarted.status, 'ready')
    assert.equal(restarted.schemaVersion, 7)
    assert.equal(restarted.backupPath, null)

    const advanced = await dbService.advanceAppDatabase({ targetSchemaVersion: 8, backupsRoot: paths.backupsRoot })

    assert.equal(advanced.schemaVersion, 8)
    const advanceBackup = path.basename(advanced.backupPath)
    assert.match(advanceBackup, /^lx\.data\.db\.pre-migration-v7-to-v8\./)
    assert.deepEqual(entries(paths.backupsRoot), [third, fourth, cutoverBackup, advanceBackup].sort())
    assert.equal(fs.existsSync(path.join(paths.backupsRoot, first)), false)
    assert.equal(fs.existsSync(path.join(paths.backupsRoot, second)), false)
  })
})

describe('corrupt cache retention', () => {
  const completeMarker = () => {
    const canonical = value => {
      if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
      if (value != null && typeof value == 'object') {
        return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
      }
      return JSON.stringify(value)
    }
    const detailsJson = canonical({
      version: 1,
      checks: [
        { name: 'credentials', version: 1, state: 'complete', evidenceSha256: 'a'.repeat(64) },
        { name: 'account-profile', version: 1, state: 'complete', evidenceSha256: 'b'.repeat(64) },
        { name: 'phase2-storage', version: 1, state: 'complete', evidenceSha256: 'c'.repeat(64) },
        { name: 'playback-activity', version: 1, state: 'complete', evidenceSha256: 'd'.repeat(64) },
        { name: 'quarantine', version: 1, state: 'complete', evidenceSha256: 'e'.repeat(64) },
        { name: 'playback-writer', version: 1, state: 'complete', evidenceSha256: 'f'.repeat(64) },
        { name: 'playback-reader', version: 1, state: 'complete', evidenceSha256: '0'.repeat(64) },
      ],
    })
    return { name: 'legacy_data_v1.cross_artifact_complete', sourceSha256: sha256Text(detailsJson), detailsJson }
  }

  const createCacheFixture = async prefix => {
    const paths = makePaths(prefix)
    resetModules([...dbModulePaths, ...cacheModulePaths])
    const dbService = require('../../src/main/worker/dbService/db.ts')
    const services = []
    cleanups.push(async() => {
      try {
        for (const service of services) await service.closeCacheDatabase()
      } finally {
        dbService.close()
      }
    })
    assert.equal((await dbService.init(initOptions(paths))).status, 'ready')
    const marker = completeMarker()
    dbService.getAppDB().prepare(`
      INSERT INTO migration_markers(name, source_sha256, completed_at_ms, details_json) VALUES (?, ?, 1, ?)
    `).run(marker.name, marker.sourceSha256, marker.detailsJson)
    fs.mkdirSync(paths.cacheRoot)
    const createService = options => {
      const service = require('../../src/main/worker/dbService/cacheDb.ts').createCacheDatabaseService(options)
      services.push(service)
      return service
    }
    return { ...paths, createService }
  }

  const seedCorruptSet = (cacheRoot, seconds, members = ['cache.db']) => {
    const id = crypto.randomUUID()
    return { id, names: members.map(member => seedFile(cacheRoot, `.${member}.corrupt-${id}`, seconds)) }
  }

  const writeMalformedCache = (cacheRoot, seconds) => {
    const cachePath = path.join(cacheRoot, 'cache.db')
    fs.writeFileSync(cachePath, 'malformed-cache-bytes', { mode: 0o600 })
    fs.utimesSync(cachePath, isoSeconds(seconds), isoSeconds(seconds))
  }

  it('keeps the newest three corrupt sets, including the one just set aside, and removes older sets whole', async(t) => {
    const fixture = await createCacheFixture('lx-retention-corrupt')
    const oldest = seedCorruptSet(fixture.cacheRoot, 1000, ['cache.db', 'cache.db-wal'])
    const older = seedCorruptSet(fixture.cacheRoot, 2000, ['cache.db', 'cache.db-wal', 'cache.db-shm'])
    const newer = seedCorruptSet(fixture.cacheRoot, 3000, ['cache.db', 'cache.db-shm'])
    const newest = seedCorruptSet(fixture.cacheRoot, 4000)
    const outsideTarget = seedFile(fixture.root, 'outside-corrupt-target', 10)
    const linkedName = `.cache.db.corrupt-${crypto.randomUUID()}`
    if (!createSymlinkOrSkip(t, path.join(fixture.root, outsideTarget), path.join(fixture.cacheRoot, linkedName))) return
    const linkedSetId = crypto.randomUUID()
    const linkedSetMain = seedFile(fixture.cacheRoot, `.cache.db.corrupt-${linkedSetId}`, 11)
    const linkedSetWal = `.cache.db-wal.corrupt-${linkedSetId}`
    fs.symlinkSync(path.join(fixture.root, outsideTarget), path.join(fixture.cacheRoot, linkedSetWal), 'file')
    const foreign = [
      seedFile(fixture.cacheRoot, '.cache.db.corrupt-not-a-uuid', 12),
      seedFile(fixture.cacheRoot, `.other.db.corrupt-${crypto.randomUUID()}`, 13),
      seedFile(fixture.cacheRoot, `cache.db.corrupt-${crypto.randomUUID()}`, 14),
    ]
    // The set aside now is the oldest by timestamp: it must still be kept as the newest.
    writeMalformedCache(fixture.cacheRoot, 500)
    const service = fixture.createService({ randomUUID: () => PRESERVE_ID })

    const result = await service.openCacheDatabase()

    assert.equal(result.status, 'recreated')
    const current = `.cache.db.corrupt-${PRESERVE_ID}`
    const remaining = entries(fixture.cacheRoot).filter(name => name.includes('.corrupt-') || name.startsWith('.other'))
    assert.deepEqual(remaining, [
      current, ...newest.names, ...newer.names, linkedName, linkedSetMain, linkedSetWal, ...foreign,
    ].sort())
    for (const name of [...oldest.names, ...older.names]) {
      assert.equal(fs.existsSync(path.join(fixture.cacheRoot, name)), false, name)
    }
    assert.equal(fs.readFileSync(path.join(fixture.cacheRoot, current), 'utf8'), 'malformed-cache-bytes')
    assert.ok(fs.existsSync(path.join(fixture.root, outsideTarget)))
  })

  it('logs a corrupt-pruning failure and still recreates the cache', async() => {
    const fixture = await createCacheFixture('lx-retention-corrupt-failure')
    const stuck = seedCorruptSet(fixture.cacheRoot, 1000)
    const kept = [seedCorruptSet(fixture.cacheRoot, 2000), seedCorruptSet(fixture.cacheRoot, 3000)]
    writeMalformedCache(fixture.cacheRoot, 4000)
    const warnings = captureWarnings()
    const faultFs = {
      ...fs,
      unlinkSync(filename) {
        throw Object.assign(new Error('EBUSY: resource busy or locked, unlink'), { code: 'EBUSY', path: filename })
      },
    }
    const service = fixture.createService({ fileSystem: faultFs, randomUUID: () => PRESERVE_ID })

    const result = await service.openCacheDatabase()

    assert.equal(result.status, 'recreated')
    const remaining = entries(fixture.cacheRoot).filter(name => name.includes('.corrupt-'))
    assert.deepEqual(remaining, [
      `.cache.db.corrupt-${PRESERVE_ID}`, ...stuck.names, ...kept.flatMap(set => set.names),
    ].sort())
    assert.ok(warnings.some(line => line.includes(stuck.names[0]) && line.includes('EBUSY')), warnings.join('\n'))
  })

  it('never removes a protected corrupt set or anything under a linked cache root', t => {
    const { pruneCorruptArtifacts } = require(retentionModulePath)
    const root = tempDir('lx-retention-corrupt-unit')
    const cacheRoot = path.join(root, 'cache')
    fs.mkdirSync(cacheRoot)
    const sets = [1000, 2000, 3000, 4000, 5000].map(seconds => seedCorruptSet(cacheRoot, seconds))

    const report = pruneCorruptArtifacts({
      root: cacheRoot,
      databaseName: 'cache.db',
      currentPreserveId: sets[4].id,
      protectedPreserveIds: [sets[0].id],
      log: () => {},
    })

    assert.equal(report.status, 'pruned')
    assert.deepEqual(report.removed, sets[1].names)
    assert.deepEqual(entries(cacheRoot), [sets[0], sets[2], sets[3], sets[4]].flatMap(set => set.names).sort())

    const linkedRoot = path.join(root, 'linked-cache')
    try {
      fs.symlinkSync(cacheRoot, linkedRoot, 'dir')
    } catch (error) {
      if (process.platform == 'win32') return t.skip(`directory symlinks are unavailable: ${error?.code}`)
      throw error
    }
    const linkedReport = pruneCorruptArtifacts({
      root: linkedRoot,
      databaseName: 'cache.db',
      currentPreserveId: crypto.randomUUID(),
      log: () => {},
    })
    assert.equal(linkedReport.status, 'skipped')
    assert.deepEqual(entries(cacheRoot), [sets[0], sets[2], sets[3], sets[4]].flatMap(set => set.names).sort())
  })
})
