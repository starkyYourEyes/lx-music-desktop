const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const { afterEach, describe, it } = require('node:test')
const typescript = require('typescript')

// Electron ABI tests transpile the source modules in-process.
// eslint-disable-next-line n/no-deprecated-api
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8')
  const output = typescript.transpileModule(source, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  module._compile(output, filename)
}

const Database = require('better-sqlite3')
const { PLAYBACK_ACTIVITY_SOURCE } = require('../../src/main/worker/dbService/migrations/0006_playback_activity.ts')
const {
  LISTENING_PLAY_COUNT_SOURCE,
  migration8,
} = require('../../src/main/worker/dbService/migrations/0008_listening_play_count.ts')
const { migration9 } = require('../../src/main/worker/dbService/migrations/0009_kugou_account_profiles.ts')
const { migrations } = require('../../src/main/worker/dbService/migrations/index.ts')
const { databaseSchema8Contract } = require('../../src/main/worker/dbService/schemaContract.ts')

const databases = []

afterEach(() => {
  for (const db of databases.splice(0)) {
    if (db.open) db.close()
  }
})

const createSchema7Projection = () => {
  const db = new Database(':memory:')
  databases.push(db)
  db.exec(`
    CREATE TABLE listening_tracks (
      track_id INTEGER PRIMARY KEY,
      baseline_played_ms INTEGER NOT NULL DEFAULT 0,
      live_played_ms INTEGER NOT NULL DEFAULT 0,
      baseline_active_ms INTEGER NOT NULL DEFAULT 0,
      live_active_ms INTEGER NOT NULL DEFAULT 0,
      last_played_at_ms INTEGER,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE TABLE playback_sessions (
      session_id INTEGER PRIMARY KEY,
      playback_group_uuid TEXT NOT NULL,
      segment_no INTEGER NOT NULL,
      track_id INTEGER NOT NULL,
      started_at_ms INTEGER NOT NULL,
      stats_allowed INTEGER NOT NULL
    );
    CREATE TABLE projection_state (
      name TEXT PRIMARY KEY,
      visible_after_ms INTEGER
    );
    INSERT INTO projection_state(name, visible_after_ms) VALUES('statistics', 100);
    INSERT INTO listening_tracks(track_id, baseline_played_ms, updated_at_ms)
      VALUES(1, 120000, 1000), (2, 60000, 1000);
    INSERT INTO playback_sessions(
      session_id, playback_group_uuid, segment_no, track_id, started_at_ms, stats_allowed
    ) VALUES
      (1, 'group-a', 0, 1, 100, 1),
      (2, 'group-a', 1, 1, 200, 1),
      (3, 'group-b', 0, 1, 300, 1),
      (4, 'group-before-cutoff', 0, 1, 99, 1),
      (5, 'group-disabled', 0, 1, 400, 0),
      (6, 'group-without-aggregate', 0, 3, 500, 1);
  `)
  return db
}

// Applied schema ledgers record this checksum of the released migration 8 source.
const RELEASED_MIGRATION_8_CHECKSUM = '1b1f6196a6c48e5288d945b94653a6e8e69c77ee434e68716bbb883bcabdb0a5'

// Real schema 6 activity tables holding deterministic pseudo-random history around a statistics cutoff.
const createSeededActivityDatabase = ({ tracks, listenedEvery, sessions, cutoffMs }) => {
  const db = new Database(':memory:')
  databases.push(db)
  db.exec(PLAYBACK_ACTIVITY_SOURCE)
  const insertSnapshot = db.prepare(`
    INSERT INTO track_snapshots(track_id, source, source_track_id, name, singer, updated_at_ms)
    VALUES (?, 'kw', ?, 'name', 'singer', 1)
  `)
  const insertListening = db.prepare(`
    INSERT INTO listening_tracks(track_id, baseline_played_ms, last_played_at_ms, updated_at_ms)
    VALUES (?, ?, ?, 7)
  `)
  const insertSession = db.prepare(`
    INSERT INTO playback_sessions(
      session_id, session_uuid, playback_group_uuid, segment_no, track_id, local_day, utc_offset_minutes,
      start_reason, end_reason, started_at_ms, ended_at_ms, start_position_ms, last_position_ms,
      state, recent_allowed, stats_allowed, created_at_ms
    ) VALUES (?, ?, ?, ?, ?, '2026-01-01', 0, 'select', 'next', ?, ?, 0, 0, 'closed', 1, ?, 0)
  `)
  let state = 0x2545f491
  const random = limit => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return state % limit
  }
  db.transaction(() => {
    for (let trackId = 1; trackId <= tracks; trackId++) {
      insertSnapshot.run(trackId, `track-${trackId}`)
      if (trackId % listenedEvery == 0) insertListening.run(trackId, trackId * 1000, trackId % 7 == 0 ? null : trackId)
    }
    for (let sessionId = 1; sessionId <= sessions; sessionId++) {
      const startedAtMs = sessionId % 97 == 0 ? cutoffMs ?? 0 : random(2 * sessions)
      insertSession.run(
        sessionId, `session-${sessionId}`, `group-${Math.floor(sessionId / 4)}`, sessionId % 4,
        // Track ids above the snapshot range stay unplayed; the last fifth of tracks is never sampled.
        1 + random(Math.floor(tracks * 0.8)), startedAtMs, startedAtMs + 1, random(5) == 0 ? 0 : 1,
      )
    }
    db.prepare("UPDATE projection_state SET visible_after_ms = ? WHERE name = 'statistics'").run(cutoffMs)
  })()
  return db
}

const migratedState = db => ({
  tracks: db.prepare('SELECT * FROM listening_tracks ORDER BY track_id').all(),
  schema: db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name').all(),
})

describe('listening play-count migration', () => {
  it('registers schema 8 after cache cleanup and before the Kugou account migration', () => {
    assert.equal(migration8.version, 8)
    assert.equal(migrations.at(-2), migration8)
    assert.equal(migrations.at(-1), migration9)
    assert.equal(databaseSchema8Contract.tables.some(table => table.name == 'listening_tracks'), true)
  })

  it('backfills only retained visible original statistics-enabled playback groups', () => {
    const db = createSchema7Projection()

    migration8.up(db, { appliedAtMs: 9000 })

    assert.deepEqual(
      db.prepare('SELECT track_id, play_count FROM listening_tracks ORDER BY track_id').all(),
      [
        { track_id: 1, play_count: 2 },
        { track_id: 2, play_count: 0 },
        { track_id: 3, play_count: 1 },
      ],
    )
    assert.deepEqual(
      db.prepare(`
        SELECT baseline_played_ms, live_played_ms, baseline_active_ms, live_active_ms,
          last_played_at_ms, updated_at_ms
        FROM listening_tracks WHERE track_id = 3
      `).get(),
      {
        baseline_played_ms: 0,
        live_played_ms: 0,
        baseline_active_ms: 0,
        live_active_ms: 0,
        last_played_at_ms: 500,
        updated_at_ms: 500,
      },
    )
    assert.throws(
      () => db.prepare('UPDATE listening_tracks SET play_count = -1 WHERE track_id = 1').run(),
      /constraint/i,
    )
    assert.throws(
      () => db.prepare('UPDATE listening_tracks SET play_count = 1.5 WHERE track_id = 1').run(),
      /constraint/i,
    )
    assert.throws(
      () => db.prepare('UPDATE listening_tracks SET play_count = 9007199254740992 WHERE track_id = 1').run(),
      /constraint/i,
    )
  })

  it('treats a null statistics cutoff as fully visible retained history', () => {
    const db = createSchema7Projection()
    db.prepare("UPDATE projection_state SET visible_after_ms = NULL WHERE name = 'statistics'").run()

    migration8.up(db, { appliedAtMs: 9000 })

    assert.equal(
      db.prepare('SELECT play_count FROM listening_tracks WHERE track_id = 1').get().play_count,
      3,
    )
  })

  it('keeps the released source and checksum that applied schema ledgers record', () => {
    assert.equal(migration8.checksum, RELEASED_MIGRATION_8_CHECKSUM)
    assert.equal(
      crypto.createHash('sha256').update(LISTENING_PLAY_COUNT_SOURCE).digest('hex'),
      RELEASED_MIGRATION_8_CHECKSUM,
    )
  })

  for (const cutoffMs of [3000, null]) {
    it(`matches the released backfill SQL on seeded history with a ${cutoffMs == null ? 'null' : 'set'} cutoff`, () => {
      const seeded = createSeededActivityDatabase({ tracks: 400, listenedEvery: 3, sessions: 4000, cutoffMs })
      const bytes = seeded.serialize()
      const released = new Database(bytes)
      databases.push(released)
      const migrated = new Database(bytes)
      databases.push(migrated)

      released.transaction(() => released.exec(LISTENING_PLAY_COUNT_SOURCE))()
      migrated.transaction(() => migration8.up(migrated, { appliedAtMs: 9000 }))()

      const expected = migratedState(released)
      assert.deepEqual(migratedState(migrated), expected)
      const counts = expected.tracks.map(track => track.play_count)
      // The seed covers listened tracks with no visible session, new tracks from history, and counted tracks.
      assert.equal(counts.includes(0), true)
      assert.equal(counts.some(count => count > 1), true)
      assert.equal(expected.tracks.length > seeded.prepare('SELECT count(*) AS count FROM listening_tracks').get().count, true)
      assert.equal(migrated.pragma('integrity_check', { simple: true }), 'ok')
    })
  }

  it('backfills a large retained history without rescanning every session per track', () => {
    const db = createSeededActivityDatabase({ tracks: 7500, listenedEvery: 1, sessions: 60000, cutoffMs: 3000 })

    const startedAt = process.hrtime.bigint()
    db.transaction(() => migration8.up(db, { appliedAtMs: 9000 }))()
    const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6

    // A correlated scan per track takes several seconds here; an indexed or grouped count takes milliseconds.
    assert.equal(elapsedMs < 1000, true, `migration 8 took ${Math.round(elapsedMs)} ms`)
    assert.equal(db.prepare('SELECT count(*) AS count FROM listening_tracks').get().count, 7500)
  })
})
