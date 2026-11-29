PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS connected_pages (
  page_id TEXT PRIMARY KEY,
  ig_account_id TEXT NOT NULL DEFAULT '',
  fb_webhook_subscribed INTEGER NOT NULL DEFAULT 0,
  ig_webhook_subscribed INTEGER NOT NULL DEFAULT 0,
  page_name TEXT NOT NULL,
  encrypted_token TEXT NOT NULL,
  connected_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS work_records (
  id TEXT PRIMARY KEY,
  employee_email TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  record_type TEXT NOT NULL,
  platform TEXT NOT NULL CHECK(platform IN ('facebook','instagram')),
  status TEXT NOT NULL CHECK(status IN ('done','in_progress','blocked')),
  link TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_work_records_created ON work_records(created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_email TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  module TEXT NOT NULL CHECK(module IN ('raffle','community','system')),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor_created ON audit_logs(actor_email, created_at DESC);

CREATE TABLE IF NOT EXISTS automation_rules (
  id TEXT PRIMARY KEY,
  created_by TEXT NOT NULL,
  page_id TEXT NOT NULL REFERENCES connected_pages(page_id),
  platform TEXT NOT NULL CHECK(platform IN ('facebook','instagram')),
  post_id TEXT NOT NULL,
  post_url TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('public_reply','private_reply')),
  keywords_json TEXT NOT NULL,
  reply_text TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_rules_match ON automation_rules(platform, post_id, enabled);

CREATE TABLE IF NOT EXISTS webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_key TEXT NOT NULL UNIQUE,
  rule_id TEXT NOT NULL,
  page_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT 'processing',
  error_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
