import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import {
  closeDirectDirectory,
  revalidateDirectDirectory,
  validateDirectDirectory,
  type DirectDirectoryGuard,
  type NodeIdentity,
} from '../../storage/directDirectory'

/**
 * Retention for full database copies: backups in the backups root, and corrupt cache databases set
 * aside in the cache root. Keep the newest RETAINED_PER_KIND of each kind; remove older ones only right
 * after a new one of that kind was completed and verified (a backup) or set aside and replaced (a
 * corrupt cache).
 *
 * Kinds
 * - A backup is named `<prefix>.<32 hex>.backup` by reserveOnlineBackup. Its kind is the prefix without a
 *   trailing `-v<from>-to-v<to>`, so pre-migration backups of every version range (startup, the v6-to-v7
 *   cutover, the v7-to-v8 advance) are one kind: `lx.data.db.pre-migration`.
 * - A corrupt set is what one cache recovery renamed to `.<file>.corrupt-<uuid>`: the database file and its
 *   `-wal`/`-shm` files share the uuid. Its kind is the database file name (`cache.db`); a set is counted,
 *   kept and removed as a whole, so no sidecar outlives its database file.
 *
 * Order
 * Neither name carries a timestamp (both tokens are random), so newest means the latest mtime, in
 * nanoseconds, ties broken by name. Nothing writes a backup once it is complete. A corrupt file keeps the
 * mtime of its last write (a rename does not change it), and each cache database is created only after
 * the previous one was set aside. So mtime order is the order they were made in. The artifact just made
 * counts as the newest whatever its mtime says.
 *
 * Never removed
 * - the artifact just made, and any name the caller marks as referenced;
 * - a name that does not match the exact pattern of the kind being pruned: user files, legacy 64-hex
 *   cutover backups, other kinds;
 * - anything but a direct child of the root, which must be a real directory reached without links;
 * - a symbolic link, a file with more than one link, a backup whose private mode was widened, or a file
 *   with SQLite sidecars beside it (it may be open). A set with such a member is left whole, uncounted.
 * Like exclusiveArtifact's removeOwnedAttempt, a file is unlinked only while a held no-follow descriptor
 * proves the pathname still names the file that was inspected.
 *
 * Failures are logged and reported. These functions never throw.
 */

export const RETAINED_PER_KIND = 3

export interface RetentionFailure {
  readonly basename: string | null
  readonly code: string
}

export interface RetentionReport {
  readonly status: 'pruned' | 'skipped'
  readonly removed: readonly string[]
  readonly failures: readonly RetentionFailure[]
}

export interface RetentionEvent {
  code: string
  basename: string | null
  cause: string
}

export type RetentionLogger = (event: RetentionEvent) => void

const logToConsole: RetentionLogger = ({ code, basename, cause }) => {
  console.warn(`Storage retention: ${code}${basename == null ? '' : ` ${basename}`} (${cause})`)
}

const BACKUP_NAME_PATTERN = /^([A-Za-z0-9][A-Za-z0-9._-]*)\.[0-9a-f]{32}\.backup$/
const VERSION_RANGE_SUFFIX = /-v\d+-to-v\d+$/
const CORRUPT_NAME_PATTERN = /^\.(.+)\.corrupt-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
const DATABASE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const SQLITE_SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal'] as const

const failure = (code: string): Error & { code: string } => Object.assign(new Error(code), { code })

const causeOf = (error: unknown): string => {
  const code = error != null && typeof error == 'object' && 'code' in error ? error.code : null
  return typeof code == 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'unknown'
}

const identityOf = (stat: fs.BigIntStats): NodeIdentity => ({ dev: String(stat.dev), ino: String(stat.ino) })

const sameIdentity = (left: NodeIdentity, right: NodeIdentity): boolean =>
  left.dev == right.dev && left.ino == right.ino

interface Classified {
  group: string
  // Lower goes first, so a failed removal leaves the database file rather than a lone sidecar.
  removalOrder: number
}

interface Member {
  basename: string
  identity: NodeIdentity
  removalOrder: number
}

interface Group {
  key: string
  members: Member[]
  newestNs: bigint
  untouchable: boolean
}

interface PruneSpec {
  root: string
  expectedRootIdentity: NodeIdentity | null
  classify: (basename: string) => Classified | null
  current: string
  protectedGroups: ReadonlySet<string>
  requirePrivateMode: boolean
  keep: number
  fsApi: typeof fs
  pathApi: typeof path
}

class RetentionRun {
  readonly removed: string[] = []
  readonly failures: RetentionFailure[] = []

  constructor(private readonly log: RetentionLogger) {}

  record(code: string, basename: string | null, error: unknown): void {
    this.failures.push(Object.freeze({ basename, code }))
    try { this.log({ code, basename, cause: causeOf(error) }) } catch {}
  }

  report(status: RetentionReport['status']): RetentionReport {
    return Object.freeze({
      status,
      removed: Object.freeze([...this.removed]),
      failures: Object.freeze([...this.failures]),
    })
  }
}

const inspectMember = (
  spec: PruneSpec,
  root: DirectDirectoryGuard,
  names: ReadonlySet<string>,
  basename: string,
  removalOrder: number,
): { member: Member, mtimeNs: bigint } | null => {
  if (SQLITE_SIDECAR_SUFFIXES.some(suffix => names.has(`${basename}${suffix}`))) return null
  let stat: fs.BigIntStats
  try {
    stat = spec.fsApi.lstatSync(spec.pathApi.join(root.path, basename), { bigint: true })
  } catch {
    return null
  }
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink != 1n) return null
  if (spec.requirePrivateMode && process.platform != 'win32' && (stat.mode & 0o077n) != 0n) return null
  return { member: { basename, identity: identityOf(stat), removalOrder }, mtimeNs: stat.mtimeNs }
}

const removeMember = (spec: PruneSpec, root: DirectDirectoryGuard, member: Member): void => {
  const { fsApi } = spec
  const filePath = spec.pathApi.join(root.path, member.basename)
  let descriptor: number | null = null
  try {
    revalidateDirectDirectory(root)
    descriptor = fsApi.openSync(filePath, fsApi.constants.O_RDONLY | (fsApi.constants.O_NOFOLLOW ?? 0))
    const held = fsApi.fstatSync(descriptor, { bigint: true })
    if (!held.isFile() || held.nlink != 1n || !sameIdentity(identityOf(held), member.identity)) {
      throw failure('retention_target_changed')
    }
    revalidateDirectDirectory(root)
    const named = fsApi.lstatSync(filePath, { bigint: true })
    if (named.isSymbolicLink() || !named.isFile() || named.nlink != 1n ||
      !sameIdentity(identityOf(named), member.identity)) {
      throw failure('retention_target_changed')
    }
    fsApi.unlinkSync(filePath)
  } finally {
    if (descriptor != null) {
      try { fsApi.closeSync(descriptor) } catch {}
    }
  }
}

const newestFirst = (left: Group, right: Group): number => {
  if (left.newestNs != right.newestNs) return left.newestNs > right.newestNs ? -1 : 1
  return left.key < right.key ? 1 : left.key > right.key ? -1 : 0
}

const pruneGroups = (spec: PruneSpec, run: RetentionRun): RetentionReport => {
  let root: DirectDirectoryGuard | null = null
  let removable: Group[]
  try {
    if (!Number.isSafeInteger(spec.keep) || spec.keep < 1) throw failure('retention_keep_invalid')
    root = validateDirectDirectory(spec.root, { fsApi: spec.fsApi, pathApi: spec.pathApi })
    if (spec.expectedRootIdentity != null && !sameIdentity(root.identity, spec.expectedRootIdentity)) {
      throw failure('retention_root_changed')
    }
    const names = spec.fsApi.readdirSync(root.path)
    revalidateDirectDirectory(root)
    const nameSet = new Set(names)
    const groups = new Map<string, Group>()
    for (const basename of names) {
      const classified = spec.classify(basename)
      if (classified == null) continue
      let group = groups.get(classified.group)
      if (group == null) {
        group = { key: classified.group, members: [], newestNs: -1n, untouchable: false }
        groups.set(group.key, group)
      }
      const inspected = inspectMember(spec, root, nameSet, basename, classified.removalOrder)
      if (inspected == null) {
        group.untouchable = true
        continue
      }
      group.members.push(inspected.member)
      if (inspected.mtimeNs > group.newestNs) group.newestNs = inspected.mtimeNs
    }
    // The artifact just made takes one of the kept places even when the scan did not see it.
    const older = [...groups.values()]
      .filter(group => group.key != spec.current && !group.untouchable)
      .sort(newestFirst)
    removable = older.slice(spec.keep - 1).filter(group => !spec.protectedGroups.has(group.key))
  } catch (error) {
    run.record('retention_scan_failed', null, error)
    if (root != null) {
      try { closeDirectDirectory(root) } catch {}
    }
    return run.report('skipped')
  }

  for (const group of removable) {
    for (const member of [...group.members].sort((left, right) => left.removalOrder - right.removalOrder)) {
      try {
        removeMember(spec, root, member)
        run.removed.push(member.basename)
      } catch (error) {
        run.record('retention_remove_failed', member.basename, error)
        break
      }
    }
  }
  try {
    closeDirectDirectory(root)
  } catch (error) {
    run.record('retention_root_close_failed', null, error)
  }
  return run.report('pruned')
}

/** The backup kind of a basename reserveOnlineBackup produced, or null for any other name. */
export const backupKindOf = (basename: string): string | null => {
  if (typeof basename != 'string') return null
  const match = BACKUP_NAME_PATTERN.exec(basename)
  return match == null ? null : match[1].replace(VERSION_RANGE_SUFFIX, '')
}

/**
 * Every string in every migration marker's details, plus its basename. Markers are the durable records
 * that name backups (the cutover's prepared marker and its cutover marker name the v6-to-v7 backup);
 * collecting every string keeps a later marker covered too. Throws when the markers cannot be read, so
 * the caller skips pruning instead of guessing.
 */
export const collectMarkerReferencedBasenames = (db: Database.Database): Set<string> => {
  const referenced = new Set<string>()
  const ledger = db.prepare(
    "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'migration_markers'",
  ).get()
  if (ledger == null) return referenced
  const rows = db.prepare('SELECT details_json AS detailsJson FROM migration_markers').all() as Array<{
    detailsJson: unknown
  }>
  const visit = (value: unknown): void => {
    if (typeof value == 'string') {
      referenced.add(value)
      referenced.add(path.posix.basename(value))
      referenced.add(path.win32.basename(value))
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item)
    } else if (value != null && typeof value == 'object') {
      for (const item of Object.values(value)) visit(item)
    }
  }
  for (const row of rows) {
    if (typeof row.detailsJson != 'string') throw failure('retention_reference_invalid')
    visit(JSON.parse(row.detailsJson))
  }
  return referenced
}

/** Removes backups of the completed backup's kind beyond the newest RETAINED_PER_KIND. Never throws. */
export function pruneDatabaseBackups(input: {
  backupsRoot: string
  completedBasename: string
  readReferencedBasenames?: () => Iterable<string>
  keep?: number
  log?: RetentionLogger
}): RetentionReport {
  const run = new RetentionRun(input?.log ?? logToConsole)
  let kind: string | null
  let root: string
  try {
    kind = backupKindOf(input.completedBasename)
    if (kind == null || typeof input.backupsRoot != 'string') throw failure('retention_input_invalid')
    root = path.resolve(input.backupsRoot)
  } catch (error) {
    run.record('retention_input_invalid', null, error)
    return run.report('skipped')
  }
  let referenced: Set<string>
  try {
    referenced = new Set(input.readReferencedBasenames?.() ?? [])
  } catch (error) {
    // A reference that cannot be read may name any backup, so nothing is removed.
    run.record('retention_references_unreadable', null, error)
    return run.report('skipped')
  }
  return pruneGroups({
    root,
    expectedRootIdentity: null,
    classify: basename => backupKindOf(basename) == kind ? { group: basename, removalOrder: 0 } : null,
    current: input.completedBasename,
    protectedGroups: referenced,
    requirePrivateMode: true,
    keep: input.keep ?? RETAINED_PER_KIND,
    fsApi: fs,
    pathApi: path,
  }, run)
}

/** Removes corrupt sets of one database file beyond the newest RETAINED_PER_KIND. Never throws. */
export function pruneCorruptArtifacts(input: {
  root: string
  rootIdentity?: NodeIdentity
  databaseName: string
  currentPreserveId: string
  protectedPreserveIds?: Iterable<string>
  keep?: number
  fsApi?: typeof fs
  pathApi?: typeof path
  log?: RetentionLogger
}): RetentionReport {
  const run = new RetentionRun(input?.log ?? logToConsole)
  let spec: PruneSpec
  try {
    if (input == null || typeof input.root != 'string' || typeof input.currentPreserveId != 'string' ||
      typeof input.databaseName != 'string' || !DATABASE_NAME_PATTERN.test(input.databaseName)) {
      throw failure('retention_input_invalid')
    }
    const memberOrder = new Map([
      [`${input.databaseName}-shm`, 0],
      [`${input.databaseName}-wal`, 1],
      [input.databaseName, 2],
    ])
    const pathApi = input.pathApi ?? path
    spec = {
      root: pathApi.resolve(input.root),
      expectedRootIdentity: input.rootIdentity ?? null,
      classify: basename => {
        const match = CORRUPT_NAME_PATTERN.exec(basename)
        const removalOrder = match == null ? undefined : memberOrder.get(match[1])
        return match == null || removalOrder == null ? null : { group: match[2], removalOrder }
      },
      current: input.currentPreserveId,
      protectedGroups: new Set(input.protectedPreserveIds ?? []),
      requirePrivateMode: false,
      keep: input.keep ?? RETAINED_PER_KIND,
      fsApi: input.fsApi ?? fs,
      pathApi,
    }
  } catch (error) {
    run.record('retention_input_invalid', null, error)
    return run.report('skipped')
  }
  return pruneGroups(spec, run)
}
