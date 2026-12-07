// Entry point. Starts a minimal Express server.
// Later stages add the database, routes and pages.

const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;

// Simple route: "when someone opens /, run this function"
app.get('/', (req, res) => {
  res.send('Loyalty Rewards System is running.');
});

// Health check, handy for testing and deployment
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});