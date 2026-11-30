-- Cloudflare D1 schema for dynamic skins, Twitch users, subscriber credits, and export audit trail.

CREATE TABLE IF NOT EXISTS skins (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  artist TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 1,
  created_by_twitch_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_skins_published_created_at
  ON skins (published, created_at DESC);

CREATE TABLE IF NOT EXISTS users (
  twitch_id TEXT PRIMARY KEY,
  login TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  last_sub_tier TEXT,
  is_subscribed INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_login
  ON users (login);

CREATE TABLE IF NOT EXISTS credit_ledger (
  id TEXT PRIMARY KEY,
  twitch_id TEXT NOT NULL,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  reference_id TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_credit_ledger_twitch_created_at
  ON credit_ledger (twitch_id, created_at DESC);

CREATE TABLE IF NOT EXISTS skin_exports (
  id TEXT PRIMARY KEY,
  twitch_id TEXT NOT NULL,
  skin_id TEXT NOT NULL,
  config_hash TEXT NOT NULL,
  config_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_skin_exports_twitch_created_at
  ON skin_exports (twitch_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_skin_exports_twitch_skin_hash
  ON skin_exports (twitch_id, skin_id, config_hash);

CREATE TABLE IF NOT EXISTS user_roles (
  twitch_key TEXT PRIMARY KEY,
  login TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'artist')),
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_roles_login
  ON user_roles (LOWER(login));

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO site_settings (key, value, updated_at)
  VALUES ('access_mode', 'staff', '2026-11-06T00:00:00.000Z');

