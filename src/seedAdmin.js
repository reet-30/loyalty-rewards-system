// Creates the single admin account from .env, but only if no admin exists yet.
// Changing .env later does NOT change an existing admin.

const db = require('./db');
const auth = require('./auth');

const PLACEHOLDER = 'replace-with-a-strong-password';

async function seedAdmin() {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM admins').get();
  if (n > 0) return 'exists';

  const username = (process.env.ADMIN_USERNAME || '').trim();
  const password = process.env.ADMIN_PASSWORD || '';

  if (!username || password.length < 8 || password === PLACEHOLDER) {
    console.warn(
      'No admin account created. Set ADMIN_USERNAME and a strong ADMIN_PASSWORD ' +
        '(at least 8 characters) in .env, then restart.'
    );
    return 'skipped';
  }

  const hash = await auth.hashPassword(password);
  db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(username, hash);
  console.log(`Admin account "${username}" created.`);
  return 'created';
}

module.exports = { seedAdmin };