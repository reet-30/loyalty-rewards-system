-- Database schema for the Loyalty Rewards System (SQLite).
-- Safe to run many times: every table uses IF NOT EXISTS.
-- Timestamps are stored as ISO-8601 text in UTC.

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A session belongs to either a customer or an admin, never both.
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
  admin_id   INTEGER REFERENCES admins(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((user_id IS NOT NULL AND admin_id IS NULL)
      OR (user_id IS NULL AND admin_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS products (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  points_value INTEGER NOT NULL CHECK (points_value > 0),
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS code_batches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
  created_by INTEGER REFERENCES admins(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Only the HMAC hash of each code is stored, never the code itself.
CREATE TABLE IF NOT EXISTS codes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id    INTEGER NOT NULL REFERENCES code_batches(id),
  code_hash   TEXT NOT NULL UNIQUE,
  status      TEXT NOT NULL DEFAULT 'unused'
              CHECK (status IN ('unused', 'redeemed', 'voided')),
  redeemed_by INTEGER REFERENCES users(id),
  redeemed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_codes_batch ON codes(batch_id);

CREATE TABLE IF NOT EXISTS rewards (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  points_cost INTEGER NOT NULL CHECK (points_cost > 0),
  stock       INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS reward_claims (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  reward_id    INTEGER NOT NULL REFERENCES rewards(id),
  points_spent INTEGER NOT NULL CHECK (points_spent > 0),
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'fulfilled', 'cancelled')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  fulfilled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_claims_user ON reward_claims(user_id);

-- Points are never edited. Every change is a new row (+ earned, - spent).
-- A user's balance = SUM(change).
CREATE TABLE IF NOT EXISTS points_ledger (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  change     INTEGER NOT NULL CHECK (change <> 0),
  reason     TEXT NOT NULL,
  code_id    INTEGER REFERENCES codes(id),
  claim_id   INTEGER REFERENCES reward_claims(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON points_ledger(user_id);
-- Safety net: one code can only ever earn points once, even if app code has a bug.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_code_unique
  ON points_ledger(code_id) WHERE code_id IS NOT NULL;

-- Every attempt to redeem a code, successful or not.
CREATE TABLE IF NOT EXISTS redemption_attempts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER REFERENCES users(id),
  ip         TEXT,
  success    INTEGER NOT NULL CHECK (success IN (0, 1)),
  reason     TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_attempts_user ON redemption_attempts(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_attempts_ip   ON redemption_attempts(ip, created_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT NOT NULL,
  action     TEXT NOT NULL,
  details    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);