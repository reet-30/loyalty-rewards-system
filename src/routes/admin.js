// Admin pages: login, logout, dashboard, products, batches (CSV export, voiding),
// rewards, claims, suspicious activity, audit log.

const express = require('express');
const db = require('../db');
const auth = require('../auth');
const audit = require('../audit');
const { createBatch } = require('../batches');
const { toCsv } = require('../csv');
const { formatCode } = require('../codes');
const { fulfillClaim, cancelClaim } = require('../claims');
const { getDashboardStats, getSuspicious, THRESHOLDS } = require('../stats');
const { voidBatch, voidCode } = require('../voiding');

const router = express.Router();

const MAX_BATCH_SIZE = 5000;

// Makes sure errors in async handlers reach the error handler.
const wrap = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

// "12" -> 12, anything else (blank, "1.5", "abc", "-3") -> null
function toInt(value) {
  const text = String(value === undefined || value === null ? '' : value).trim();
  return /^\d{1,9}$/.test(text) ? Number(text) : null;
}

// ---------- Login / logout ----------

router.get('/login', (req, res) => {
  if (req.admin) return res.redirect('/admin');
  res.render('admin/login', { errors: [], values: {} });
});

router.post('/login', wrap(async (req, res) => {
  const body = req.body || {};
  const username = String(body.username || '').trim();
  const password = String(body.password || '');

  const tooLong = username.length > 100 || password.length > 128;
  const admin = tooLong
    ? undefined
    : db.prepare('SELECT id, username, password_hash FROM admins WHERE username = ?').get(username);

  // Always do one password check, even for unknown usernames (same timing)
  const storedHash = admin ? admin.password_hash : await auth.dummyHash;
  const passwordOk = !tooLong && (await auth.verifyPassword(password, storedHash));

  if (!admin || !passwordOk) {
    audit.logAction('admin-login', 'admin_login_failed', {
      username: username.slice(0, 100),
      ip: req.ip,
    });
    return res.status(401).render('admin/login', {
      errors: ['Invalid username or password.'],
      values: { username },
    });
  }

  auth.deleteExpiredSessions();
  const token = auth.createSession({ adminId: admin.id });
  auth.setSessionCookie(res, token);
  audit.logAction(`admin:${admin.username}`, 'admin_login', { ip: req.ip });
  res.redirect('/admin');
}));

router.post('/logout', (req, res) => {
  if (req.admin) audit.logAction(`admin:${req.admin.username}`, 'admin_logout');
  auth.destroySession(req.sessionToken);
  auth.clearSessionCookie(res);
  res.redirect('/admin/login');
});

// ---------- Dashboard ----------

router.get('/', auth.requireAdmin, (req, res) => {
  res.render('admin/dashboard', { admin: req.admin, stats: getDashboardStats() });
});

// ---------- Suspicious activity and audit log ----------

router.get('/suspicious', auth.requireAdmin, (req, res) => {
  res.render('admin/suspicious', { s: getSuspicious(), t: THRESHOLDS });
});

router.get('/audit', auth.requireAdmin, (req, res) => {
  const entries = db
    .prepare('SELECT id, actor, action, details, created_at FROM audit_log ORDER BY id DESC LIMIT 200')
    .all();
  res.render('admin/audit', { entries });
});

// ---------- Products ----------

function renderProducts(res, status, errors, values) {
  const products = db
    .prepare('SELECT id, name, points_value, active FROM products ORDER BY id')
    .all();
  res.status(status).render('admin/products', { products, errors, values });
}

router.get('/products', auth.requireAdmin, (req, res) => {
  renderProducts(res, 200, [], {});
});

router.post('/products', auth.requireAdmin, (req, res) => {
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const points = toInt(body.points_value);
  const errors = [];

  if (name.length < 1 || name.length > 100) errors.push('Name must be 1 to 100 characters.');
  if (points === null || points < 1 || points > 100000) {
    errors.push('Points must be a whole number from 1 to 100000.');
  }

  if (errors.length > 0) {
    return renderProducts(res, 400, errors, { name, points_value: String(body.points_value || '') });
  }

  const result = db
    .prepare('INSERT INTO products (name, points_value) VALUES (?, ?)')
    .run(name, points);
  audit.logAction(`admin:${req.admin.username}`, 'product_created', {
    productId: Number(result.lastInsertRowid),
    name,
    points,
  });
  res.redirect('/admin/products');
});

router.post('/products/:id/toggle', auth.requireAdmin, (req, res) => {
  const id = toInt(req.params.id);
  if (id === null) return res.status(404).send('Not found');

  const result = db.prepare('UPDATE products SET active = 1 - active WHERE id = ?').run(id);
  if (result.changes === 0) return res.status(404).send('Not found');

  audit.logAction(`admin:${req.admin.username}`, 'product_toggled', { productId: id });
  res.redirect('/admin/products');
});

// ---------- Batches ----------

function renderBatches(res, status, errors, values, message = null) {
  const products = db
    .prepare('SELECT id, name, points_value FROM products WHERE active = 1 ORDER BY name')
    .all();
  const batches = db.prepare(`
    SELECT b.id, p.name AS product_name, b.quantity, b.status, b.created_at,
           (SELECT COUNT(*) FROM codes c WHERE c.batch_id = b.id AND c.status = 'redeemed') AS redeemed
    FROM code_batches b
    JOIN products p ON p.id = b.product_id
    ORDER BY b.id DESC
  `).all();
  res.status(status).render('admin/batches', { products, batches, errors, values, message });
}

router.get('/batches', auth.requireAdmin, (req, res) => {
  renderBatches(res, 200, [], {});
});

router.post('/batches', auth.requireAdmin, (req, res) => {
  const body = req.body || {};
  const productId = toInt(body.product_id);
  const quantity = toInt(body.quantity);
  const errors = [];

  const product =
    productId === null
      ? undefined
      : db.prepare('SELECT id, name, points_value, active FROM products WHERE id = ?').get(productId);

  if (!product || !product.active) errors.push('Please choose an active product.');
  if (quantity === null || quantity < 1 || quantity > MAX_BATCH_SIZE) {
    errors.push(`Quantity must be a whole number from 1 to ${MAX_BATCH_SIZE}.`);
  }

  if (errors.length > 0) {
    return renderBatches(res, 400, errors, {
      productId: String(body.product_id || ''),
      quantity: String(body.quantity || ''),
    });
  }

  const { batchId, codes } = createBatch({
    productId: product.id,
    quantity,
    adminId: req.admin.id,
  });

  audit.logAction(`admin:${req.admin.username}`, 'batch_created', {
    batchId,
    productId: product.id,
    quantity,
  });

  // The CSV is the ONLY place the plain codes ever appear.
  const baseUrl = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const rows = [['code', 'redeem_url', 'product', 'points', 'batch_id']];
  for (const code of codes) {
    rows.push([formatCode(code), `${baseUrl}/redeem#code=${code}`, product.name, product.points_value, batchId]);
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="batch-${batchId}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(toCsv(rows));
});

// ---------- Voiding ----------

function findBatchForVoid(id) {
  return db.prepare(`
    SELECT b.id, b.status, b.quantity, p.name AS product_name,
           (SELECT COUNT(*) FROM codes c WHERE c.batch_id = b.id AND c.status = 'redeemed') AS redeemed,
           (SELECT COUNT(*) FROM codes c WHERE c.batch_id = b.id AND c.status = 'unused')   AS unused
    FROM code_batches b JOIN products p ON p.id = b.product_id
    WHERE b.id = ?
  `).get(id);
}

// Confirmation page (voiding cannot be undone)
router.get('/batches/:id/void', auth.requireAdmin, (req, res) => {
  const id = toInt(req.params.id);
  if (id === null) return res.status(404).send('Not found');

  const batch = findBatchForVoid(id);
  if (!batch) return res.status(404).send('Not found');
  if (batch.status !== 'active') {
    return renderBatches(res, 400, ['That batch is already voided.'], {});
  }
  res.render('admin/void_batch', { batch });
});

router.post('/batches/:id/void', auth.requireAdmin, (req, res) => {
  const id = toInt(req.params.id);
  if (id === null) return res.status(404).send('Not found');

  const result = voidBatch(id);
  if (!result) return renderBatches(res, 400, ['That batch does not exist or is already voided.'], {});

  audit.logAction(`admin:${req.admin.username}`, 'batch_voided', {
    batchId: id,
    codesVoided: result.codesVoided,
  });
  renderBatches(res, 200, [], {}, `Batch ${id} voided. ${result.codesVoided} unused code(s) no longer work.`);
});

router.post('/codes/void', auth.requireAdmin, (req, res) => {
  const result = voidCode(String((req.body && req.body.code) || '').slice(0, 64));

  if (!result.ok) return renderBatches(res, 400, [result.message], {});

  // The plain code is never written to the log, only the database id.
  audit.logAction(`admin:${req.admin.username}`, 'code_voided', { codeId: result.codeId });
  renderBatches(res, 200, [], {}, 'Code voided. It can no longer be redeemed.');
});

// ---------- Rewards ----------

function renderRewardsAdmin(res, status, errors, values) {
  const rewards = db
    .prepare('SELECT id, name, points_cost, stock, active FROM rewards ORDER BY id')
    .all();
  res.status(status).render('admin/rewards', { rewards, errors, values });
}

router.get('/rewards', auth.requireAdmin, (req, res) => {
  renderRewardsAdmin(res, 200, [], {});
});

router.post('/rewards', auth.requireAdmin, (req, res) => {
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const cost = toInt(body.points_cost);
  const stock = toInt(body.stock);
  const errors = [];

  if (name.length < 1 || name.length > 100) errors.push('Name must be 1 to 100 characters.');
  if (cost === null || cost < 1 || cost > 1000000) {
    errors.push('Points cost must be a whole number from 1 to 1000000.');
  }
  if (stock === null || stock > 100000) {
    errors.push('Stock must be a whole number from 0 to 100000.');
  }

  if (errors.length > 0) {
    return renderRewardsAdmin(res, 400, errors, {
      name,
      points_cost: String(body.points_cost || ''),
      stock: String(body.stock || ''),
    });
  }

  const result = db
    .prepare('INSERT INTO rewards (name, points_cost, stock) VALUES (?, ?, ?)')
    .run(name, cost, stock);
  audit.logAction(`admin:${req.admin.username}`, 'reward_created', {
    rewardId: Number(result.lastInsertRowid),
    name,
    cost,
    stock,
  });
  res.redirect('/admin/rewards');
});

router.post('/rewards/:id/toggle', auth.requireAdmin, (req, res) => {
  const id = toInt(req.params.id);
  if (id === null) return res.status(404).send('Not found');

  const result = db.prepare('UPDATE rewards SET active = 1 - active WHERE id = ?').run(id);
  if (result.changes === 0) return res.status(404).send('Not found');

  audit.logAction(`admin:${req.admin.username}`, 'reward_toggled', { rewardId: id });
  res.redirect('/admin/rewards');
});

// ---------- Claims ----------

function renderClaims(res, message) {
  const claims = db
    .prepare(
      `SELECT c.id, c.created_at, c.points_spent, c.status,
              u.name AS user_name, u.email AS user_email, r.name AS reward_name
         FROM reward_claims c
         JOIN users u   ON u.id = c.user_id
         JOIN rewards r ON r.id = c.reward_id
        ORDER BY (c.status = 'pending') DESC, c.id DESC`
    )
    .all();
  res.render('admin/claims', { claims, message });
}

router.get('/claims', auth.requireAdmin, (req, res) => {
  renderClaims(res, null);
});

router.post('/claims/:id/fulfill', auth.requireAdmin, (req, res) => {
  const id = toInt(req.params.id);
  if (id === null) return res.status(404).send('Not found');

  const done = fulfillClaim(id);
  if (done) audit.logAction(`admin:${req.admin.username}`, 'claim_fulfilled', { claimId: id });
  if (!done) return renderClaims(res, 'That claim is not pending any more.');
  res.redirect('/admin/claims');
});

router.post('/claims/:id/cancel', auth.requireAdmin, (req, res) => {
  const id = toInt(req.params.id);
  if (id === null) return res.status(404).send('Not found');

  const done = cancelClaim(id);
  if (done) audit.logAction(`admin:${req.admin.username}`, 'claim_cancelled', { claimId: id });
  if (!done) return renderClaims(res, 'That claim is not pending any more.');
  res.redirect('/admin/claims');
});

module.exports = router;