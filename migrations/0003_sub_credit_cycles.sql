-- Track per-subscriber 30-day credit cycles anchored to actual subscription periods rather than the 1st of each calendar month.
CREATE TABLE IF NOT EXISTS sub_credit_cycles (
  twitch_id TEXT PRIMARY KEY,
  login TEXT,
  cycle_number INTEGER NOT NULL DEFAULT 1,
  cycle_ref_id TEXT NOT NULL,
  cycle_started_at TEXT NOT NULL,
  next_cycle_due_at TEXT NOT NULL,
  is_currently_sub INTEGER NOT NULL DEFAULT 1,
  last_sub_tier TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sub_credit_cycles_due
  ON sub_credit_cycles (is_currently_sub, next_cycle_due_at);
