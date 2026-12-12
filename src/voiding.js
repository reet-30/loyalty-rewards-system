// Voiding codes: one batch at a time, or a single code the admin types in.

const db = require('./db');
const { normalizeCode, isValidCodeFormat, hashCode } = require('./codes');

// Marks the batch as voided and voids every UNUSED code in it.
// Codes that were already redeemed stay redeemed (the customer keeps the points).
// Returns { codesVoided } or null if the batch does not exist or is already voided.
function voidBatch(batchId) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const batch = db
      .prepare("UPDATE code_batches SET status = 'voided' WHERE id = ? AND status = 'active'")
      .run(batchId);

    if (batch.changes === 0) {
      db.exec('ROLLBACK');
      return null;
    }

    const codes = db
      .prepare("UPDATE codes SET status = 'voided' WHERE batch_id = ? AND status = 'unused'")
      .run(batchId);

    db.exec('COMMIT');
    return { codesVoided: Number(codes.changes) };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (ignored) {
      // no open transaction
    }
    throw err;
  }
}

// The admin types the code (the database only holds hashes).
// Returns { ok: true, codeId } or { ok: false, message }.
function voidCode(input) {
  const normalized = normalizeCode(input);
  if (!isValidCodeFormat(normalized)) {
    return { ok: false, message: 'That does not look like a valid code (12 letters and numbers).' };
  }

  const hash = hashCode(normalized);
  const row = db.prepare('SELECT id FROM codes WHERE code_hash = ?').get(hash);
  const result = db
    .prepare("UPDATE codes SET status = 'voided' WHERE code_hash = ? AND status = 'unused'")
    .run(hash);

  if (result.changes === 1) return { ok: true, codeId: row.id };
  return { ok: false, message: 'No unused code matches. It may not exist, or it is already used or voided.' };
}

module.exports = { voidBatch, voidCode };