// Entry point. Starts the Express server.
// Later stages add routes and pages.

const express = require('express');
const db = require('./db'); // opening the database also creates the tables

const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
  res.send('Loyalty Rewards System is running.');
});

// Health check: also proves the database answers
app.get('/health', (req, res) => {
  const row = db.prepare('SELECT COUNT(*) AS tables FROM sqlite_master WHERE type = ?').get('table');
  res.json({ status: 'ok', database: 'connected', tables: row.tables });
});

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});