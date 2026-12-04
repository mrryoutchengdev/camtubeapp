-- KhmTube — YouTube Web App (PostgreSQL Reference Schema & Row-Level Security)
-- Aligned with the 4-Tier System Architecture Specification

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Users Table
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  google_sub VARCHAR(255) UNIQUE NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  display_name VARCHAR(255),
  avatar_url TEXT,
  role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  language VARCHAR(5) NOT NULL DEFAULT 'km' CHECK (language IN ('km', 'en')),
  youtube_channel_id VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. OAuth Tokens Table (Server-side AES-256-GCM encrypted tokens)
CREATE TABLE IF NOT EXISTS oauth_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_token_enc TEXT NOT NULL,
  refresh_token_enc TEXT NOT NULL,
  token_iv VARCHAR(255) NOT NULL,
  scopes TEXT[] NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. Quota Usage Logs Table (2026 YouTube Data API v3 Buckets, Pacific Time date)
CREATE TABLE IF NOT EXISTS quota_usage_logs (
  id BIGSERIAL PRIMARY KEY,
  quota_date_pt DATE NOT NULL,
  bucket_name VARCHAR(100) NOT NULL CHECK (bucket_name IN ('search_list', 'videos_insert', 'batch_stats', 'general_units')),
  endpoint VARCHAR(255) NOT NULL,
  units_used INT NOT NULL CHECK (units_used >= 0),
  cache_hit BOOLEAN NOT NULL DEFAULT FALSE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_quota_logs_date_bucket
  ON quota_usage_logs(quota_date_pt, bucket_name);

-- 4. Custom Playlists Table (Full CRUD)
CREATE TABLE IF NOT EXISTS playlists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(120) NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  category VARCHAR(32) NOT NULL DEFAULT 'all',
  cover_image_url TEXT NOT NULL DEFAULT '',
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  video_count INT NOT NULL DEFAULT 0 CHECK (video_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 5. Playlist Items Table
CREATE TABLE IF NOT EXISTS playlist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  playlist_id UUID NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_id VARCHAR(32) NOT NULL,
  title VARCHAR(200) NOT NULL,
  channel_id VARCHAR(128) NOT NULL,
  channel_title VARCHAR(150) NOT NULL,
  thumbnail_url TEXT NOT NULL,
  duration VARCHAR(24) NOT NULL DEFAULT '',
  notes VARCHAR(500) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (playlist_id, video_id)
);

-- 6. Video Interactions Table (Like / Dislike / None)
CREATE TABLE IF NOT EXISTS video_interactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_id VARCHAR(32) NOT NULL,
  video_title VARCHAR(200) NOT NULL,
  channel_id VARCHAR(128) NOT NULL,
  rating VARCHAR(16) NOT NULL CHECK (rating IN ('like', 'dislike', 'none')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, video_id)
);

-- 7. Channel Subscriptions Table
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id VARCHAR(128) NOT NULL,
  channel_title VARCHAR(150) NOT NULL,
  channel_avatar_url TEXT NOT NULL DEFAULT '',
  subscriber_count VARCHAR(64) NOT NULL DEFAULT '',
  uploads_playlist_id VARCHAR(128) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, channel_id)
);

-- Row-Level Security (RLS) Policies
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE oauth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE playlist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE video_interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE quota_usage_logs ENABLE ROW LEVEL SECURITY;

-- Users can only access their own profile (or admin can manage all)
CREATE POLICY users_self_access ON users
  USING (id = current_setting('app.current_user_id', TRUE)::UUID OR current_setting('app.current_role', TRUE) = 'admin');

-- OAuth tokens are strictly restricted to server-side service role / owner
CREATE POLICY oauth_tokens_owner_only ON oauth_tokens
  USING (user_id = current_setting('app.current_user_id', TRUE)::UUID);

-- Playlists: owners have full CRUD, public playlists are readable
CREATE POLICY playlists_read ON playlists FOR SELECT
  USING (is_public = TRUE OR user_id = current_setting('app.current_user_id', TRUE)::UUID OR current_setting('app.current_role', TRUE) = 'admin');

CREATE POLICY playlists_write ON playlists FOR ALL
  USING (user_id = current_setting('app.current_user_id', TRUE)::UUID OR current_setting('app.current_role', TRUE) = 'admin');

-- Interactions & Subscriptions: owner only
CREATE POLICY interactions_owner_only ON video_interactions FOR ALL
  USING (user_id = current_setting('app.current_user_id', TRUE)::UUID OR current_setting('app.current_role', TRUE) = 'admin');

CREATE POLICY subscriptions_owner_only ON subscriptions FOR ALL
  USING (user_id = current_setting('app.current_user_id', TRUE)::UUID OR current_setting('app.current_role', TRUE) = 'admin');
