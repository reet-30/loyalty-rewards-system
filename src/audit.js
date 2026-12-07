// Writes one line to the audit_log table.

const db = require('./db');

function logAction(actor, action, details = null) {
  db.prepare('INSERT INTO audit_log (actor, action, details) VALUES (?, ?, ?)').run(
    actor,
    action,
    details === null ? null : JSON.stringify(details)
  );
}

module.exports = { logAction };