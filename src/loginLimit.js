// Limits failed logins (customer and admin) per account name and per IP address.
// Mounted in server.js in front of POST /login and POST /admin/login.

const db = require('./db');

db.exec(`
  CREATE TABLE IF NOT EXISTS login_attempts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    scope      TEXT NOT NULL CHECK (scope IN ('user', 'admin')),
    identifier TEXT NOT NULL,
    ip         TEXT,
    success    INTEGER NOT NULL CHECK (success IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_login_ident ON login_attempts(scope, identifier, created_at);
  CREATE INDEX IF NOT EXISTS idx_login_ip    ON login_attempts(scope, ip, created_at);
`);

const LIMITS = {
  windowMinutes: 15,        // how far back we look
  maxFailsPerIdentifier: 5, // failed logins for one email / username
  maxFailsPerIp: 20,        // failed logins from one IP address
};

const MESSAGE = 'Too many failed login attempts. Please wait 15 minutes and try again.';

function isoMinutesAgo(minutes) {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString();
}

function countFailures(scope, column, value, sinceIso) {
  // "column" is chosen by this file, never by user input.
  return db
    .prepare(
      `SELECT COUNT(*) AS n FROM login_attempts
        WHERE scope = ? AND ${column} = ? AND success = 0 AND created_at >= ?`
    )
    .get(scope, value, sinceIso).n;
}

function record(scope, identifier, ip, success) {
  db.prepare(
    'INSERT INTO login_attempts (scope, identifier, ip, success) VALUES (?, ?, ?, ?)'
  ).run(scope, identifier, ip, success);
}

// scope = 'user' (customer login) or 'admin' (admin login)
function limitLogins(scope) {
  const field = scope === 'admin' ? 'username' : 'email';

  return function (req, res, next) {
    const identifier = String((req.body && req.body[field]) || '')
      .trim()
      .toLowerCase()
      .slice(0, 254);
    const ip = String(req.ip || 'unknown');
    const since = isoMinutesAgo(LIMITS.windowMinutes);

    const locked =
      countFailures(scope, 'identifier', identifier, since) >= LIMITS.maxFailsPerIdentifier ||
      countFailures(scope, 'ip', ip, since) >= LIMITS.maxFailsPerIp;

    if (locked) {
      // Do not even look at the password while locked out.
      if (scope === 'admin') {
        return res.status(429).render('admin/login', {
          errors: [MESSAGE],
          values: { username: identifier },
        });
      }
      return res.status(429).render('login', {
        errors: [MESSAGE],
        values: { email: identifier },
        next: '',
      });
    }

    // After the route has answered, store the result.
    res.on('finish', () => {
      try {
        if (res.statusCode === 401) record(scope, identifier, ip, 0);
        else if (res.statusCode === 302) record(scope, identifier, ip, 1);
      } catch (err) {
        console.error('Could not record login attempt:', err);
      }
    });

    next();
  };
}

// Housekeeping: attempts older than one day are not needed.
function deleteOldAttempts() {
  db.prepare('DELETE FROM login_attempts WHERE created_at < ?').run(isoMinutesAgo(24 * 60));
}

module.exports = { limitLogins, deleteOldAttempts, LIMITS };