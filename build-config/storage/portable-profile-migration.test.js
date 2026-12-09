const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { afterEach, describe, it } = require('node:test')
const { createTestStorageRoot } = require('./helpers/test-storage-root.js')

const migrationModule = '../../src/main/migration/portableProfile.js'
const fixtures = []
const silentLogger = { info() {}, warn() {}, error() {} }

const exists = candidate => fs.existsSync(candidate)

const createFixture = (runId = 'startup-1') => {
  const fixture = createTestStorageRoot('portable-profile')
  fixtures.push(fixture)
  const portableRoot = path.join(fixture.path, 'portable')
  const sourceRoot = path.join(portableRoot, 'userData', 'LxDatas')
  const profileRoot = path.join(portableRoot, 'profile')
  fs.mkdirSync(portableRoot)
  return { portableRoot, sourceRoot, profileRoot, runId, logger: silentLogger }
}

const seedSource = fixture => {
  fs.mkdirSync(path.join(fixture.sourceRoot, 'nested'), { recursive: true })
  fs.writeFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'database-v1')
  fs.writeFileSync(path.join(fixture.sourceRoot, 'nested', 'config.json'), '{"theme":"dark"}')
}

const replaceDirectoryWithSameContent = directoryPath => {
  const originalPath = `${directoryPath}-original`
  fs.renameSync(directoryPath, originalPath)
  fs.cpSync(originalPath, directoryPath, { recursive: true })
  return originalPath
}

const readJournal = (fixture, journalFile) => JSON.parse(fs.readFileSync(
  path.join(fixture.portableRoot, journalFile),
  'utf8',
))

const retirementIsolationPath = (fixture, journal) => path.join(
  path.dirname(fixture.sourceRoot),
  journal.retirement.isolationBasename,
)

const prepareAcknowledgedFixture = async(fixture, migration) => {
  const prepared = await migration.preparePortableProfile(fixture)
  assert.equal(prepared.state, 'promoted')
  await migration.acknowledgePortableProfileStartup(prepared.token)
  return prepared
}

const legacyJournalFrom = journal => ({
  version: 1,
  sourceManifestHash: journal.sourceManifestHash,
  destinationManifestHash: journal.destinationManifestHash,
  destinationIdentity: journal.destinationIdentity,
  promotionRunId: journal.promotionRunId,
  preparationRunId: journal.preparationRunId,
  state: journal.state,
  acknowledgementRunId: journal.acknowledgementRunId,
})

const legacyReceiptFrom = journal => ({
  version: 1,
  sourceManifestHash: journal.sourceManifestHash,
  destinationManifestHash: journal.destinationManifestHash,
  destinationIdentity: journal.destinationIdentity,
  promotionRunId: journal.promotionRunId,
  preparationRunId: journal.preparationRunId,
  nonce: '0123456789abcdef0123456789abcdef',
})

// Moving a portable folder to another drive or USB stick gives every directory a new dev+ino.
// Copying the whole root to a sibling and removing the original reproduces that on one filesystem.
const movePortableRoot = fixture => {
  const movedRoot = path.join(path.dirname(fixture.portableRoot), 'moved-portable')
  fs.cpSync(fixture.portableRoot, movedRoot, { recursive: true, verbatimSymlinks: true })
  fs.rmSync(fixture.portableRoot, { recursive: true, force: false })
  return {
    ...fixture,
    portableRoot: movedRoot,
    sourceRoot: path.join(movedRoot, 'userData', 'LxDatas'),
    profileRoot: path.join(movedRoot, 'profile'),
  }
}

// Simulates a drive change that happens to keep inode numbers: only the recorded devices differ.
const shiftRecordedDevices = (fixture, journalFile) => {
  const journalPath = path.join(fixture.portableRoot, journalFile)
  const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'))
  const shift = identity => ({ ...identity, dev: String(BigInt(identity.dev) + 1n) })
  journal.userDataIdentity = shift(journal.userDataIdentity)
  journal.sourceIdentity = shift(journal.sourceIdentity)
  journal.destinationIdentity = shift(journal.destinationIdentity)
  if (journal.retirement != null) {
    journal.retirement.sourceIdentity = { ...journal.sourceIdentity }
    journal.retirement.isolationIdentity = shift(journal.retirement.isolationIdentity)
  }
  fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2))
}

// Every path and file byte under root, except the ignored relative paths.
const snapshotTree = (root, ignored = []) => {
  const entries = []
  const visit = (absolutePath, relativePath) => {
    const stat = fs.lstatSync(absolutePath)
    if (stat.isSymbolicLink()) {
      entries.push(`${relativePath} -> ${fs.readlinkSync(absolutePath)}`)
    } else if (stat.isDirectory()) {
      entries.push(`${relativePath}/`)
      for (const name of fs.readdirSync(absolutePath).sort()) {
        const childPath = relativePath == '' ? name : path.join(relativePath, name)
        if (!ignored.includes(childPath)) visit(path.join(absolutePath, name), childPath)
      }
    } else {
      entries.push(`${relativePath}=${fs.readFileSync(absolutePath).toString('base64')}`)
    }
  }
  visit(root, '')
  return entries
}

// The whole fixture area around the portable root, so writes or deletions anywhere nearby show up.
const snapshotAroundPortableRoot = (fixture, journalFile) => snapshotTree(
  path.dirname(fixture.portableRoot),
  [path.join(path.basename(fixture.portableRoot), journalFile)],
)

const createCapturingLogger = () => {
  const entries = []
  return {
    entries,
    logger: {
      info(...args) { entries.push({ level: 'info', message: args.join(' ') }) },
      warn(...args) { entries.push({ level: 'warn', message: args.join(' ') }) },
      error(...args) { entries.push({ level: 'error', message: args.join(' ') }) },
    },
  }
}

const createDirectoryLink = (t, targetPath, linkPath) => {
  try {
    fs.symlinkSync(targetPath, linkPath, process.platform == 'win32' ? 'junction' : 'dir')
    return true
  } catch (error) {
    if (['EACCES', 'ENOSYS', 'ENOTSUP', 'EPERM'].includes(error.code)) {
      t.skip(`directory links are unavailable: ${error.code}`)
      return false
    }
    throw error
  }
}

afterEach(() => {
  try { delete require.cache[require.resolve(migrationModule)] } catch {}
  for (const fixture of fixtures.splice(0)) fixture.cleanup()
})

describe('portable profile migration journal', () => {
  it('durably records retirement-intent before moving LxDatas', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    const events = []

    const result = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterJournalWrite(journal) { events.push(journal.state) },
      beforeSourceRename() { events.push('rename') },
    })

    assert.equal(result.state, 'retired')
    assert.deepEqual(events.slice(0, 2), ['retirement-intent', 'rename'])
    assert.equal(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE).state, 'retired')
  })

  it('records an exact interrupted payload as retired-retained without deleting it', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    const interrupted = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterJournalWrite(journal) {
        if (journal.state == 'retirement-isolated') throw new Error('interrupt_after_isolation')
      },
    })
    assert.equal(interrupted.state, 'failed')
    const isolatedJournal = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const isolationPath = retirementIsolationPath(fixture, isolatedJournal)
    const payloadPath = path.join(isolationPath, 'payload')
    assert.equal(exists(payloadPath), true)

    const result = await migration.retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })

    assert.equal(result.state, 'failed')
    assert.equal(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE).state, 'retired-retained')
    assert.equal(exists(payloadPath), true)
  })

  it('finalizes retired-retained when the exact payload is removed and its private directory is empty', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterJournalWrite(journal) {
        if (journal.state == 'retirement-isolated') throw new Error('interrupt_after_isolation')
      },
    })
    await migration.retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })
    const retainedJournal = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const isolationPath = retirementIsolationPath(fixture, retainedJournal)
    fs.rmSync(path.join(isolationPath, 'payload'), { recursive: true, force: false })

    const result = await migration.retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-4' })

    assert.equal(result.state, 'retired')
    assert.equal(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE).state, 'retired')
    assert.deepEqual(fs.readdirSync(isolationPath), [])
  })

  it('recovers an exact empty retirement isolation after payload removal interrupts final journalling', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)

    const interrupted = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterRetirementPayloadRemoval() {
        throw new Error('interrupt_after_retirement_payload_removal')
      },
    })

    assert.equal(interrupted.state, 'failed')
    const isolatedJournal = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    assert.equal(isolatedJournal.state, 'retirement-isolated')
    const isolationPath = retirementIsolationPath(fixture, isolatedJournal)
    const isolationBeforeResume = fs.lstatSync(isolationPath, { bigint: true })
    assert.deepEqual(fs.readdirSync(isolationPath), [])
    assert.deepEqual(
      { dev: String(isolationBeforeResume.dev), ino: String(isolationBeforeResume.ino) },
      isolatedJournal.retirement.isolationIdentity,
    )

    const resumed = await migration.retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })

    assert.equal(resumed.state, 'retired')
    assert.equal(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE).state, 'retired')
    const isolationAfterResume = fs.lstatSync(isolationPath, { bigint: true })
    assert.deepEqual(fs.readdirSync(isolationPath), [])
    assert.deepEqual(
      { dev: String(isolationAfterResume.dev), ino: String(isolationAfterResume.ino) },
      isolatedJournal.retirement.isolationIdentity,
    )
  })

  it('revalidates destination evidence after payload removal before journalling retired', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    let movedProfileRoot

    const result = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterRetirementPayloadRemoval() {
        movedProfileRoot = replaceDirectoryWithSameContent(fixture.profileRoot)
      },
    })

    assert.equal(result.state, 'failed')
    const journal = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    assert.equal(journal.state, 'retirement-isolated')
    assert.deepEqual(fs.readdirSync(retirementIsolationPath(fixture, journal)), [])
    assert.equal(fs.readFileSync(path.join(fixture.profileRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(movedProfileRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('preserves a source replacement introduced at the retirement rename boundary', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const replacementRoot = `${fixture.sourceRoot}-replacement`
    const movedRoot = `${fixture.sourceRoot}-original`
    fs.mkdirSync(replacementRoot)
    fs.writeFileSync(path.join(replacementRoot, 'replacement'), 'must-survive')
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)

    const result = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      beforeSourceRename() {
        fs.renameSync(fixture.sourceRoot, movedRoot)
        fs.renameSync(replacementRoot, fixture.sourceRoot)
      },
    })

    assert.equal(result.state, 'failed')
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'replacement'), 'utf8'), 'must-survive')
    assert.equal(fs.readFileSync(path.join(movedRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('retains the isolated payload when a source replacement appears after isolation journalling', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    let isolationPath

    const result = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterJournalWrite(journal) {
        if (journal.state != 'retirement-isolated') return
        isolationPath = retirementIsolationPath(fixture, journal)
        fs.mkdirSync(fixture.sourceRoot)
        fs.writeFileSync(path.join(fixture.sourceRoot, 'replacement'), 'must-survive')
      },
    })

    assert.equal(result.state, 'failed')
    assert.equal(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE).state, 'retired-retained')
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'replacement'), 'utf8'), 'must-survive')
    assert.equal(fs.readFileSync(path.join(isolationPath, 'payload', 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('does not remove a foreign payload after the retirement isolation changes at the removal boundary', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    let isolationPath
    let isolationReads = 0
    let moveIsolationOnPayloadStat = false
    let movedIsolation
    const fsApi = {
      ...fs,
      readdirSync(target, options) {
        const entries = fs.readdirSync(target, options)
        if (target == isolationPath && ++isolationReads == 2) {
          moveIsolationOnPayloadStat = true
        }
        return entries
      },
      lstatSync(target, options) {
        const stat = fs.lstatSync(target, options)
        if (moveIsolationOnPayloadStat && target == path.join(isolationPath, 'payload')) {
          moveIsolationOnPayloadStat = false
          movedIsolation = `${isolationPath}-original`
          fs.renameSync(isolationPath, movedIsolation)
          fs.mkdirSync(path.join(isolationPath, 'payload'), { recursive: true })
          fs.writeFileSync(path.join(isolationPath, 'payload', 'foreign'), 'must-survive')
        }
        return stat
      },
    }

    const result = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      fsApi,
      afterJournalWrite(journal) {
        if (journal.state == 'retirement-isolated') {
          isolationPath = retirementIsolationPath(fixture, journal)
        }
      },
    })

    assert.equal(result.state, 'failed')
    assert.equal(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE).state, 'retired-retained')
    assert.equal(fs.readFileSync(path.join(movedIsolation, 'payload', 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(isolationPath, 'payload', 'foreign'), 'utf8'), 'must-survive')
  })

  it('resumes only the exact journal-bound empty retirement isolation', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    const interrupted = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterJournalWrite(journal) {
        if (journal.state == 'retirement-intent') throw new Error('interrupt_after_intent')
      },
    })
    assert.equal(interrupted.state, 'failed')
    const intentJournal = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const isolationPath = retirementIsolationPath(fixture, intentJournal)
    assert.deepEqual(fs.readdirSync(isolationPath), [])
    let observedIsolation

    const result = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-3',
      beforeSourceRename() { observedIsolation = isolationPath },
    })

    assert.equal(result.state, 'retired')
    assert.equal(observedIsolation, isolationPath)
  })

  it('abandons cleanup without deleting when the journal-bound retirement isolation identity changes between launches', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterJournalWrite(journal) {
        if (journal.state == 'retirement-intent') throw new Error('interrupt_after_intent')
      },
    })
    const intentJournal = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const isolationPath = retirementIsolationPath(fixture, intentJournal)
    const movedIsolation = `${isolationPath}-original`
    fs.renameSync(isolationPath, movedIsolation)
    fs.mkdirSync(isolationPath)

    const result = await migration.retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })

    assert.equal(result.state, 'cleanup-abandoned', result.error?.message)
    assert.deepEqual(result.retainedPaths, [fixture.sourceRoot, isolationPath])
    assert.deepEqual(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE), {
      ...intentJournal,
      state: 'cleanup-abandoned',
    })
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(exists(isolationPath), true)
    assert.equal(exists(movedIsolation), true)
  })

  it('fails closed when an empty retirement isolation identity changes during recovery inspection', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterRetirementPayloadRemoval() {
        throw new Error('interrupt_after_retirement_payload_removal')
      },
    })
    const isolatedJournal = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const isolationPath = retirementIsolationPath(fixture, isolatedJournal)
    const movedIsolation = `${isolationPath}-original`
    let replaced = false
    const fsApi = {
      ...fs,
      readdirSync(target, options) {
        if (!replaced && target == isolationPath) {
          replaced = true
          fs.renameSync(isolationPath, movedIsolation)
          fs.mkdirSync(isolationPath)
          return []
        }
        return fs.readdirSync(target, options)
      },
    }

    const result = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-3',
      fsApi,
    })

    assert.equal(result.state, 'failed')
    assert.equal(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE).state, 'retirement-isolated')
    assert.equal(exists(isolationPath), true)
    assert.equal(exists(movedIsolation), true)
  })

  it('abandons instead of finalizing an empty retirement isolation after the userData identity changes', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterRetirementPayloadRemoval() {
        throw new Error('interrupt_after_retirement_payload_removal')
      },
    })
    const isolatedJournal = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const userDataPath = path.dirname(fixture.sourceRoot)
    const movedUserData = `${userDataPath}-original`
    const isolationPath = retirementIsolationPath(fixture, isolatedJournal)
    const movedIsolation = path.join(movedUserData, isolatedJournal.retirement.isolationBasename)
    fs.renameSync(userDataPath, movedUserData)
    fs.mkdirSync(userDataPath)
    fs.renameSync(movedIsolation, isolationPath)

    const result = await migration.retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })

    assert.equal(result.state, 'cleanup-abandoned', result.error?.message)
    assert.deepEqual(result.retainedPaths, [isolationPath])
    assert.deepEqual(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE), {
      ...isolatedJournal,
      state: 'cleanup-abandoned',
    })
    assert.equal(exists(isolationPath), true)
    assert.equal(exists(movedUserData), true)
  })

  it('retains unexpected entries in the journal-bound private isolation', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterJournalWrite(journal) {
        if (journal.state == 'retirement-intent') throw new Error('interrupt_after_intent')
      },
    })
    const intentJournal = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const isolationPath = retirementIsolationPath(fixture, intentJournal)
    const unexpectedPath = path.join(isolationPath, 'unexpected')
    fs.writeFileSync(unexpectedPath, 'retain')

    const result = await migration.retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })

    assert.equal(result.state, 'failed')
    assert.equal(exists(fixture.sourceRoot), true)
    assert.equal(fs.readFileSync(unexpectedPath, 'utf8'), 'retain')
  })

  it('preserves unreferenced portable retirement isolations', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    const unreferencedPath = path.join(
      path.dirname(fixture.sourceRoot),
      '.lx-portable-retired-0123456789abcdef0123456789abcdef',
    )
    fs.mkdirSync(unreferencedPath)
    fs.writeFileSync(path.join(unreferencedPath, 'operator-data'), 'retain')

    const result = await migration.retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-2' })

    assert.equal(result.state, 'retired')
    assert.equal(fs.readFileSync(path.join(unreferencedPath, 'operator-data'), 'utf8'), 'retain')
  })

  it('upgrades an identity-bound version-1 journal only after exact source and destination reverify', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    const prepared = await migration.preparePortableProfile(fixture)
    const journalPath = path.join(fixture.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const versionOne = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    versionOne.version = 1
    delete versionOne.retirement
    fs.writeFileSync(journalPath, JSON.stringify(versionOne, null, 2))

    const resumed = await migration.preparePortableProfile({ ...fixture, runId: 'startup-2' })

    assert.equal(resumed.state, 'already-promoted')
    assert.equal(resumed.token.promotionRunId, prepared.token.promotionRunId)
    assert.deepEqual(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE), {
      ...versionOne,
      version: 2,
      preparationRunId: 'startup-2',
      retirement: null,
    })
  })

  it('abandons cleanup for an identity-bound version-1 journal after destination manifest mismatch', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await migration.preparePortableProfile(fixture)
    const journalPath = path.join(fixture.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const versionOne = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    versionOne.version = 1
    delete versionOne.retirement
    const versionOneRaw = JSON.stringify(versionOne, null, 2)
    fs.writeFileSync(journalPath, versionOneRaw)
    fs.writeFileSync(path.join(fixture.profileRoot, 'lx.data.db'), 'changed-destination')

    const result = await migration.preparePortableProfile({ ...fixture, runId: 'startup-2' })

    assert.equal(result.state, 'cleanup-abandoned', result.error?.message)
    assert.equal(result.token, undefined)
    assert.deepEqual(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE), {
      ...versionOne,
      version: 2,
      retirement: null,
      state: 'cleanup-abandoned',
    })
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(fixture.profileRoot, 'lx.data.db'), 'utf8'), 'changed-destination')
  })

  it('keeps an identity-bound version-1 typed journal read-only when its source is absent', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    const prepared = await migration.preparePortableProfile(fixture)
    await migration.acknowledgePortableProfileStartup(prepared.token)
    const journalPath = path.join(fixture.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const versionOne = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    versionOne.version = 1
    delete versionOne.retirement
    const versionOneRaw = JSON.stringify(versionOne, null, 2)
    fs.writeFileSync(journalPath, versionOneRaw)
    fs.rmSync(fixture.sourceRoot, { recursive: true, force: false })

    const result = await migration.preparePortableProfile({ ...fixture, runId: 'startup-2' })

    assert.equal(result.state, 'already-acknowledged')
    assert.equal(fs.readFileSync(journalPath, 'utf8'), versionOneRaw)
    const unchanged = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    assert.equal(unchanged.version, 1)
    assert.equal(unchanged.retirement, undefined)
  })

  it('abandons cleanup for a version-1 typed journal with an absent source and replaced userData identity', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    const prepared = await migration.preparePortableProfile(fixture)
    await migration.acknowledgePortableProfileStartup(prepared.token)
    const journalPath = path.join(fixture.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const versionOne = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    versionOne.version = 1
    delete versionOne.retirement
    const versionOneRaw = JSON.stringify(versionOne, null, 2)
    fs.writeFileSync(journalPath, versionOneRaw)
    fs.rmSync(fixture.sourceRoot, { recursive: true, force: false })
    const movedUserData = replaceDirectoryWithSameContent(path.dirname(fixture.sourceRoot))

    const result = await migration.preparePortableProfile({ ...fixture, runId: 'startup-2' })

    assert.equal(result.state, 'cleanup-abandoned', result.error?.message)
    assert.deepEqual(result.retainedPaths, [])
    assert.deepEqual(readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE), {
      ...versionOne,
      version: 2,
      retirement: null,
      state: 'cleanup-abandoned',
    })
    assert.equal(exists(movedUserData), true)
  })

  it('promotes only LxDatas and retains it through the acknowledged startup', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    fs.mkdirSync(path.join(fixture.portableRoot, 'userData', 'Session Storage'), { recursive: true })
    fs.writeFileSync(path.join(fixture.portableRoot, 'userData', 'Session Storage', 'session'), 'do-not-copy')
    fs.writeFileSync(path.join(fixture.portableRoot, 'userData', 'outside.txt'), 'do-not-copy')
    const {
      acknowledgePortableProfileStartup,
      preparePortableProfile,
      retireAcknowledgedPortableSource,
    } = require(migrationModule)

    const first = await preparePortableProfile(fixture)

    assert.equal(first.state, 'promoted')
    assert.equal(exists(fixture.sourceRoot), true)
    assert.equal(exists(path.join(fixture.profileRoot, 'lx.data.db')), true)
    assert.equal(exists(path.join(fixture.profileRoot, 'Session Storage')), false)
    assert.equal(exists(path.join(fixture.profileRoot, 'outside.txt')), false)

    const acknowledged = await acknowledgePortableProfileStartup(first.token)
    assert.equal(acknowledged.state, 'typed-only-acknowledged')
    assert.equal(exists(fixture.sourceRoot), true)
    assert.equal((await retireAcknowledgedPortableSource(fixture)).state, 'same-startup')
    assert.equal(exists(fixture.sourceRoot), true)

    const nextStartup = { ...fixture, runId: 'startup-2' }
    assert.equal((await retireAcknowledgedPortableSource(nextStartup)).state, 'retired')
    assert.equal(exists(fixture.sourceRoot), false)
    assert.equal(exists(path.join(fixture.portableRoot, 'userData')), true)
    assert.equal(fs.readFileSync(path.join(fixture.portableRoot, 'userData', 'outside.txt'), 'utf8'), 'do-not-copy')
  })

  it('leaves a fresh portable install untouched when no legacy LxDatas exists', async() => {
    const fixture = createFixture()
    const { preparePortableProfile } = require(migrationModule)

    const result = await preparePortableProfile(fixture)

    assert.equal(result.state, 'source-missing')
    assert.equal(exists(fixture.profileRoot), false)
    assert.equal(result.token, undefined)
  })

  it('reclaims a failed owned stage and succeeds on retry', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const { preparePortableProfile } = require(migrationModule)
    let interrupted = true
    let stagePath
    const fsApi = {
      ...fs,
      mkdtempSync(prefix) {
        stagePath = fs.mkdtempSync(prefix)
        return stagePath
      },
      write(descriptor, buffer, offset, length, position, callback) {
        if (interrupted) return process.nextTick(callback, new Error('copy interrupted'))
        return fs.write(descriptor, buffer, offset, length, position, callback)
      },
    }

    const first = await preparePortableProfile({ ...fixture, fsApi })
    assert.equal(first.state, 'failed')
    assert.equal(exists(stagePath), false)
    interrupted = false

    const second = await preparePortableProfile(fixture)
    assert.equal(second.state, 'promoted')
    assert.equal(exists(stagePath), false)
    assert.equal(fs.readFileSync(path.join(fixture.profileRoot, 'nested', 'config.json'), 'utf8'), '{"theme":"dark"}')
  })

  it('fails while the real migration lease is held and succeeds after release', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const { PORTABLE_PROFILE_LOCK_FILE, preparePortableProfile } = require(migrationModule)
    const { acquireMigrationLease, releaseMigrationLease } = require('../../src/main/migration/migrationLease')
    const lockPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_LOCK_FILE)
    const lease = await acquireMigrationLease({ rootPath: fixture.portableRoot, lockPath, logger: silentLogger })

    const blocked = await preparePortableProfile(fixture)
    assert.equal(blocked.state, 'failed')
    assert.equal(exists(lockPath), true)
    assert.equal(exists(fixture.profileRoot), false)

    await releaseMigrationLease(lease)
    const recovered = await preparePortableProfile(fixture)
    assert.equal(recovered.state, 'promoted')
    assert.equal(exists(lockPath), false)
  })

  it('refuses a non-empty destination without a valid matching journal', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    fs.mkdirSync(fixture.profileRoot)
    fs.writeFileSync(path.join(fixture.profileRoot, 'collision.txt'), 'unowned')
    const { preparePortableProfile } = require(migrationModule)

    const result = await preparePortableProfile(fixture)

    assert.equal(result.state, 'failed')
    assert.match(result.error.message, /destination/i)
    assert.equal(fs.readFileSync(path.join(fixture.profileRoot, 'collision.txt'), 'utf8'), 'unowned')
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('does not promote a copy when the source mutates and succeeds from the new source on retry', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const databasePath = path.join(fixture.sourceRoot, 'lx.data.db')
    const { preparePortableProfile } = require(migrationModule)
    let mutate = true
    const fsApi = {
      ...fs,
      write(descriptor, buffer, offset, length, position, callback) {
        fs.write(descriptor, buffer, offset, length, position, (error, ...values) => {
          if (mutate) fs.writeFileSync(databasePath, 'database-v2')
          callback(error, ...values)
        })
      },
    }

    const first = await preparePortableProfile({ ...fixture, fsApi })
    assert.equal(first.state, 'failed')
    assert.equal(exists(fixture.profileRoot), false)
    mutate = false

    const second = await preparePortableProfile({ ...fixture, fsApi })
    assert.equal(second.state, 'promoted')
    assert.equal(fs.readFileSync(path.join(fixture.profileRoot, 'lx.data.db'), 'utf8'), 'database-v2')
  })

  it('rejects a linked source entry without reading or modifying its target', async t => {
    const fixture = createFixture()
    seedSource(fixture)
    const externalRoot = path.join(fixture.portableRoot, 'external')
    fs.mkdirSync(externalRoot)
    fs.writeFileSync(path.join(externalRoot, 'sentinel'), 'external')
    if (!createDirectoryLink(t, externalRoot, path.join(fixture.sourceRoot, 'linked'))) return
    const { preparePortableProfile } = require(migrationModule)

    const result = await preparePortableProfile(fixture)

    assert.equal(result.state, 'failed')
    assert.equal(exists(fixture.profileRoot), false)
    assert.equal(fs.readFileSync(path.join(externalRoot, 'sentinel'), 'utf8'), 'external')
  })

  it('serializes two creators so only one promotion owns the destination', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const { preparePortableProfile } = require(migrationModule)
    let second
    const first = preparePortableProfile({
      ...fixture,
      logger: {
        ...silentLogger,
        info(message) {
          if (!message.startsWith('Migrated portable profile to ')) return
          // Start the competing creator while the successful owner still holds
          // its lease, after slow copying/hashing has completed. The production
          // contention budget is deliberately bounded, not a migration timeout.
          assert.equal(exists(path.join(fixture.portableRoot, '.portable-profile-migration.lock')), true)
          second = preparePortableProfile({ ...fixture, runId: 'startup-2' })
        },
      },
    })
    const firstResult = await first
    assert.ok(second, 'the competing creator must start before the first lease release')
    const results = [firstResult, await second]

    assert.deepEqual(results.map(result => result.state).sort(), ['already-promoted', 'promoted'], JSON.stringify(results.map(({ state, error }) => ({ state, code: error?.code, message: error?.message }))))
    assert.equal((await preparePortableProfile({ ...fixture, runId: 'startup-3' })).state, 'already-promoted')
    assert.equal(fs.readFileSync(path.join(fixture.profileRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('fails a bounded contender without promoting while another creator still owns the lease', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const { preparePortableProfile } = require(migrationModule)
    let releaseRead
    let startedRead
    const reading = new Promise(resolve => { startedRead = resolve })
    const gate = new Promise(resolve => { releaseRead = resolve })
    let gated = false
    const fsApi = {
      ...fs,
      read(...args) {
        if (gated) return fs.read(...args)
        gated = true
        startedRead()
        gate.then(() => fs.read(...args))
      },
    }
    const first = preparePortableProfile({ ...fixture, fsApi })
    await reading
    try {
      const second = await preparePortableProfile({ ...fixture, runId: 'startup-2' })
      assert.equal(second.state, 'failed')
      assert.equal(second.error.code, 'ELOCKED')
      assert.equal(exists(fixture.profileRoot), false, 'the contender cannot promote while the owner is held')
    } finally {
      releaseRead()
      assert.equal((await first).state, 'promoted')
    }
    assert.equal((await preparePortableProfile({ ...fixture, runId: 'startup-3' })).state, 'already-promoted')
  })

  it('keeps a destination collision after the promotion journal fail-closed on retry and acknowledgement', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      PORTABLE_PROFILE_JOURNAL_FILE,
      PORTABLE_PROFILE_RECEIPT_FILE,
      acknowledgePortableProfileStartup,
      preparePortableProfile,
    } = require(migrationModule)
    let destinationChecks = 0
    const fsApi = {
      ...fs,
      existsSync(target) {
        if (target == fixture.profileRoot && ++destinationChecks == 2) {
          fs.mkdirSync(fixture.profileRoot)
          fs.writeFileSync(path.join(fixture.profileRoot, 'collision.txt'), 'unowned')
        }
        return fs.existsSync(target)
      },
    }

    const collision = await preparePortableProfile({ ...fixture, fsApi })

    assert.equal(collision.state, 'failed')
    assert.equal(fs.readFileSync(path.join(fixture.profileRoot, 'collision.txt'), 'utf8'), 'unowned')
    const retry = await preparePortableProfile({ ...fixture, runId: 'startup-2' })
    assert.equal(retry.state, 'failed')
    assert.equal(retry.token, undefined)

    const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
    const receipt = JSON.parse(fs.readFileSync(
      path.join(fixture.portableRoot, PORTABLE_PROFILE_RECEIPT_FILE),
      'utf8',
    ))
    assert.equal(exists(journalPath), false)
    await assert.rejects(acknowledgePortableProfileStartup({
      version: 1,
      portableRoot: fixture.portableRoot,
      promotionRunId: receipt.promotionRunId,
      startupRunId: receipt.preparationRunId,
      destinationIdentity: receipt.destinationIdentity,
    }), /ENOENT|token|journal|destination/i)
    assert.equal(exists(journalPath), false)
  })

  it('finalizes a post-rename receipt without claiming an unreferenced owned stage', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      PORTABLE_PROFILE_JOURNAL_FILE,
      PORTABLE_PROFILE_RECEIPT_FILE,
      PORTABLE_PROFILE_STAGE_PREFIX,
      preparePortableProfile,
    } = require(migrationModule)
    const { STAGE_MARKER_FILE } = require('../../src/main/migration/guardedDirectoryMigration.js')
    assert.equal((await preparePortableProfile(fixture)).state, 'promoted')
    const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'))
    fs.unlinkSync(journalPath)
    fs.writeFileSync(path.join(fixture.portableRoot, PORTABLE_PROFILE_RECEIPT_FILE), JSON.stringify({
      version: 1,
      sourceManifestHash: journal.sourceManifestHash,
      destinationManifestHash: journal.destinationManifestHash,
      userDataIdentity: journal.userDataIdentity,
      sourceIdentity: journal.sourceIdentity,
      destinationIdentity: journal.destinationIdentity,
      promotionRunId: journal.promotionRunId,
      preparationRunId: journal.preparationRunId,
      nonce: '0123456789abcdef0123456789abcdef',
    }))
    const stagePath = fs.mkdtempSync(path.join(fixture.portableRoot, PORTABLE_PROFILE_STAGE_PREFIX))
    const stageIdentity = fs.lstatSync(stagePath)
    fs.writeFileSync(path.join(stagePath, STAGE_MARKER_FILE), JSON.stringify({
      version: 1,
      nonce: 'abcdef0123456789abcdef0123456789',
      runId: journal.promotionRunId,
      directoryIdentity: { dev: String(stageIdentity.dev), ino: String(stageIdentity.ino) },
    }))

    const retry = await preparePortableProfile({ ...fixture, runId: 'startup-2' })

    assert.equal(retry.state, 'already-promoted')
    assert.equal(exists(stagePath), true)
    assert.equal(exists(path.join(fixture.portableRoot, PORTABLE_PROFILE_RECEIPT_FILE)), false)
    assert.equal(JSON.parse(fs.readFileSync(journalPath, 'utf8')).state, 'promoted')
  })

  it('keeps a valid legacy promoted journal usable without issuing deletion authority', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      PORTABLE_PROFILE_JOURNAL_FILE,
      preparePortableProfile,
      retireAcknowledgedPortableSource,
    } = require(migrationModule)
    assert.equal((await preparePortableProfile(fixture)).state, 'promoted')
    const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'))
    const legacyRaw = JSON.stringify(legacyJournalFrom(journal), null, 2)
    fs.writeFileSync(journalPath, legacyRaw)

    const resumed = await preparePortableProfile({ ...fixture, runId: 'startup-2' })

    assert.equal(resumed.state, 'already-promoted')
    assert.equal(resumed.token, undefined)
    assert.equal(exists(fixture.sourceRoot), true)
    assert.equal(fs.readFileSync(journalPath, 'utf8'), legacyRaw)
    assert.equal((await retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })).state, 'not-acknowledged')
  })

  it('keeps a legacy typed-only journal usable without deletion authority', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      PORTABLE_PROFILE_JOURNAL_FILE,
      acknowledgePortableProfileStartup,
      preparePortableProfile,
      retireAcknowledgedPortableSource,
    } = require(migrationModule)
    const promoted = await preparePortableProfile(fixture)
    await acknowledgePortableProfileStartup(promoted.token)
    const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'))
    const legacyRaw = JSON.stringify(legacyJournalFrom(journal), null, 2)
    fs.writeFileSync(journalPath, legacyRaw)

    const firstLaterRun = await retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-2' })

    assert.equal(firstLaterRun.state, 'not-acknowledged')
    assert.equal(exists(fixture.sourceRoot), true)
    const prepared = await preparePortableProfile({ ...fixture, runId: 'startup-2' })
    assert.equal(prepared.state, 'already-acknowledged')
    assert.equal(prepared.token, undefined)
    assert.equal(fs.readFileSync(journalPath, 'utf8'), legacyRaw)
    assert.equal((await retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })).state, 'not-acknowledged')
    assert.equal(exists(fixture.sourceRoot), true)
  })

  it('recovers a legacy pending receipt without creating deletion authority', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      PORTABLE_PROFILE_JOURNAL_FILE,
      PORTABLE_PROFILE_RECEIPT_FILE,
      PORTABLE_PROFILE_STAGE_PREFIX,
      preparePortableProfile,
      retireAcknowledgedPortableSource,
    } = require(migrationModule)
    const { STAGE_MARKER_FILE } = require('../../src/main/migration/guardedDirectoryMigration.js')
    assert.equal((await preparePortableProfile(fixture)).state, 'promoted')
    const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'))
    fs.unlinkSync(journalPath)
    const receiptPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_RECEIPT_FILE)
    fs.writeFileSync(receiptPath, JSON.stringify(legacyReceiptFrom(journal), null, 2))
    const stagePath = fs.mkdtempSync(path.join(fixture.portableRoot, PORTABLE_PROFILE_STAGE_PREFIX))
    const stageIdentity = fs.lstatSync(stagePath)
    fs.writeFileSync(path.join(stagePath, STAGE_MARKER_FILE), JSON.stringify({
      version: 1,
      nonce: 'abcdef0123456789abcdef0123456789',
      runId: journal.promotionRunId,
      directoryIdentity: { dev: String(stageIdentity.dev), ino: String(stageIdentity.ino) },
    }))

    const recovered = await preparePortableProfile({ ...fixture, runId: 'startup-2' })

    assert.equal(recovered.state, 'already-promoted')
    assert.equal(exists(fixture.sourceRoot), true)
    assert.equal(exists(receiptPath), false)
    assert.equal(exists(stagePath), true)
    assert.equal(recovered.token, undefined)
    const recoveredJournal = JSON.parse(fs.readFileSync(journalPath, 'utf8'))
    assert.equal(recoveredJournal.userDataIdentity, undefined)
    assert.equal(recoveredJournal.sourceIdentity, undefined)
    assert.equal(recoveredJournal.version, 1)
    assert.equal(recoveredJournal.state, 'promoted')
    assert.equal((await retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })).state, 'not-acknowledged')
    assert.equal(exists(fixture.sourceRoot), true)
  })

  for (const target of ['source', 'userData']) {
    it(`preserves same-content ${target} replacement present before legacy journal handling`, async() => {
      const fixture = createFixture()
      seedSource(fixture)
      const {
        PORTABLE_PROFILE_JOURNAL_FILE,
        acknowledgePortableProfileStartup,
        preparePortableProfile,
        retireAcknowledgedPortableSource,
      } = require(migrationModule)
      assert.equal((await preparePortableProfile(fixture)).state, 'promoted')
      const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
      const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'))
      fs.writeFileSync(journalPath, JSON.stringify(legacyJournalFrom(journal), null, 2))
      const replacementTarget = target == 'source' ? fixture.sourceRoot : path.dirname(fixture.sourceRoot)
      const originalRoot = replaceDirectoryWithSameContent(replacementTarget)

      const resumed = await preparePortableProfile({ ...fixture, runId: 'startup-2' })
      if (resumed.token != null) await acknowledgePortableProfileStartup(resumed.token)
      const retirement = await retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })

      assert.equal(retirement.state, 'not-acknowledged')
      assert.equal(resumed.token, undefined)
      assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
      const originalDatabase = target == 'source'
        ? path.join(originalRoot, 'lx.data.db')
        : path.join(originalRoot, 'LxDatas', 'lx.data.db')
      assert.equal(fs.readFileSync(originalDatabase, 'utf8'), 'database-v1')
    })

    it(`preserves same-content ${target} replacement present before legacy receipt recovery`, async() => {
      const fixture = createFixture()
      seedSource(fixture)
      const {
        PORTABLE_PROFILE_JOURNAL_FILE,
        PORTABLE_PROFILE_RECEIPT_FILE,
        acknowledgePortableProfileStartup,
        preparePortableProfile,
        retireAcknowledgedPortableSource,
      } = require(migrationModule)
      assert.equal((await preparePortableProfile(fixture)).state, 'promoted')
      const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
      const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'))
      fs.unlinkSync(journalPath)
      fs.writeFileSync(
        path.join(fixture.portableRoot, PORTABLE_PROFILE_RECEIPT_FILE),
        JSON.stringify(legacyReceiptFrom(journal), null, 2),
      )
      const replacementTarget = target == 'source' ? fixture.sourceRoot : path.dirname(fixture.sourceRoot)
      const originalRoot = replaceDirectoryWithSameContent(replacementTarget)

      const recovered = await preparePortableProfile({ ...fixture, runId: 'startup-2' })
      if (recovered.token != null) await acknowledgePortableProfileStartup(recovered.token)
      const retirement = await retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })

      assert.equal(retirement.state, 'not-acknowledged')
      assert.equal(recovered.token, undefined)
      assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
      const originalDatabase = target == 'source'
        ? path.join(originalRoot, 'lx.data.db')
        : path.join(originalRoot, 'LxDatas', 'lx.data.db')
      assert.equal(fs.readFileSync(originalDatabase, 'utf8'), 'database-v1')
    })
  }

  it('fails closed on an ambiguous legacy receipt beside a bound journal', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      PORTABLE_PROFILE_JOURNAL_FILE,
      PORTABLE_PROFILE_RECEIPT_FILE,
      preparePortableProfile,
    } = require(migrationModule)
    assert.equal((await preparePortableProfile(fixture)).state, 'promoted')
    const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
    const receiptPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_RECEIPT_FILE)
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'))
    fs.writeFileSync(receiptPath, JSON.stringify(legacyReceiptFrom(journal), null, 2))
    fs.rmSync(fixture.profileRoot, { recursive: true, force: false })

    const result = await preparePortableProfile({ ...fixture, runId: 'startup-2' })

    assert.equal(result.state, 'failed')
    assert.equal(exists(fixture.sourceRoot), true)
    assert.equal(exists(journalPath), true)
    assert.equal(exists(receiptPath), true)
  })

  it('does not enrich a legacy journal when its recorded source manifest no longer matches', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const { PORTABLE_PROFILE_JOURNAL_FILE, preparePortableProfile } = require(migrationModule)
    assert.equal((await preparePortableProfile(fixture)).state, 'promoted')
    const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'))
    const legacyRaw = JSON.stringify(legacyJournalFrom(journal), null, 2)
    fs.writeFileSync(journalPath, legacyRaw)
    fs.writeFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'changed-before-upgrade')

    const result = await preparePortableProfile({ ...fixture, runId: 'startup-2' })

    // Legacy records never carry deletion authority, so the mismatch only stops the upgrade.
    assert.equal(result.state, 'cleanup-abandoned', result.error?.message)
    assert.equal(result.token, undefined)
    assert.equal(fs.readFileSync(journalPath, 'utf8'), legacyRaw)
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'changed-before-upgrade')
  })

  it('rejects acknowledgement tokens that do not match the recorded promotion', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      PORTABLE_PROFILE_JOURNAL_FILE,
      acknowledgePortableProfileStartup,
      preparePortableProfile,
    } = require(migrationModule)
    const promoted = await preparePortableProfile(fixture)
    const mismatched = { ...promoted.token, promotionRunId: 'wrong-promotion' }

    await assert.rejects(acknowledgePortableProfileStartup(mismatched), /token/i)

    const journal = JSON.parse(fs.readFileSync(path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE), 'utf8'))
    assert.equal(journal.state, 'promoted')
    assert.equal(journal.acknowledgementRunId, null)
    assert.equal(exists(fixture.sourceRoot), true)
  })

  for (const replacement of ['changed-content', 'same-content']) {
    it(`rejects ${replacement} destination replacement before acknowledgement without changing the journal`, async() => {
      const fixture = createFixture()
      seedSource(fixture)
      const movedProfileRoot = `${fixture.profileRoot}-moved`
      const {
        PORTABLE_PROFILE_JOURNAL_FILE,
        acknowledgePortableProfileStartup,
        preparePortableProfile,
      } = require(migrationModule)
      const promoted = await preparePortableProfile(fixture)
      const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
      const journalBeforeAcknowledgement = fs.readFileSync(journalPath, 'utf8')
      fs.renameSync(fixture.profileRoot, movedProfileRoot)
      fs.cpSync(movedProfileRoot, fixture.profileRoot, { recursive: true })
      if (replacement == 'changed-content') {
        fs.writeFileSync(path.join(fixture.profileRoot, 'lx.data.db'), 'replacement-database')
      }

      await assert.rejects(acknowledgePortableProfileStartup(promoted.token), /identity|destination|token/i)

      assert.equal(fs.readFileSync(journalPath, 'utf8'), journalBeforeAcknowledgement)
      assert.equal(exists(fixture.sourceRoot), true)
    })
  }

  it('rejects same-content source replacement before acknowledgement', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      PORTABLE_PROFILE_JOURNAL_FILE,
      acknowledgePortableProfileStartup,
      preparePortableProfile,
    } = require(migrationModule)
    const promoted = await preparePortableProfile(fixture)
    const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
    const journalBeforeAcknowledgement = fs.readFileSync(journalPath, 'utf8')
    const originalSourceRoot = replaceDirectoryWithSameContent(fixture.sourceRoot)

    await assert.rejects(acknowledgePortableProfileStartup(promoted.token), /source|identity|ownership/i)

    assert.equal(fs.readFileSync(journalPath, 'utf8'), journalBeforeAcknowledgement)
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(originalSourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('rejects same-content userData ancestry replacement before acknowledgement', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const userDataRoot = path.dirname(fixture.sourceRoot)
    const {
      PORTABLE_PROFILE_JOURNAL_FILE,
      acknowledgePortableProfileStartup,
      preparePortableProfile,
    } = require(migrationModule)
    const promoted = await preparePortableProfile(fixture)
    const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
    const journalBeforeAcknowledgement = fs.readFileSync(journalPath, 'utf8')
    const originalUserDataRoot = replaceDirectoryWithSameContent(userDataRoot)

    await assert.rejects(acknowledgePortableProfileStartup(promoted.token), /userData|identity|ownership/i)

    assert.equal(fs.readFileSync(journalPath, 'utf8'), journalBeforeAcknowledgement)
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(originalUserDataRoot, 'LxDatas', 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('rejects a token whose startup run ID changed without changing the journal', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      PORTABLE_PROFILE_JOURNAL_FILE,
      acknowledgePortableProfileStartup,
      preparePortableProfile,
    } = require(migrationModule)
    const promoted = await preparePortableProfile(fixture)
    const journalPath = path.join(fixture.portableRoot, PORTABLE_PROFILE_JOURNAL_FILE)
    const journalBeforeAcknowledgement = fs.readFileSync(journalPath, 'utf8')

    await assert.rejects(acknowledgePortableProfileStartup({
      ...promoted.token,
      startupRunId: 'changed-startup-run',
    }), /token|startup|preparation/i)

    assert.equal(fs.readFileSync(journalPath, 'utf8'), journalBeforeAcknowledgement)
    assert.equal(exists(fixture.sourceRoot), true)
  })

  it('checkpoints the typed destination manifest after an interrupted promoted startup retries', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      acknowledgePortableProfileStartup,
      preparePortableProfile,
      retireAcknowledgedPortableSource,
    } = require(migrationModule)
    assert.equal((await preparePortableProfile(fixture)).state, 'promoted')
    fs.writeFileSync(path.join(fixture.profileRoot, 'lx.data.db'), 'typed-schema-v7')

    const retry = await preparePortableProfile({ ...fixture, runId: 'startup-2' })

    assert.equal(retry.state, 'already-promoted')
    assert.equal(await acknowledgePortableProfileStartup(retry.token).then(result => result.state), 'typed-only-acknowledged')
    assert.equal((await retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-2' })).state, 'same-startup')
    assert.equal((await retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })).state, 'retired')
    assert.equal(fs.readFileSync(path.join(fixture.profileRoot, 'lx.data.db'), 'utf8'), 'typed-schema-v7')
  })

  it('abandons cleanup and keeps the source when either recorded manifest changes before retirement', async() => {
    for (const mutation of ['source', 'destination']) {
      const fixture = createFixture()
      seedSource(fixture)
      const {
        PORTABLE_PROFILE_JOURNAL_FILE,
        acknowledgePortableProfileStartup,
        preparePortableProfile,
        retireAcknowledgedPortableSource,
      } = require(migrationModule)
      const promoted = await preparePortableProfile(fixture)
      await acknowledgePortableProfileStartup(promoted.token)
      const changedRoot = mutation == 'source' ? fixture.sourceRoot : fixture.profileRoot
      fs.writeFileSync(path.join(changedRoot, 'lx.data.db'), `${mutation}-changed`)

      const result = await retireAcknowledgedPortableSource({ ...fixture, runId: `later-${mutation}` })

      assert.equal(result.state, 'cleanup-abandoned', `${mutation}: ${result.error?.message}`)
      assert.equal(readJournal(fixture, PORTABLE_PROFILE_JOURNAL_FILE).state, 'cleanup-abandoned', mutation)
      assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'),
        mutation == 'source' ? 'source-changed' : 'database-v1', mutation)
      const prepared = await preparePortableProfile({ ...fixture, runId: `later-${mutation}` })
      assert.equal(prepared.state, 'cleanup-abandoned', mutation)
      assert.equal(prepared.token, undefined, mutation)
    }
  })

  it('abandons cleanup after same-content source replacement before later-start retirement', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const {
      acknowledgePortableProfileStartup,
      preparePortableProfile,
      retireAcknowledgedPortableSource,
    } = require(migrationModule)
    const promoted = await preparePortableProfile(fixture)
    await acknowledgePortableProfileStartup(promoted.token)
    const originalSourceRoot = replaceDirectoryWithSameContent(fixture.sourceRoot)

    const result = await retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-2' })

    assert.equal(result.state, 'cleanup-abandoned', result.error?.message)
    assert.deepEqual(result.retainedPaths, [fixture.sourceRoot])
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(originalSourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('abandons cleanup after same-content userData ancestry replacement before later-start retirement', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const userDataRoot = path.dirname(fixture.sourceRoot)
    const {
      acknowledgePortableProfileStartup,
      preparePortableProfile,
      retireAcknowledgedPortableSource,
    } = require(migrationModule)
    const promoted = await preparePortableProfile(fixture)
    await acknowledgePortableProfileStartup(promoted.token)
    const originalUserDataRoot = replaceDirectoryWithSameContent(userDataRoot)

    const result = await retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-2' })

    assert.equal(result.state, 'cleanup-abandoned', result.error?.message)
    assert.deepEqual(result.retainedPaths, [fixture.sourceRoot])
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(originalUserDataRoot, 'LxDatas', 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('revalidates source identity after the final retirement race boundary', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const replacementRoot = `${fixture.sourceRoot}-replacement`
    const movedRoot = `${fixture.sourceRoot}-moved`
    fs.mkdirSync(replacementRoot)
    fs.writeFileSync(path.join(replacementRoot, 'replacement'), 'must-survive')
    const {
      acknowledgePortableProfileStartup,
      preparePortableProfile,
      retireAcknowledgedPortableSource,
    } = require(migrationModule)
    const promoted = await preparePortableProfile(fixture)
    await acknowledgePortableProfileStartup(promoted.token)

    const result = await retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      beforeSourceRetirement() {
        fs.renameSync(fixture.sourceRoot, movedRoot)
        fs.renameSync(replacementRoot, fixture.sourceRoot)
      },
    })

    assert.equal(result.state, 'failed')
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'replacement'), 'utf8'), 'must-survive')
    assert.equal(fs.readFileSync(path.join(movedRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('revalidates same-content destination identity after the final retirement race boundary', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const movedProfileRoot = `${fixture.profileRoot}-moved`
    const {
      acknowledgePortableProfileStartup,
      preparePortableProfile,
      retireAcknowledgedPortableSource,
    } = require(migrationModule)
    const promoted = await preparePortableProfile(fixture)
    await acknowledgePortableProfileStartup(promoted.token)

    const result = await retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      beforeSourceRetirement() {
        fs.renameSync(fixture.profileRoot, movedProfileRoot)
        fs.mkdirSync(path.join(fixture.profileRoot, 'nested'), { recursive: true })
        fs.copyFileSync(path.join(movedProfileRoot, 'lx.data.db'), path.join(fixture.profileRoot, 'lx.data.db'))
        fs.copyFileSync(
          path.join(movedProfileRoot, 'nested', 'config.json'),
          path.join(fixture.profileRoot, 'nested', 'config.json'),
        )
      },
    })

    assert.equal(result.state, 'failed')
    assert.equal(exists(fixture.sourceRoot), true)
    assert.equal(fs.readFileSync(path.join(fixture.profileRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(movedProfileRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })
})

describe('portable profile cleanup abandonment', () => {
  const interruptRetirementAfter = async(migration, fixture, state) => {
    const interrupted = await migration.retireAcknowledgedPortableSource({
      ...fixture,
      runId: 'startup-2',
      afterJournalWrite(journal) {
        if (journal.state == state) throw new Error(`interrupt_after_${state}`)
      },
    })
    assert.equal(interrupted.state, 'failed')
    return readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
  }

  const assertLaterLaunchesContinue = async(migration, fixture, runIds) => {
    for (const runId of runIds) {
      const retirement = await migration.retireAcknowledgedPortableSource({ ...fixture, runId })
      assert.equal(retirement.state, 'cleanup-abandoned', `${runId}: ${retirement.error?.message}`)
      const preparation = await migration.preparePortableProfile({ ...fixture, runId })
      assert.equal(preparation.state, 'cleanup-abandoned', `${runId}: ${preparation.error?.message}`)
      assert.equal(preparation.token, undefined, runId)
    }
  }

  it('abandons cleanup of a promoted profile after the portable folder moves and keeps LxDatas untouched', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    assert.equal((await migration.preparePortableProfile(fixture)).state, 'promoted')
    // The acknowledgement never ran (for example the cache was unavailable), but the profile was used.
    fs.writeFileSync(path.join(fixture.profileRoot, 'lx.data.db'), 'typed-schema-v7')
    const moved = movePortableRoot(fixture)
    const before = snapshotAroundPortableRoot(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const { entries, logger } = createCapturingLogger()

    const retirement = await migration.retireAcknowledgedPortableSource({ ...moved, runId: 'startup-2', logger })
    const preparation = await migration.preparePortableProfile({ ...moved, runId: 'startup-2', logger })

    assert.equal(retirement.state, 'not-acknowledged')
    assert.equal(preparation.state, 'cleanup-abandoned', preparation.error?.message)
    assert.equal(preparation.token, undefined)
    assert.equal(preparation.destinationPath, moved.profileRoot)
    assert.deepEqual(preparation.retainedPaths, [moved.sourceRoot])
    const journal = readJournal(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    assert.equal(journal.version, 2)
    assert.equal(journal.state, 'cleanup-abandoned')
    assert.equal(journal.acknowledgementRunId, null)
    assert.equal(journal.retirement, null)
    const warnings = entries.filter(entry => entry.level == 'warn')
    assert.equal(warnings.length, 1)
    assert.ok(warnings[0].message.includes(moved.sourceRoot), warnings[0].message)
    assert.ok(warnings[0].message.includes(moved.profileRoot), warnings[0].message)

    await assertLaterLaunchesContinue(migration, moved, ['startup-3', 'startup-4'])
    assert.deepEqual(snapshotAroundPortableRoot(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE), before)
    assert.equal(fs.readFileSync(path.join(moved.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(moved.profileRoot, 'lx.data.db'), 'utf8'), 'typed-schema-v7')
  })

  it('abandons retirement of an acknowledged profile after the portable folder moves', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    const acknowledgedJournal = readJournal(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const moved = movePortableRoot(fixture)
    const before = snapshotAroundPortableRoot(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const { entries, logger } = createCapturingLogger()

    const retirement = await migration.retireAcknowledgedPortableSource({ ...moved, runId: 'startup-2', logger })
    const preparation = await migration.preparePortableProfile({ ...moved, runId: 'startup-2', logger })

    assert.equal(retirement.state, 'cleanup-abandoned', retirement.error?.message)
    assert.deepEqual(retirement.retainedPaths, [moved.sourceRoot])
    assert.equal(preparation.state, 'cleanup-abandoned', preparation.error?.message)
    assert.equal(preparation.token, undefined)
    assert.deepEqual(readJournal(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE), {
      ...acknowledgedJournal,
      state: 'cleanup-abandoned',
    })
    assert.equal(entries.filter(entry => entry.level == 'warn').length, 1)
    await assertLaterLaunchesContinue(migration, moved, ['startup-3'])
    assert.deepEqual(snapshotAroundPortableRoot(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE), before)
  })

  it('abandons an interrupted retirement intent after the portable folder moves', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    const intentJournal = await interruptRetirementAfter(migration, fixture, 'retirement-intent')
    const moved = movePortableRoot(fixture)
    const isolationPath = retirementIsolationPath(moved, intentJournal)
    const before = snapshotAroundPortableRoot(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE)

    const retirement = await migration.retireAcknowledgedPortableSource({ ...moved, runId: 'startup-3' })

    assert.equal(retirement.state, 'cleanup-abandoned', retirement.error?.message)
    assert.deepEqual(retirement.retainedPaths, [moved.sourceRoot, isolationPath])
    assert.deepEqual(readJournal(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE), {
      ...intentJournal,
      state: 'cleanup-abandoned',
    })
    await assertLaterLaunchesContinue(migration, moved, ['startup-3', 'startup-4'])
    assert.deepEqual(snapshotAroundPortableRoot(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE), before)
  })

  it('keeps an isolated retirement payload when the portable folder moves before it is reclaimed', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    const isolatedJournal = await interruptRetirementAfter(migration, fixture, 'retirement-isolated')
    const moved = movePortableRoot(fixture)
    const isolationPath = retirementIsolationPath(moved, isolatedJournal)
    const before = snapshotAroundPortableRoot(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    const { entries, logger } = createCapturingLogger()

    const retirement = await migration.retireAcknowledgedPortableSource({ ...moved, runId: 'startup-3', logger })

    assert.equal(retirement.state, 'cleanup-abandoned', retirement.error?.message)
    assert.deepEqual(retirement.retainedPaths, [isolationPath])
    assert.ok(entries.some(entry => entry.level == 'warn' && entry.message.includes(isolationPath)))
    assert.equal(readJournal(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE).state, 'cleanup-abandoned')
    assert.equal(fs.readFileSync(path.join(isolationPath, 'payload', 'lx.data.db'), 'utf8'), 'database-v1')
    await assertLaterLaunchesContinue(migration, moved, ['startup-4'])
    assert.deepEqual(snapshotAroundPortableRoot(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE), before)
  })

  it('abandons cleanup when only the recorded devices differ', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    shiftRecordedDevices(fixture, migration.PORTABLE_PROFILE_JOURNAL_FILE)

    const retirement = await migration.retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-2' })

    assert.equal(retirement.state, 'cleanup-abandoned', retirement.error?.message)
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    await assertLaterLaunchesContinue(migration, fixture, ['startup-3'])
  })

  it('fails closed instead of abandoning when the moved profile is missing at retirement', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    const moved = movePortableRoot(fixture)
    fs.rmSync(moved.profileRoot, { recursive: true, force: false })
    const journalRaw = fs.readFileSync(path.join(moved.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE), 'utf8')

    const retirement = await migration.retireAcknowledgedPortableSource({ ...moved, runId: 'startup-2' })

    assert.equal(retirement.state, 'failed')
    assert.equal(fs.readFileSync(path.join(moved.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE), 'utf8'), journalRaw)
    assert.equal(fs.readFileSync(path.join(moved.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('fails closed instead of abandoning when the moved profile is a link', async t => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    const moved = movePortableRoot(fixture)
    const linkedProfile = path.join(path.dirname(moved.portableRoot), 'linked-profile')
    fs.renameSync(moved.profileRoot, linkedProfile)
    if (!createDirectoryLink(t, linkedProfile, moved.profileRoot)) return
    const journalRaw = fs.readFileSync(path.join(moved.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE), 'utf8')

    const retirement = await migration.retireAcknowledgedPortableSource({ ...moved, runId: 'startup-2' })

    assert.equal(retirement.state, 'failed')
    assert.equal(fs.readFileSync(path.join(moved.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE), 'utf8'), journalRaw)
    assert.equal(fs.readFileSync(path.join(moved.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(linkedProfile, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('fails closed instead of abandoning when the moved profile is empty although data was promoted', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    assert.equal((await migration.preparePortableProfile(fixture)).state, 'promoted')
    const moved = movePortableRoot(fixture)
    fs.rmSync(moved.profileRoot, { recursive: true, force: false })
    fs.mkdirSync(moved.profileRoot)
    const journalRaw = fs.readFileSync(path.join(moved.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE), 'utf8')

    const preparation = await migration.preparePortableProfile({ ...moved, runId: 'startup-2' })

    assert.equal(preparation.state, 'failed')
    assert.equal(preparation.token, undefined)
    assert.equal(fs.readFileSync(path.join(moved.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE), 'utf8'), journalRaw)
    assert.equal(fs.readFileSync(path.join(moved.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('fails closed without re-promoting when the profile disappears after cleanup was abandoned', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    assert.equal((await migration.preparePortableProfile(fixture)).state, 'promoted')
    const moved = movePortableRoot(fixture)
    assert.equal((await migration.preparePortableProfile({ ...moved, runId: 'startup-2' })).state, 'cleanup-abandoned')
    fs.rmSync(moved.profileRoot, { recursive: true, force: false })

    const retirement = await migration.retireAcknowledgedPortableSource({ ...moved, runId: 'startup-3' })
    const preparation = await migration.preparePortableProfile({ ...moved, runId: 'startup-3' })

    assert.equal(retirement.state, 'cleanup-abandoned')
    assert.equal(preparation.state, 'failed')
    assert.match(preparation.error.message, /profile/i)
    assert.equal(exists(moved.profileRoot), false)
    assert.equal(readJournal(moved, migration.PORTABLE_PROFILE_JOURNAL_FILE).state, 'cleanup-abandoned')
    assert.equal(fs.readFileSync(path.join(moved.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })

  it('rejects a cleanup-abandoned journal whose retirement evidence does not match the record', async() => {
    const fixture = createFixture()
    seedSource(fixture)
    const migration = require(migrationModule)
    await prepareAcknowledgedFixture(fixture, migration)
    const intentJournal = await interruptRetirementAfter(migration, fixture, 'retirement-intent')
    const journalPath = path.join(fixture.portableRoot, migration.PORTABLE_PROFILE_JOURNAL_FILE)
    fs.writeFileSync(journalPath, JSON.stringify({
      ...intentJournal,
      state: 'cleanup-abandoned',
      retirement: { ...intentJournal.retirement, sourceManifestHash: 'f'.repeat(64) },
    }, null, 2))

    const retirement = await migration.retireAcknowledgedPortableSource({ ...fixture, runId: 'startup-3' })
    const preparation = await migration.preparePortableProfile({ ...fixture, runId: 'startup-3' })

    assert.equal(retirement.state, 'failed')
    assert.match(retirement.error.message, /journal is invalid/i)
    assert.equal(preparation.state, 'failed')
    assert.equal(fs.readFileSync(path.join(fixture.sourceRoot, 'lx.data.db'), 'utf8'), 'database-v1')
  })
})
