// Tests for code redemption: the core fraud protection.
// Uses an in-memory database, so your real data is never touched.

process.env.DB_PATH = ':memory:';
process.env.CODE_HMAC_SECRET = 'test-secret-for-automated-tests-only';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const db = require('../src/db');
const { createBatch } = require('../src/batches');
const { redeemCode, getBalance, LIMITS, MESSAGES } = require('../src/redeem');
const { voidBatch, voidCode } = require('../src/voiding');
const { hashCode, normalizeCode } = require('../src/codes');

let counter = 0;

function newUser() {
  counter += 1;
  const result = db
    .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
    .run(`User ${counter}`, `user${counter}@example.com`, 'x:y');
  return Number(result.lastInsertRowid);
}

// Creates a product and a batch. Returns { batchId, codes } with the plain codes.
function newBatch(quantity, points = 100) {
  counter += 1;
  const product = db
    .prepare('INSERT INTO products (name, points_value) VALUES (?, ?)')
    .run(`Product ${counter}`, points);
  return createBatch({ productId: Number(product.lastInsertRowid), quantity, adminId: null });
}

function redeem(userId, code, ip) {
  return redeemCode({ userId, ip: ip || `10.0.0.${userId}`, input: code });
}

function codeStatus(code) {
  return db.prepare('SELECT status FROM codes WHERE code_hash = ?').get(hashCode(normalizeCode(code))).status;
}

describe('redeeming a code', () => {
  test('a valid code gives the product points and marks the code redeemed', () => {
    const user = newUser();
    const { codes } = newBatch(1, 150);

    const result = redeem(user, codes[0]);

    assert.equal(result.ok, true);
    assert.equal(result.points, 150);
    assert.equal(result.balance, 150);
    assert.equal(getBalance(user), 150);
    assert.equal(codeStatus(codes[0]), 'redeemed');
  });

  test('the same code cannot be used twice (even by the same person)', () => {
    const user = newUser();
    const { codes } = newBatch(1, 100);

    assert.equal(redeem(user, codes[0]).ok, true);
    const second = redeem(user, codes[0]);

    assert.equal(second.ok, false);
    assert.equal(second.reason, 'already_used');
    assert.equal(getBalance(user), 100); // no extra points
  });

  test('a second person cannot use a code that someone else already redeemed', () => {
    const first = newUser();
    const second = newUser();
    const { codes } = newBatch(1, 100);

    assert.equal(redeem(first, codes[0]).ok, true);
    const result = redeem(second, codes[0]);

    assert.equal(result.ok, false);
    assert.equal(getBalance(second), 0);
    const code = db.prepare('SELECT id, redeemed_by FROM codes WHERE code_hash = ?').get(hashCode(normalizeCode(codes[0])));
    assert.equal(code.redeemed_by, first);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM points_ledger WHERE code_id = ?').get(code.id).n, 1);
  });

  test('messy input works: lower case, spaces, dashes', () => {
    const user = newUser();
    const { codes } = newBatch(1, 50);
    const messy = codes[0].toLowerCase().replace(/(.{4})/g, '$1 ').trim();

    assert.equal(redeem(user, messy).ok, true);
    assert.equal(getBalance(user), 50);
  });

  test('a made-up code is rejected', () => {
    const user = newUser();
    const result = redeem(user, 'ZZZZ-ZZZZ-ZZZZ');
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'not_found');
  });

  test('a badly formatted code is rejected', () => {
    const user = newUser();
    const result = redeem(user, 'abc');
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid_format');
  });

  test('wrong, used and voided codes all show the same message (no information leak)', () => {
    const user = newUser();
    const { codes } = newBatch(2, 100);
    redeem(user, codes[0]);
    voidCode(codes[1]);

    const used = redeem(newUser(), codes[0]);
    const voided = redeem(newUser(), codes[1]);
    const unknown = redeem(newUser(), 'ZZZZ-ZZZZ-ZZZZ');

    assert.equal(used.message, MESSAGES.not_valid);
    assert.equal(voided.message, MESSAGES.not_valid);
    assert.equal(unknown.message, MESSAGES.not_valid);
    assert.equal(used.reason, 'already_used'); // the real reason is kept for the admin log
    assert.equal(voided.reason, 'voided');
    assert.equal(unknown.reason, 'not_found');
  });

  test('every attempt is written to the attempts log', () => {
    const user = newUser();
    const { codes } = newBatch(1, 100);
    redeem(user, 'ZZZZ-ZZZZ-ZZZZ');
    redeem(user, codes[0]);

    const rows = db
      .prepare('SELECT success, reason FROM redemption_attempts WHERE user_id = ? ORDER BY id')
      .all(user);
    assert.deepEqual(rows.map((r) => [r.success, r.reason]), [[0, 'not_found'], [1, 'redeemed']]);
  });
});

describe('storage safety', () => {
  test('only hashes are stored, never the readable code', () => {
    const { codes } = newBatch(3, 100);
    for (const code of codes) {
      const plain = db.prepare('SELECT COUNT(*) AS n FROM codes WHERE code_hash = ?').get(code).n;
      const hashed = db.prepare('SELECT COUNT(*) AS n FROM codes WHERE code_hash = ?').get(hashCode(code)).n;
      assert.equal(plain, 0);
      assert.equal(hashed, 1);
    }
  });

  test('the database itself refuses a second ledger row for the same code', () => {
    const user = newUser();
    const { codes } = newBatch(1, 100);
    redeem(user, codes[0]);
    const codeId = db.prepare('SELECT id FROM codes WHERE code_hash = ?').get(hashCode(codes[0])).id;

    assert.throws(
      () =>
        db
          .prepare('INSERT INTO points_ledger (user_id, change, reason, code_id) VALUES (?, ?, ?, ?)')
          .run(user, 100, 'cheat', codeId),
      /UNIQUE/i
    );
  });
});

describe('lockout and limits', () => {
  test('5 failed tries lock the account, even for a real code', () => {
    const user = newUser();
    const { codes } = newBatch(1, 100);
    const ip = '203.0.113.10';

    for (let i = 0; i < LIMITS.maxFailsPerUser; i++) {
      assert.equal(redeem(user, 'AAAA-AAAA-AAAA', ip).reason, 'not_found');
    }
    const locked = redeem(user, codes[0], ip);

    assert.equal(locked.ok, false);
    assert.equal(locked.reason, 'locked');
    assert.equal(locked.message, MESSAGES.locked);
    assert.equal(codeStatus(codes[0]), 'unused'); // the code was not touched
  });

  test('too many failures from one IP address lock out a different account', () => {
    const ip = '203.0.113.20';
    const insert = db.prepare(
      "INSERT INTO redemption_attempts (user_id, ip, success, reason) VALUES (NULL, ?, 0, 'not_found')"
    );
    for (let i = 0; i < LIMITS.maxFailsPerIp; i++) insert.run(ip);

    const user = newUser();
    const { codes } = newBatch(1, 100);
    const result = redeem(user, codes[0], ip);

    assert.equal(result.ok, false);
    assert.equal(result.reason, 'locked');
  });

  test('old failures (outside the 15 minute window) do not count', () => {
    const user = newUser();
    const { codes } = newBatch(1, 100);
    const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const insert = db.prepare(
      "INSERT INTO redemption_attempts (user_id, ip, success, reason, created_at) VALUES (?, ?, 0, 'not_found', ?)"
    );
    for (let i = 0; i < 10; i++) insert.run(user, '203.0.113.30', old);

    assert.equal(redeem(user, codes[0], '203.0.113.30').ok, true);
  });

  test('the daily cap stops an account after 20 redemptions', () => {
    const user = newUser();
    const { codes } = newBatch(1, 100);
    const insert = db.prepare(
      "INSERT INTO redemption_attempts (user_id, ip, success, reason) VALUES (?, '203.0.113.40', 1, 'redeemed')"
    );
    for (let i = 0; i < LIMITS.dailyCap; i++) insert.run(user);

    const result = redeem(user, codes[0], '203.0.113.40');

    assert.equal(result.ok, false);
    assert.equal(result.reason, 'daily_cap');
    assert.equal(codeStatus(codes[0]), 'unused');
  });
});

describe('voiding', () => {
  test('a voided single code can no longer be redeemed, other codes still work', () => {
    const { codes } = newBatch(2, 100);

    const voided = voidCode(codes[0]);
    assert.equal(voided.ok, true);

    const user = newUser();
    assert.equal(redeem(user, codes[0]).ok, false);
    assert.equal(redeem(user, codes[1]).ok, true);
  });

  test('a redeemed code cannot be voided', () => {
    const { codes } = newBatch(1, 100);
    redeem(newUser(), codes[0]);
    assert.equal(voidCode(codes[0]).ok, false);
    assert.equal(codeStatus(codes[0]), 'redeemed');
  });

  test('voiding a bad code input fails politely', () => {
    assert.equal(voidCode('nonsense').ok, false);
    assert.equal(voidCode('ZZZZ-ZZZZ-ZZZZ').ok, false);
  });

  test('voiding a batch voids only the unused codes', () => {
    const { batchId, codes } = newBatch(3, 100);
    const user = newUser();
    assert.equal(redeem(user, codes[0]).ok, true);

    const result = voidBatch(batchId);
    assert.equal(result.codesVoided, 2);

    assert.equal(codeStatus(codes[0]), 'redeemed'); // customer keeps the points
    assert.equal(codeStatus(codes[1]), 'voided');
    assert.equal(redeem(newUser(), codes[1]).ok, false);
    assert.equal(getBalance(user), 100);
  });

  test('a batch cannot be voided twice', () => {
    const { batchId } = newBatch(2, 100);
    assert.ok(voidBatch(batchId));
    assert.equal(voidBatch(batchId), null);
  });
});