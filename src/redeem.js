// Redeeming a box code: the core fraud-protection logic.
// Order of checks: lockout -> daily cap -> code format -> atomic redeem.

const db = require('./db');
const { normalizeCode, isValidCodeFormat, hashCode } = require('./codes');

const LIMITS = {
  windowMinutes: 15,  // lockout window
  maxFailsPerUser: 5, // failed tries per account in the window
  maxFailsPerIp: 20,  // failed tries per IP address in the window
  dailyCap: 20,       // successful redemptions per account per 24 hours
};

const MESSAGES = {
  locked: 'Too many failed attempts. Please wait 15 minutes and try again.',
  daily_cap: 'You have reached the daily limit of 20 codes. Please try again tomorrow.',
  invalid_format: 'That does not look like a valid code. Codes have 12 letters and numbers.',
  // Used for wrong, already-used and voided codes: the customer learns nothing extra.
  not_valid: 'This code is not valid or has already been used.',
};

// Only these outcomes count towards the lockout.
const FAIL_REASONS = ['invalid_format', 'not_found', 'already_used', 'voided'];

function isoMinutesAgo(minutes) {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString();
}

function logAttempt(userId, ip, success, reason) {
  db.prepare(
    'INSERT INTO redemption_attempts (user_id, ip, success, reason) VALUES (?, ?, ?, ?)'
  ).run(userId, ip, success, reason);
}

// "column" is always chosen by this file, never by user input.
function countFailures(column, value, sinceIso) {
  const placeholders = FAIL_REASONS.map(() => '?').join(',');
  const sql =
    `SELECT COUNT(*) AS n FROM redemption_attempts ` +
    `WHERE ${column} = ? AND success = 0 AND reason IN (${placeholders}) AND created_at >= ?`;
  return db.prepare(sql).get(value, ...FAIL_REASONS, sinceIso).n;
}

function getBalance(userId) {
  return db
    .prepare('SELECT COALESCE(SUM(change), 0) AS balance FROM points_ledger WHERE user_id = ?')
    .get(userId).balance;
}

function reject(userId, ip, reason, message) {
  logAttempt(userId, ip, 0, reason);
  return { ok: false, reason, message };
}

function redeemCode({ userId, ip, input }) {
  const ipText = String(ip || 'unknown');

  // 1. Lockout after too many recent failures (per account and per IP)
  const since = isoMinutesAgo(LIMITS.windowMinutes);
  if (
    countFailures('user_id', userId, since) >= LIMITS.maxFailsPerUser ||
    countFailures('ip', ipText, since) >= LIMITS.maxFailsPerIp
  ) {
    return reject(userId, ipText, 'locked', MESSAGES.locked);
  }

  // 2. Daily cap on successful redemptions
  const { n: redeemedToday } = db
    .prepare(
      'SELECT COUNT(*) AS n FROM redemption_attempts WHERE user_id = ? AND success = 1 AND created_at >= ?'
    )
    .get(userId, isoMinutesAgo(24 * 60));
  if (redeemedToday >= LIMITS.dailyCap) {
    return reject(userId, ipText, 'daily_cap', MESSAGES.daily_cap);
  }

  // 3. Clean the input and check its shape
  const normalized = normalizeCode(input);
  if (!isValidCodeFormat(normalized)) {
    return reject(userId, ipText, 'invalid_format', MESSAGES.invalid_format);
  }

  // 4. Atomic redeem inside one transaction
  const hash = hashCode(normalized);
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    // The whole security idea in one statement: it only matches an UNUSED code
    // in an ACTIVE batch, so a second attempt changes 0 rows.
    const result = db
      .prepare(
        `UPDATE codes
            SET status = 'redeemed', redeemed_by = ?, redeemed_at = ?
          WHERE code_hash = ?
            AND status = 'unused'
            AND batch_id IN (SELECT id FROM code_batches WHERE status = 'active')`
      )
      .run(userId, now, hash);

    if (result.changes === 1) {
      const row = db
        .prepare(
          `SELECT c.id AS code_id, p.points_value, p.name
             FROM codes c
             JOIN code_batches b ON b.id = c.batch_id
             JOIN products p ON p.id = b.product_id
            WHERE c.code_hash = ?`
        )
        .get(hash);

      db.prepare(
        'INSERT INTO points_ledger (user_id, change, reason, code_id) VALUES (?, ?, ?, ?)'
      ).run(userId, row.points_value, `Redeemed a box code (${row.name})`, row.code_id);

      logAttempt(userId, ipText, 1, 'redeemed');
      db.exec('COMMIT');

      return {
        ok: true,
        points: row.points_value,
        productName: row.name,
        balance: getBalance(userId),
      };
    }

    // 0 rows changed: work out why (for the log only, the customer sees one message)
    const existing = db
      .prepare('SELECT c.status AS code_status FROM codes c WHERE c.code_hash = ?')
      .get(hash);
    let reason = 'not_found';
    if (existing) reason = existing.code_status === 'redeemed' ? 'already_used' : 'voided';

    logAttempt(userId, ipText, 0, reason);
    db.exec('COMMIT');
    return { ok: false, reason, message: MESSAGES.not_valid };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (ignored) {
      // no open transaction to roll back
    }
    throw err;
  }
}

module.exports = { redeemCode, getBalance, LIMITS, MESSAGES };