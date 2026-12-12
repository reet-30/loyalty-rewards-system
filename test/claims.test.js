// Tests for claiming rewards, stock, fulfilling and cancelling.

process.env.DB_PATH = ':memory:';
process.env.CODE_HMAC_SECRET = 'test-secret-for-automated-tests-only';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const db = require('../src/db');
const { getBalance } = require('../src/redeem');
const { claimReward, fulfillClaim, cancelClaim } = require('../src/claims');

let counter = 0;

function newUser(points = 0) {
  counter += 1;
  const result = db
    .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
    .run(`User ${counter}`, `claimuser${counter}@example.com`, 'x:y');
  const id = Number(result.lastInsertRowid);
  if (points > 0) {
    db.prepare('INSERT INTO points_ledger (user_id, change, reason) VALUES (?, ?, ?)').run(id, points, 'test points');
  }
  return id;
}

function newReward(cost, stock, active = 1) {
  counter += 1;
  const result = db
    .prepare('INSERT INTO rewards (name, points_cost, stock, active) VALUES (?, ?, ?, ?)')
    .run(`Reward ${counter}`, cost, stock, active);
  return Number(result.lastInsertRowid);
}

const stockOf = (rewardId) => db.prepare('SELECT stock FROM rewards WHERE id = ?').get(rewardId).stock;

describe('claiming a reward', () => {
  test('a claim takes the points, takes one from stock and starts as pending', () => {
    const user = newUser(500);
    const reward = newReward(200, 3);

    const result = claimReward({ userId: user, rewardId: reward });

    assert.equal(result.ok, true);
    assert.equal(getBalance(user), 300);
    assert.equal(stockOf(reward), 2);
    const claim = db.prepare('SELECT status, points_spent FROM reward_claims WHERE id = ?').get(result.claimId);
    assert.equal(claim.status, 'pending');
    assert.equal(claim.points_spent, 200);
  });

  test('not enough points: refused, nothing changes', () => {
    const user = newUser(100);
    const reward = newReward(200, 3);

    const result = claimReward({ userId: user, rewardId: reward });

    assert.equal(result.ok, false);
    assert.equal(getBalance(user), 100);
    assert.equal(stockOf(reward), 3);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reward_claims WHERE user_id = ?').get(user).n, 0);
  });

  test('out of stock: refused and the points stay', () => {
    const user = newUser(500);
    const reward = newReward(100, 0);

    const result = claimReward({ userId: user, rewardId: reward });

    assert.equal(result.ok, false);
    assert.equal(getBalance(user), 500);
  });

  test('the last item can be claimed only once', () => {
    const first = newUser(500);
    const second = newUser(500);
    const reward = newReward(100, 1);

    assert.equal(claimReward({ userId: first, rewardId: reward }).ok, true);
    assert.equal(claimReward({ userId: second, rewardId: reward }).ok, false);
    assert.equal(stockOf(reward), 0);
    assert.equal(getBalance(second), 500);
  });

  test('inactive or unknown rewards cannot be claimed', () => {
    const user = newUser(500);
    assert.equal(claimReward({ userId: user, rewardId: newReward(100, 5, 0) }).ok, false);
    assert.equal(claimReward({ userId: user, rewardId: 999999 }).ok, false);
    assert.equal(getBalance(user), 500);
  });

  test('the balance can never go below zero by claiming repeatedly', () => {
    const user = newUser(250);
    const reward = newReward(100, 10);

    assert.equal(claimReward({ userId: user, rewardId: reward }).ok, true);
    assert.equal(claimReward({ userId: user, rewardId: reward }).ok, true);
    assert.equal(claimReward({ userId: user, rewardId: reward }).ok, false); // only 50 left
    assert.equal(getBalance(user), 50);
  });

  test('the price is locked into the claim even if the reward price changes later', () => {
    const user = newUser(500);
    const reward = newReward(100, 5);
    const { claimId } = claimReward({ userId: user, rewardId: reward });

    db.prepare('UPDATE rewards SET points_cost = 999 WHERE id = ?').run(reward);

    assert.equal(db.prepare('SELECT points_spent FROM reward_claims WHERE id = ?').get(claimId).points_spent, 100);
  });
});

describe('cancelling and fulfilling', () => {
  test('cancel refunds the points and returns the item to stock', () => {
    const user = newUser(500);
    const reward = newReward(200, 3);
    const { claimId } = claimReward({ userId: user, rewardId: reward });

    assert.equal(cancelClaim(claimId), true);

    assert.equal(getBalance(user), 500);
    assert.equal(stockOf(reward), 3);
    assert.equal(db.prepare('SELECT status FROM reward_claims WHERE id = ?').get(claimId).status, 'cancelled');
  });

  test('a claim can be refunded only once', () => {
    const user = newUser(500);
    const reward = newReward(200, 3);
    const { claimId } = claimReward({ userId: user, rewardId: reward });

    assert.equal(cancelClaim(claimId), true);
    assert.equal(cancelClaim(claimId), false);

    assert.equal(getBalance(user), 500); // not 700
    assert.equal(stockOf(reward), 3); // not 4
  });

  test('fulfilling a claim marks it done and it can no longer be cancelled', () => {
    const user = newUser(500);
    const reward = newReward(200, 3);
    const { claimId } = claimReward({ userId: user, rewardId: reward });

    assert.equal(fulfillClaim(claimId), true);
    assert.equal(cancelClaim(claimId), false);
    assert.equal(fulfillClaim(claimId), false);

    assert.equal(getBalance(user), 300); // no refund
    assert.equal(db.prepare('SELECT status FROM reward_claims WHERE id = ?').get(claimId).status, 'fulfilled');
  });

  test('a cancelled claim cannot be fulfilled', () => {
    const user = newUser(500);
    const reward = newReward(200, 3);
    const { claimId } = claimReward({ userId: user, rewardId: reward });

    cancelClaim(claimId);
    assert.equal(fulfillClaim(claimId), false);
  });

  test('unknown claim ids do nothing', () => {
    assert.equal(cancelClaim(999999), false);
    assert.equal(fulfillClaim(999999), false);
  });
});

describe('the ledger is the single source of truth', () => {
  test('balance equals the sum of all ledger rows after a mix of actions', () => {
    const user = newUser(1000);
    const reward = newReward(300, 5);

    const first = claimReward({ userId: user, rewardId: reward });
    claimReward({ userId: user, rewardId: reward });
    cancelClaim(first.claimId);

    const sum = db.prepare('SELECT SUM(change) AS s FROM points_ledger WHERE user_id = ?').get(user).s;
    assert.equal(sum, 700);
    assert.equal(getBalance(user), 700);
  });
});