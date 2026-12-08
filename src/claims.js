// Claiming rewards, fulfilling and cancelling claims.
// Every change to points is a new row in points_ledger (never an edit).

const db = require('./db');
const { getBalance } = require('./redeem');

function rollbackQuietly() {
  try {
    db.exec('ROLLBACK');
  } catch (ignored) {
    // no open transaction
  }
}

// A customer claims a reward. Returns { ok, message, claimId? }.
function claimReward({ userId, rewardId }) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const reward = db
      .prepare('SELECT id, name, points_cost, stock, active FROM rewards WHERE id = ?')
      .get(rewardId);

    if (!reward || !reward.active) {
      db.exec('ROLLBACK');
      return { ok: false, message: 'This reward is not available.' };
    }

    if (getBalance(userId) < reward.points_cost) {
      db.exec('ROLLBACK');
      return { ok: false, message: 'You do not have enough points for this reward.' };
    }

    // Take one item from stock. Matches only while stock is above 0.
    const stockResult = db
      .prepare('UPDATE rewards SET stock = stock - 1 WHERE id = ? AND stock > 0')
      .run(reward.id);
    if (stockResult.changes === 0) {
      db.exec('ROLLBACK');
      return { ok: false, message: 'Sorry, this reward is out of stock.' };
    }

    const claimId = Number(
      db
        .prepare('INSERT INTO reward_claims (user_id, reward_id, points_spent) VALUES (?, ?, ?)')
        .run(userId, reward.id, reward.points_cost).lastInsertRowid
    );

    db.prepare(
      'INSERT INTO points_ledger (user_id, change, reason, claim_id) VALUES (?, ?, ?, ?)'
    ).run(userId, -reward.points_cost, `Claimed reward: ${reward.name}`, claimId);

    db.exec('COMMIT');
    return { ok: true, claimId, rewardName: reward.name, balance: getBalance(userId) };
  } catch (err) {
    rollbackQuietly();
    throw err;
  }
}

// Admin marks a pending claim as fulfilled (the item was sent in real life).
function fulfillClaim(claimId) {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      "UPDATE reward_claims SET status = 'fulfilled', fulfilled_at = ? WHERE id = ? AND status = 'pending'"
    )
    .run(now, claimId);
  return result.changes === 1;
}

// Admin cancels a pending claim: points are refunded and stock is restored.
function cancelClaim(claimId) {
  db.exec('BEGIN IMMEDIATE');
  try {
    // Only a pending claim can be cancelled, so a refund can never happen twice.
    const result = db
      .prepare("UPDATE reward_claims SET status = 'cancelled' WHERE id = ? AND status = 'pending'")
      .run(claimId);

    if (result.changes === 0) {
      db.exec('ROLLBACK');
      return false;
    }

    const claim = db
      .prepare(
        `SELECT c.user_id, c.reward_id, c.points_spent, r.name
           FROM reward_claims c JOIN rewards r ON r.id = c.reward_id
          WHERE c.id = ?`
      )
      .get(claimId);

    db.prepare(
      'INSERT INTO points_ledger (user_id, change, reason, claim_id) VALUES (?, ?, ?, ?)'
    ).run(claim.user_id, claim.points_spent, `Refund: claim cancelled (${claim.name})`, claimId);

    db.prepare('UPDATE rewards SET stock = stock + 1 WHERE id = ?').run(claim.reward_id);

    db.exec('COMMIT');
    return true;
  } catch (err) {
    rollbackQuietly();
    throw err;
  }
}

module.exports = { claimReward, fulfillClaim, cancelClaim };