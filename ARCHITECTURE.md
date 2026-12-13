# Architecture

## Stack and reasons

| Part | Choice | Why |
|---|---|---|
| Server | Node.js + Express | Small, easy to explain, and Node was already installed. |
| Database | SQLite through Node's built-in `node:sqlite` | No install and no native build problems on Windows. The queries are close to MySQL. Upgrade path: PostgreSQL. |
| Pages | Server-rendered EJS templates | No separate front-end project. Simple to explain. |
| Passwords | `crypto.scrypt` with a random salt per user | Strong, slow-by-design hash that ships with Node. |
| Box codes | `crypto.randomBytes` plus HMAC-SHA256 | Cryptographically secure randomness. A secret key means a leaked database cannot verify codes. |
| Tests | Node's built-in test runner (`node:test`) | Zero extra tools. |
| Dependencies | Only `express` and `ejs` | Fewer packages means a smaller attack surface and less to explain. `.env` is loaded with Node's `--env-file`. |

## Structure

```
src/
  server.js        app setup, security headers, route mounting
  db.js            opens SQLite, turns on foreign keys, creates tables
  schema.sql       all tables, CHECK rules and indexes
  auth.js          scrypt, sessions, cookies, login guards
  codes.js         generate, normalise, hash box codes
  batches.js       create a batch of codes (one transaction)
  redeem.js        the redemption logic and fraud limits
  claims.js        claim, fulfil and cancel rewards
  voiding.js       void a batch or a single code
  stats.js         dashboard numbers and suspicious-activity rules
  loginLimit.js    login attempt limiter (middleware)
  csv.js, audit.js, seedAdmin.js
  routes/customer.js, routes/admin.js
views/             EJS pages (customer and admin)
public/            style.css, redeem.js (QR prefill)
test/              automated tests
```

## Data model

```mermaid
erDiagram
    USERS ||--o{ POINTS_LEDGER : has
    USERS ||--o{ REDEMPTION_ATTEMPTS : makes
    USERS ||--o{ REWARD_CLAIMS : makes
    USERS ||--o{ SESSIONS : has
    ADMINS ||--o{ SESSIONS : has
    ADMINS ||--o{ CODE_BATCHES : creates
    PRODUCTS ||--o{ CODE_BATCHES : "has batches"
    CODE_BATCHES ||--o{ CODES : contains
    CODES ||--o| POINTS_LEDGER : "earns points"
    REWARDS ||--o{ REWARD_CLAIMS : "claimed as"
    REWARD_CLAIMS ||--o| POINTS_LEDGER : "spends or refunds"
```

Other tables: `login_attempts` (created by `src/loginLimit.js`) and `audit_log` (admin actions).

Key points:

- **Points ledger.** Points are never edited. Every change is a new row (+ from a code, - for a claim, + for a refund). The balance is the sum. This gives a built-in history and cannot silently drift.
- **`codes.code_hash`** stores only the HMAC hash, and it is `UNIQUE`.
- **A unique index on `points_ledger(code_id)`** is a second safety net. Even with a bug in the application, the database refuses a second payout for one code.
- **`CHECK` rules** reject bad data in the database itself (negative points, a session owned by both a user and an admin).
- **`points_spent` is stored on each claim**, so later price changes do not affect old claims.

## How a customer proves purchase

The code is printed on a card inside the sealed box. Entering a valid, unused code means the person opened a real box. A QR on the card opens `/redeem#code=...`. The part after `#` never reaches the server, so codes stay out of server logs. `public/redeem.js` reads it, fills the form, and removes it from the address bar. If the customer must log in first, the code waits in `sessionStorage`.

## How fraud and reuse are prevented

| Threat | Defence |
|---|---|
| Guessing codes | 12 characters from 32 (about 1.15 x 10^18 combinations), CSPRNG, no sequence. |
| Database leak | Only HMAC-SHA256 hashes stored. Session tokens and passwords are hashed too. |
| Reusing a code | One atomic `UPDATE codes SET status='redeemed' WHERE code_hash=? AND status='unused'`. 0 rows changed means refuse. Points are written in the same transaction. |
| Brute force | Lockouts per account and per IP, for codes and for logins. Stored in the database, so they survive a restart. |
| Bulk abuse | 20 redemptions per account per day, plus the suspicious-activity page. |
| Lost or stolen batch | The admin can void a batch or one code. |
| Hiding tracks | Every attempt is logged. Admin actions go to the audit log, which stores a code's id and never the code. |
| Information leaks | One generic message for wrong, used and voided codes. A fake password check keeps unknown and wrong accounts at similar timing. |
| CSV abuse | Cells starting with `= + - @` are escaped (CSV injection). |

## Redemption flow

```mermaid
flowchart TD
    A[Logged-in customer enters a code] --> B{Locked out? 5 fails per account or 20 per IP in 15 min}
    B -- Yes --> X[Reject and log attempt]
    B -- No --> C{Daily cap of 20 reached?}
    C -- Yes --> X
    C -- No --> D[Clean input and check format]
    D -- Bad format --> X
    D -- OK --> E[Compute HMAC hash]
    E --> F[BEGIN IMMEDIATE: UPDATE unused to redeemed in an active batch]
    F --> G{1 row changed?}
    G -- No --> H[Log real reason, show generic message]
    G -- Yes --> I[Insert ledger row and log success, COMMIT]
    I --> J[Show new balance]
```

## Admin monitoring

The admin area offers: dashboard (codes generated, unused, redeemed and voided, points issued, spent, refunded and owed, per-product and per-day tables), batch generation with CSV export, voiding, products, rewards, a claims queue, a suspicious-activity page, and the audit log.

## Security measures

Security headers on every response (`nosniff`, `X-Frame-Options: DENY`, a restrictive Content-Security-Policy), input length limits, a 10 KB body limit, parameterised SQL everywhere, escaped output in EJS, HttpOnly and SameSite cookies, and a validated `next` redirect (open-redirect guard).

## Testing approach

Automated tests use an in-memory database, so real data is never touched. They cover code helpers, one-time redemption, lockouts, voiding, claims and refunds, and an end-to-end run through the real HTTP app. Browser behaviour (QR prefill) and the design were checked by hand.

## Future extensions

Tiers on top of points, email verification and password reset, 2FA and multiple admins, PostgreSQL, locking points into each batch, a banning tool, CSRF tokens, and a deployed link behind HTTPS with `trust proxy`.