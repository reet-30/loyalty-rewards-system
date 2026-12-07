// Password hashing, sessions and cookie handling.
// Used by the customer routes now and by the admin routes in a later stage.

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const db = require('./db');

const scrypt = promisify(crypto.scrypt);

const SESSION_COOKIE = 'sid';
const SESSION_HOURS = 24;
const KEY_LENGTH = 64;

// ---------- Passwords ----------

// Returns "salt:hash" (both in hex). A new random salt is used every time.
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, KEY_LENGTH);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

// Re-computes the hash with the stored salt and compares in constant time.
async function verifyPassword(password, stored) {
  const [saltHex, keyHex] = String(stored).split(':');
  if (!saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  if (expected.length === 0) return false;
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// A fake hash used when the email is unknown, so "unknown email" and
// "wrong password" take about the same time (less information for attackers).
const dummyHash = hashPassword('not-a-real-password');

// ---------- Sessions ----------

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Creates a session row and returns the raw token (which goes into the cookie).
// Only the SHA-256 of the token is stored in the database.
function createSession({ userId = null, adminId = null }) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000).toISOString();
  db.prepare(
    'INSERT INTO sessions (id, user_id, admin_id, expires_at) VALUES (?, ?, ?, ?)'
  ).run(hashToken(token), userId, adminId, expiresAt);
  return token;
}

function destroySession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE id = ?').run(hashToken(token));
}

function deleteExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
}

// ---------- Cookies ----------

function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    cookies[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  return cookies;
}

function cookieString(value, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE}=${value}`,
    'HttpOnly',        // JavaScript in the page cannot read it
    'SameSite=Lax',    // not sent on cross-site form posts (basic CSRF protection)
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (process.env.NODE_ENV === 'production') parts.push('Secure'); // HTTPS only
  return parts.join('; ');
}

function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie', cookieString(token, SESSION_HOURS * 60 * 60));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', cookieString('', 0));
}

// ---------- Middleware ----------

// Runs on every request: finds out who is logged in (if anyone).
function loadSession(req, res, next) {
  req.user = null;
  req.admin = null;
  req.sessionToken = null;

  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (token && /^[0-9a-f]{64}$/.test(token)) {
    const row = db.prepare(`
      SELECT s.user_id, s.admin_id,
             u.name AS user_name, u.email AS user_email,
             a.username AS admin_username
      FROM sessions s
      LEFT JOIN users  u ON u.id = s.user_id
      LEFT JOIN admins a ON a.id = s.admin_id
      WHERE s.id = ? AND s.expires_at > ?
    `).get(hashToken(token), new Date().toISOString());

    if (row) {
      req.sessionToken = token;
      if (row.user_id) {
        req.user = { id: row.user_id, name: row.user_name, email: row.user_email };
      }
      if (row.admin_id) {
        req.admin = { id: row.admin_id, username: row.admin_username };
      }
    }
  }

  res.locals.currentUser = req.user; // available in every page template
  next();
}

function requireUser(req, res, next) {
  if (!req.user) return res.redirect('/login');
  next();
}

function requireAdmin(req, res, next) {
  if (!req.admin) return res.redirect('/admin/login');
  next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  dummyHash,
  createSession,
  destroySession,
  deleteExpiredSessions,
  setSessionCookie,
  clearSessionCookie,
  loadSession,
  requireUser,
  requireAdmin,
};