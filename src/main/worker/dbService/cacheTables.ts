export const CACHE_SCHEMA_V1_SOURCE = `CREATE TABLE cache_schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  checksum TEXT NOT NULL CHECK(length(checksum) = 64),
  applied_at_ms INTEGER NOT NULL CHECK(applied_at_ms >= 0)
);

CREATE TABLE raw_lyric_groups (
  provider TEXT NOT NULL,
  source_track_id TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK(byte_size >= 0),
  created_at_ms INTEGER NOT NULL CHECK(created_at_ms >= 0),
  last_accessed_at_ms INTEGER NOT NULL CHECK(last_accessed_at_ms >= created_at_ms),
  PRIMARY KEY(provider, source_track_id)
);

CREATE TABLE raw_lyrics (
  provider TEXT NOT NULL,
  source_track_id TEXT NOT NULL,
  lyric_type TEXT NOT NULL CHECK(lyric_type IN ('lyric','tlyric','rlyric','lxlyric')),
  text TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK(byte_size >= 0),
  PRIMARY KEY(provider, source_track_id, lyric_type),
  FOREIGN KEY(provider, source_track_id)
    REFERENCES raw_lyric_groups(provider, source_track_id) ON DELETE CASCADE
);

CREATE TABLE music_urls (
  provider TEXT NOT NULL,
  account_scope TEXT NOT NULL,
  source_track_id TEXT NOT NULL,
  quality TEXT NOT NULL,
  url TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms >= 0),
  created_at_ms INTEGER NOT NULL CHECK(created_at_ms >= 0),
  last_accessed_at_ms INTEGER NOT NULL CHECK(last_accessed_at_ms >= created_at_ms),
  PRIMARY KEY(provider, account_scope, source_track_id, quality)
);

CREATE TABLE other_source_groups (
  original_provider TEXT NOT NULL,
  original_track_id TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK(byte_size >= 0),
  expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms >= 0),
  created_at_ms INTEGER NOT NULL CHECK(created_at_ms >= 0),
  last_accessed_at_ms INTEGER NOT NULL CHECK(last_accessed_at_ms >= created_at_ms),
  PRIMARY KEY(original_provider, original_track_id)
);

CREATE TABLE other_sources (
  original_provider TEXT NOT NULL,
  original_track_id TEXT NOT NULL,
  rank INTEGER NOT NULL CHECK(rank >= 0),
  candidate_provider TEXT NOT NULL,
  candidate_track_id TEXT NOT NULL,
  candidate_json TEXT NOT NULL CHECK(json_valid(candidate_json)),
  byte_size INTEGER NOT NULL CHECK(byte_size >= 0),
  PRIMARY KEY(original_provider, original_track_id, rank),
  UNIQUE(original_provider, original_track_id, candidate_provider, candidate_track_id),
  FOREIGN KEY(original_provider, original_track_id)
    REFERENCES other_source_groups(original_provider, original_track_id) ON DELETE CASCADE
);

CREATE INDEX raw_lyric_groups_lru
ON raw_lyric_groups(last_accessed_at_ms, created_at_ms, provider COLLATE BINARY, source_track_id COLLATE BINARY);

CREATE INDEX music_urls_expiry
ON music_urls(expires_at_ms, provider COLLATE BINARY, account_scope COLLATE BINARY,
  source_track_id COLLATE BINARY, quality COLLATE BINARY);

CREATE INDEX music_urls_lru
ON music_urls(last_accessed_at_ms, created_at_ms, provider COLLATE BINARY,
  account_scope COLLATE BINARY, source_track_id COLLATE BINARY, quality COLLATE BINARY);

CREATE INDEX other_source_groups_expiry
ON other_source_groups(expires_at_ms, original_provider COLLATE BINARY, original_track_id COLLATE BINARY);

CREATE INDEX other_source_groups_lru
ON other_source_groups(last_accessed_at_ms, created_at_ms,
  original_provider COLLATE BINARY, original_track_id COLLATE BINARY);`

export const CACHE_SCHEMA_V2_SOURCE = CACHE_SCHEMA_V1_SOURCE.replace(
  `  url TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms >= 0),`,
  `  url TEXT NOT NULL,
  reported_quality TEXT CHECK(
    reported_quality IS NULL OR
    reported_quality IN ('128k','192k','320k','flac','flac24bit','ape','wav')
  ),
  expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms >= 0),`,
)

export const AUDIO_CACHE_ENTRIES_TABLE_SQL = `CREATE TABLE audio_cache_entries (
  provider TEXT NOT NULL,
  source_track_id TEXT NOT NULL,
  quality TEXT NOT NULL CHECK(quality IN ('128k','192k','320k','flac','flac24bit','ape','wav')),
  file_key TEXT NOT NULL UNIQUE CHECK(length(file_key) = 64),
  state TEXT NOT NULL CHECK(state IN ('partial','complete')),
  ext TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  total_bytes INTEGER NOT NULL CHECK(total_bytes >= 0),
  stored_bytes INTEGER NOT NULL CHECK(stored_bytes >= 0 AND (total_bytes = 0 OR stored_bytes <= total_bytes)),
  ranges_json TEXT NOT NULL CHECK(json_valid(ranges_json)),
  etag TEXT,
  last_modified TEXT,
  created_at_ms INTEGER NOT NULL CHECK(created_at_ms >= 0),
  last_accessed_at_ms INTEGER NOT NULL CHECK(last_accessed_at_ms >= created_at_ms),
  PRIMARY KEY(provider, source_track_id, quality)
);

CREATE INDEX audio_cache_entries_lru
ON audio_cache_entries(state COLLATE BINARY, last_accessed_at_ms, created_at_ms,
  provider COLLATE BINARY, source_track_id COLLATE BINARY, quality COLLATE BINARY);`

export const CACHE_SCHEMA_V3_SOURCE = `${CACHE_SCHEMA_V2_SOURCE}\n\n${AUDIO_CACHE_ENTRIES_TABLE_SQL}`

// V1–V3 DDL is immutable: installed databases carry its checksums.
const legacyQualities = "'128k','192k','320k','flac','flac24bit','ape','wav'"
export const CACHE_V4_QUALITIES = `${legacyQualities},'atmos','atmos_plus','master'`
export const CACHE_SCHEMA_V4_SOURCE = CACHE_SCHEMA_V3_SOURCE
  .replaceAll(legacyQualities, CACHE_V4_QUALITIES)
  .replace('  PRIMARY KEY(provider, source_track_id, quality)', `  quality_confirmed INTEGER CHECK(quality_confirmed IN (0,1)),
  PRIMARY KEY(provider, source_track_id, quality)`)

export const CACHE_SCHEMA_SOURCE = CACHE_SCHEMA_V4_SOURCE
export default CACHE_SCHEMA_SOURCE
