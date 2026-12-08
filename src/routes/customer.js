// Customer pages: home, register, login, logout, account, redeem, rewards.

const express = require('express');
const db = require('../db');
const auth = require('../auth');
const { redeemCode, getBalance } = require('../redeem');
const { claimReward } = require('../claims');

const router = express.Router();

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Makes sure errors in async handlers reach the error handler.
const wrap = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

function cleanEmail(value) {
  return String(value || '').trim().toLowerCase();
}

// Only one safe "come back to" address is allowed (prevents open-redirect tricks).
function nextValue(value) {
  return value === '/redeem' ? '/redeem' : '';
}
function safeNext(value) {
  return nextValue(value) || '/account';
}

// ---------- Home ----------

router.get('/', (req, res) => {
  res.render('home');
});

// ---------- Register ----------

router.get('/register', (req, res) => {
  if (req.user) return res.redirect(safeNext(req.query.next));
  res.render('register', { errors: [], values: {}, next: nextValue(req.query.next) });
});

router.post('/register', wrap(async (req, res) => {
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const email = cleanEmail(body.email);
  const password = String(body.password || '');
  const errors = [];

  if (name.length < 1 || name.length > 100) {
    errors.push('Name must be 1 to 100 characters.');
  }
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    errors.push('Please enter a valid email address.');
  }
  if (password.length < 8 || password.length > 128) {
    errors.push('Password must be 8 to 128 characters.');
  }
  if (errors.length === 0 && db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    errors.push('An account with this email already exists.');
  }

  let userId = null;
  if (errors.length === 0) {
    const passwordHash = await auth.hashPassword(password);
    try {
      const result = db
        .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
        .run(name, email, passwordHash);
      userId = Number(result.lastInsertRowid);
    } catch (err) {
      // Two people registering the same email at the same instant: the UNIQUE rule catches it
      if (/UNIQUE/i.test(err.message)) {
        errors.push('An account with this email already exists.');
      } else {
        throw err;
      }
    }
  }

  if (errors.length > 0) {
    // Never send the password back to the page
    return res.status(400).render('register', {
      errors,
      values: { name, email },
      next: nextValue(body.next),
    });
  }

  auth.deleteExpiredSessions();
  const token = auth.createSession({ userId });
  auth.setSessionCookie(res, token);
  res.redirect(safeNext(body.next));
}));

// ---------- Login ----------

router.get('/login', (req, res) => {
  if (req.user) return res.redirect(safeNext(req.query.next));
  res.render('login', { errors: [], values: {}, next: nextValue(req.query.next) });
});

router.post('/login', wrap(async (req, res) => {
  const body = req.body || {};
  const email = cleanEmail(body.email);
  const password = String(body.password || '');

  const tooLong = email.length > 254 || password.length > 128;
  const user = tooLong
    ? undefined
    : db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email);

  // Always do one password check, even for unknown emails (same timing)
  const storedHash = user ? user.password_hash : await auth.dummyHash;
  const passwordOk = !tooLong && (await auth.verifyPassword(password, storedHash));

  if (!user || !passwordOk) {
    // Same message for "no such email" and "wrong password"
    return res.status(401).render('login', {
      errors: ['Invalid email or password.'],
      values: { email },
      next: nextValue(body.next),
    });
  }

  auth.deleteExpiredSessions();
  const token = auth.createSession({ userId: user.id });
  auth.setSessionCookie(res, token);
  res.redirect(safeNext(body.next));
}));

// ---------- Logout ----------

router.post('/logout', (req, res) => {
  auth.destroySession(req.sessionToken);
  auth.clearSessionCookie(res);
  res.redirect('/');
});

// ---------- Account ----------

router.get('/account', auth.requireUser, (req, res) => {
  const balance = getBalance(req.user.id);
  const history = db
    .prepare(
      'SELECT change, reason, created_at FROM points_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 10'
    )
    .all(req.user.id);
  res.render('account', { user: req.user, balance, history });
});

// ---------- Redeem a code ----------

router.get('/redeem', (req, res) => {
  // Not logged in: go to login and come back here afterwards
  if (!req.user) return res.redirect('/login?next=/redeem');
  res.render('redeem', { error: null, success: null });
});

router.post('/redeem', auth.requireUser, (req, res) => {
  const body = req.body || {};
  const result = redeemCode({
    userId: req.user.id,
    ip: req.ip,
    input: String(body.code || '').slice(0, 64),
  });

  if (result.ok) {
    return res.render('redeem', { error: null, success: result });
  }
  const status = result.reason === 'locked' || result.reason === 'daily_cap' ? 429 : 400;
  res.status(status).render('redeem', { error: result.message, success: null });
});

// ---------- Rewards catalog and claims ----------

function renderRewards(req, res, status, error, success) {
  const rewards = db
    .prepare('SELECT id, name, points_cost, stock FROM rewards WHERE active = 1 ORDER BY points_cost, id')
    .all();
  const claims = db
    .prepare(
      `SELECT c.created_at, c.points_spent, c.status, r.name AS reward_name
         FROM reward_claims c JOIN rewards r ON r.id = c.reward_id
        WHERE c.user_id = ? ORDER BY c.id DESC LIMIT 10`
    )
    .all(req.user.id);
  res.status(status).render('rewards', {
    rewards,
    claims,
    balance: getBalance(req.user.id),
    error,
    success,
  });
}

router.get('/rewards', auth.requireUser, (req, res) => {
  renderRewards(req, res, 200, null, null);
});

router.post('/rewards/:id/claim', auth.requireUser, (req, res) => {
  const idText = String(req.params.id || '');
  if (!/^\d{1,9}$/.test(idText)) return res.status(404).send('Not found');

  const result = claimReward({ userId: req.user.id, rewardId: Number(idText) });
  if (result.ok) {
    return renderRewards(req, res, 200, null, `You claimed "${result.rewardName}". The owner will send it to you soon.`);
  }
  renderRewards(req, res, 400, result.message, null);
});

module.exports = router;