// Read-only queries for the admin dashboard and the suspicious-activity page.

const db = require('./db');
require('./loginLimit'); // makes sure the login_attempts table exists

// The rules for "suspicious" (all measured over the last 24 hours).
const THRESHOLDS = {
  windowHours: 24,
  failedCodesPerUser: 3,
  redemptionsPerUser: 10,
  failedCodesPerIp: 5,
  accountsPerIp: 3,
  failedLoginsPerName: 5,
};

function hoursAgoIso(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function getDashboardStats() {
  const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

  const codes = db.prepare(`
    SELECT COUNT(*) AS total,
           COALESCE(SUM(status = 'unused'), 0)   AS unused,
           COALESCE(SUM(status = 'redeemed'), 0) AS redeemed,
           COALESCE(SUM(status = 'voided'), 0)   AS voided
    FROM codes
  `).get();

  const points = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN code_id IS NOT NULL THEN change END), 0)                      AS earned,
      COALESCE(-SUM(CASE WHEN claim_id IS NOT NULL AND change < 0 THEN change END), 0)     AS spent,
      COALESCE(SUM(CASE WHEN claim_id IS NOT NULL AND change > 0 THEN change END), 0)      AS refunded,
      COALESCE(SUM(change), 0)                                                             AS outstanding
    FROM points_ledger
  `).get();

  const pendingClaims = db
    .prepare("SELECT COUNT(*) AS n FROM reward_claims WHERE status = 'pending'")
    .get().n;

  const failedToday = db
    .prepare('SELECT COUNT(*) AS n FROM redemption_attempts WHERE success = 0 AND created_at >= ?')
    .get(hoursAgoIso(24)).n;

  const byProduct = db.prepare(`
    SELECT p.name,
           COUNT(c.id) AS generated,
           COALESCE(SUM(c.status = 'redeemed'), 0) AS redeemed,
           COALESCE(SUM(c.status = 'voided'), 0)   AS voided
    FROM products p
    LEFT JOIN code_batches b ON b.product_id = p.id
    LEFT JOIN codes c ON c.batch_id = b.id
    GROUP BY p.id
    ORDER BY p.id
  `).all();

  const perDay = db.prepare(`
    SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n
    FROM redemption_attempts
    WHERE success = 1 AND created_at >= ?
    GROUP BY day
    ORDER BY day DESC
  `).all(hoursAgoIso(24 * 14));

  return {
    users: count('users'),
    products: count('products'),
    batches: count('code_batches'),
    codes,
    points,
    pendingClaims,
    failedToday,
    byProduct,
    perDay,
  };
}

function getSuspicious() {
  const since = hoursAgoIso(THRESHOLDS.windowHours);

  const failedUsers = db.prepare(`
    SELECT a.user_id, u.name, u.email, COUNT(*) AS fails, MAX(a.created_at) AS last_try
    FROM redemption_attempts a JOIN users u ON u.id = a.user_id
    WHERE a.success = 0 AND a.created_at >= ?
    GROUP BY a.user_id
    HAVING COUNT(*) >= ?
    ORDER BY fails DESC LIMIT 50
  `).all(since, THRESHOLDS.failedCodesPerUser);

  const heavyUsers = db.prepare(`
    SELECT a.user_id, u.name, u.email, COUNT(*) AS redemptions
    FROM redemption_attempts a JOIN users u ON u.id = a.user_id
    WHERE a.success = 1 AND a.created_at >= ?
    GROUP BY a.user_id
    HAVING COUNT(*) >= ?
    ORDER BY redemptions DESC LIMIT 50
  `).all(since, THRESHOLDS.redemptionsPerUser);

  const badIps = db.prepare(`
    SELECT ip, COUNT(*) AS fails, COUNT(DISTINCT user_id) AS accounts
    FROM redemption_attempts
    WHERE success = 0 AND created_at >= ?
    GROUP BY ip
    HAVING COUNT(*) >= ?
    ORDER BY fails DESC LIMIT 50
  `).all(since, THRESHOLDS.failedCodesPerIp);

  const sharedIps = db.prepare(`
    SELECT ip, COUNT(DISTINCT user_id) AS accounts, COUNT(*) AS attempts
    FROM redemption_attempts
    WHERE user_id IS NOT NULL AND created_at >= ?
    GROUP BY ip
    HAVING COUNT(DISTINCT user_id) >= ?
    ORDER BY accounts DESC LIMIT 50
  `).all(since, THRESHOLDS.accountsPerIp);

  const loginFailures = db.prepare(`
    SELECT scope, identifier, COUNT(*) AS fails, MAX(created_at) AS last_try
    FROM login_attempts
    WHERE success = 0 AND created_at >= ?
    GROUP BY scope, identifier
    HAVING COUNT(*) >= ?
    ORDER BY fails DESC LIMIT 50
  `).all(since, THRESHOLDS.failedLoginsPerName);

  return { failedUsers, heavyUsers, badIps, sharedIps, loginFailures };
}

module.exports = { getDashboardStats, getSuspicious, THRESHOLDS };