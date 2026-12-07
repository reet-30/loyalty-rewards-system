// Creates a batch of codes. Stores only hashes; returns the plain codes ONCE.

const db = require('./db');
const { generateCode, hashCode } = require('./codes');

function createBatch({ productId, quantity, adminId }) {
  const product = db
    .prepare('SELECT id, name, points_value, active FROM products WHERE id = ?')
    .get(productId);
  if (!product || !product.active) throw new Error('Product not found or not active.');

  // One transaction: either the whole batch is saved, or nothing is.
  db.exec('BEGIN');
  try {
    const batchId = Number(
      db
        .prepare('INSERT INTO code_batches (product_id, quantity, created_by) VALUES (?, ?, ?)')
        .run(productId, quantity, adminId).lastInsertRowid
    );

    const insert = db.prepare('INSERT INTO codes (batch_id, code_hash) VALUES (?, ?)');
    const codes = [];
    while (codes.length < quantity) {
      const code = generateCode();
      try {
        insert.run(batchId, hashCode(code));
        codes.push(code);
      } catch (err) {
        // A duplicate hash is practically impossible; if it happens, just draw another code.
        if (!/UNIQUE/i.test(err.message)) throw err;
      }
    }

    db.exec('COMMIT');
    return { batchId, product, codes };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { createBatch };