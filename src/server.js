// Entry point. Builds the Express app and starts it.
// The app is exported so automated tests can use it without opening a port.

const path = require('node:path');
const express = require('express');
const db = require('./db'); // opening the database also creates the tables
const auth = require('./auth');
const { seedAdmin } = require('./seedAdmin');
const { limitLogins, deleteOldAttempts } = require('./loginLimit');
const customerRoutes = require('./routes/customer');
const adminRoutes = require('./routes/admin');

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

// Basic security headers on every response
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; form-action 'self'; frame-ancestors 'none'"
  );
  next();
});

// Read HTML form data (limited to 10 KB)
app.use(express.urlencoded({ extended: false, limit: '10kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// On every request: find out who is logged in
app.use(auth.loadSession);

// Failed-login limits (these run before the login routes below)
app.post('/login', limitLogins('user'));
app.post('/admin/login', limitLogins('admin'));

// Health check: also proves the database answers
app.get('/health', (req, res) => {
  const row = db.prepare('SELECT COUNT(*) AS tables FROM sqlite_master WHERE type = ?').get('table');
  res.json({ status: 'ok', database: 'connected', tables: row.tables });
});

app.use('/admin', adminRoutes);
app.use('/', customerRoutes);

// Unknown page
app.use((req, res) => {
  res.status(404).send('Page not found');
});

// Unexpected error: log it, but do not show details to the visitor
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send('Something went wrong');
});

module.exports = app;

// Start listening only when run directly (not when imported by tests)
if (require.main === module) {
  auth.deleteExpiredSessions();
  deleteOldAttempts();
  seedAdmin()
    .then(() => {
      app.listen(PORT, () => {
        console.log(`Server listening on http://localhost:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Startup failed:', err);
      process.exit(1);
    });
}