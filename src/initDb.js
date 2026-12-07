// Run with: npm run db:init
// Creates the database (if needed) and prints the tables so you can see it worked.

const db = require('./db');

const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
  .all();

console.log(`Database ready. ${tables.length} tables:`);
for (const t of tables) {
  const { n } = db.prepare(`SELECT COUNT(*) AS n FROM ${t.name}`).get();
  console.log(` - ${t.name} (${n} rows)`);
}