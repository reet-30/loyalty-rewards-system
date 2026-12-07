// Opens the SQLite database and makes sure all tables exist.
// Any other file can do: const db = require('./db');

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// DB_PATH comes from .env. Use ':memory:' for a throwaway database (handy in tests).
const dbPath = process.env.DB_PATH || './data/loyalty.db';

if (dbPath !== ':memory:') {
  // Create the "data" folder if it does not exist yet
  fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
}

const db = new DatabaseSync(dbPath);

// WAL mode = better behaviour with several requests at once
db.exec('PRAGMA journal_mode = WAL;');
// SQLite does NOT enforce foreign keys unless you turn this on for each connection
db.exec('PRAGMA foreign_keys = ON;');

// Create the tables (safe to run every time the app starts)
const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

module.exports = db;