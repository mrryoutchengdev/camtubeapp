import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveWritableDbPath(): string {
  const preferTmp = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const candidates = preferTmp
    ? [path.join(os.tmpdir(), 'camtube-data')]
    : [path.resolve(__dirname, '..', '..', 'data'), path.join(os.tmpdir(), 'camtube-data')];

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return path.join(dir, 'khmtube.sqlite');
    } catch {
      // Try next writable directory
    }
  }
  return ':memory:';
}

const DB_PATH = resolveWritableDbPath();

export const sqliteDb = new DatabaseSync(DB_PATH);

sqliteDb.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS app_secrets (
    secret_key TEXT PRIMARY KEY,
    secret_value TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS cache_entries (
    cache_key TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    etag TEXT,
    expires_at INTEGER NOT NULL,
    units_saved_per_hit INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cache_metrics (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    hits INTEGER NOT NULL DEFAULT 0,
    misses INTEGER NOT NULL DEFAULT 0,
    estimated_units_saved INTEGER NOT NULL DEFAULT 0
  );

  INSERT OR IGNORE INTO cache_metrics (id, hits, misses, estimated_units_saved)
  VALUES (1, 0, 0, 0);

  CREATE TABLE IF NOT EXISTS quota_logs (
    id TEXT PRIMARY KEY,
    quota_date_pt TEXT NOT NULL,
    bucket_name TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    units_used INTEGER NOT NULL,
    cache_hit INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_quota_logs_date_bucket
    ON quota_logs(quota_date_pt, bucket_name);

  CREATE TABLE IF NOT EXISTS watch_history (
    id TEXT PRIMARY KEY,
    user_key TEXT NOT NULL,
    video_id TEXT NOT NULL,
    title TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_title TEXT NOT NULL,
    thumbnail_url TEXT NOT NULL,
    duration TEXT NOT NULL DEFAULT '',
    watched_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_watch_history_user_time
    ON watch_history(user_key, watched_at DESC);

  CREATE TABLE IF NOT EXISTS local_playlists (
    id TEXT PRIMARY KEY,
    user_key TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'tech',
    cover_image_url TEXT NOT NULL DEFAULT '',
    is_public INTEGER NOT NULL DEFAULT 0,
    video_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_local_playlists_user
    ON local_playlists(user_key);

  CREATE TABLE IF NOT EXISTS local_playlist_items (
    id TEXT PRIMARY KEY,
    playlist_id TEXT NOT NULL REFERENCES local_playlists(id) ON DELETE CASCADE,
    user_key TEXT NOT NULL,
    video_id TEXT NOT NULL,
    title TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_title TEXT NOT NULL,
    thumbnail_url TEXT NOT NULL,
    duration TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (playlist_id, video_id)
  );

  CREATE TABLE IF NOT EXISTS local_interactions (
    user_key TEXT NOT NULL,
    video_id TEXT NOT NULL,
    video_title TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    rating TEXT NOT NULL CHECK (rating IN ('like', 'dislike', 'none')),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_key, video_id)
  );

  CREATE TABLE IF NOT EXISTS local_subscriptions (
    user_key TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_title TEXT NOT NULL,
    channel_avatar_url TEXT NOT NULL DEFAULT '',
    subscriber_count TEXT NOT NULL DEFAULT '',
    uploads_playlist_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_key, channel_id)
  );

  CREATE TABLE IF NOT EXISTS search_history (
    id TEXT PRIMARY KEY,
    user_key TEXT NOT NULL,
    query TEXT NOT NULL,
    normalized_query TEXT NOT NULL,
    searched_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_search_history_user_time
    ON search_history(user_key, searched_at DESC);

  CREATE TABLE IF NOT EXISTS watch_later (
    user_key TEXT NOT NULL,
    video_id TEXT NOT NULL,
    title TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_title TEXT NOT NULL,
    thumbnail_url TEXT NOT NULL,
    duration TEXT NOT NULL DEFAULT '',
    added_at TEXT NOT NULL,
    PRIMARY KEY (user_key, video_id)
  );

  CREATE INDEX IF NOT EXISTS idx_watch_later_user_time
    ON watch_later(user_key, added_at DESC);

  CREATE TABLE IF NOT EXISTS video_comments (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL,
    user_key TEXT NOT NULL,
    author_name TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_video_comments_video_time
    ON video_comments(video_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS youtube_api_keys (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    masked_key TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    encrypted_key TEXT NOT NULL,
    iv TEXT NOT NULL,
    auth_tag TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'quota_exceeded', 'error', 'disabled')),
    last_error_code INTEGER,
    last_error_message TEXT NOT NULL DEFAULT '',
    error_count INTEGER NOT NULL DEFAULT 0,
    request_count INTEGER NOT NULL DEFAULT 0,
    last_used_at TEXT,
    cooldown_until TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_youtube_api_keys_status
    ON youtube_api_keys(status, created_at ASC);

  CREATE TABLE IF NOT EXISTS gemini_api_keys (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    masked_key TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    encrypted_key TEXT NOT NULL,
    iv TEXT NOT NULL,
    auth_tag TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'quota_exceeded', 'error', 'disabled')),
    last_error_code INTEGER,
    last_error_message TEXT NOT NULL DEFAULT '',
    error_count INTEGER NOT NULL DEFAULT 0,
    request_count INTEGER NOT NULL DEFAULT 0,
    daily_request_count INTEGER NOT NULL DEFAULT 0,
    daily_usage_date TEXT NOT NULL DEFAULT '',
    last_used_at TEXT,
    cooldown_until TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_gemini_api_keys_status
    ON gemini_api_keys(status, created_at ASC);
`);

// Idempotent schema migration for pre-existing databases lacking daily usage tracking columns
{
  const cols = sqliteDb
    .prepare('PRAGMA table_info(gemini_api_keys)')
    .all() as unknown as Array<{ name: string }>;
  const existingNames = new Set(cols.map((c) => String(c.name)));
  if (!existingNames.has('daily_request_count')) {
    sqliteDb.exec('ALTER TABLE gemini_api_keys ADD COLUMN daily_request_count INTEGER NOT NULL DEFAULT 0');
  }
  if (!existingNames.has('daily_usage_date')) {
    sqliteDb.exec("ALTER TABLE gemini_api_keys ADD COLUMN daily_usage_date TEXT NOT NULL DEFAULT ''");
  }
}

export function getOrCreateAppSecret(secretKey: string, bytes = 32): string {
  const existing = sqliteDb
    .prepare('SELECT secret_value FROM app_secrets WHERE secret_key = ?')
    .get(secretKey) as { secret_value: string } | undefined;

  if (existing?.secret_value) {
    return existing.secret_value;
  }

  const generated = crypto.randomBytes(bytes).toString('hex');
  sqliteDb
    .prepare('INSERT OR IGNORE INTO app_secrets (secret_key, secret_value) VALUES (?, ?)')
    .run(secretKey, generated);

  const stored = sqliteDb
    .prepare('SELECT secret_value FROM app_secrets WHERE secret_key = ?')
    .get(secretKey) as { secret_value: string } | undefined;

  return stored?.secret_value ?? generated;
}
