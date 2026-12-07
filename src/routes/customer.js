// Customer pages: home, register, login, logout, account.

const express = require('express');
const db = require('../db');
const auth = require('../auth');

const router = express.Router();

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Makes sure errors in async handlers reach the error handler (works on any Express version).
const wrap = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

function cleanEmail(value) {
  return String(value || '').trim().toLowerCase();
}

// ---------- Home ----------

router.get('/', (req, res) => {
  res.render('home');
});

// ---------- Register ----------

router.get('/register', (req, res) => {
  if (req.user) return res.redirect('/account');
  res.render('register', { errors: [], values: {} });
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
    return res.status(400).render('register', { errors, values: { name, email } });
  }

  auth.deleteExpiredSessions();
  const token = auth.createSession({ userId });
  auth.setSessionCookie(res, token);
  res.redirect('/account');
}));

// ---------- Login ----------

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/account');
  res.render('login', { errors: [], values: {} });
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
    });
  }

  auth.deleteExpiredSessions();
  const token = auth.createSession({ userId: user.id });
  auth.setSessionCookie(res, token);
  res.redirect('/account');
}));

// ---------- Logout ----------

router.post('/logout', (req, res) => {
  auth.destroySession(req.sessionToken);
  auth.clearSessionCookie(res);
  res.redirect('/');
});

// ---------- Account ----------

router.get('/account', auth.requireUser, (req, res) => {
  // Balance = sum of the points ledger (0 until we add redemptions)
  const { balance } = db
    .prepare('SELECT COALESCE(SUM(change), 0) AS balance FROM points_ledger WHERE user_id = ?')
    .get(req.user.id);
  res.render('account', { user: req.user, balance });
});

module.exports = router;