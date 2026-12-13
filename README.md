# Loyalty Rewards System

A reward system for a factory that sells products in boxes. Each box contains a card with a unique secret code. Customers enter the code on the website to earn points, then exchange points for rewards. The factory owner uses an admin area to create codes, manage rewards, void batches and watch for fraud.

Assignment 2 submission. Deployed link: none.

## Features

- **Customers:** register, log in, redeem a code (typed or via a QR link), see points and history, claim rewards.
- **Admin:** products, code batches with CSV export for the printer, void a batch or one code, rewards catalog, claims queue, dashboard statistics, suspicious-activity page, audit log.
- **Fraud protection:** random hashed codes, one-time atomic redemption, lockouts, daily cap, voiding, full attempt log.

## Tech stack

Node.js, Express, SQLite (`node:sqlite`), EJS, Node's built-in `crypto` and test runner. Only two npm packages: `express` and `ejs`.

## Setup (Windows, PowerShell)

Requires Node.js 22.13 or newer (tested on v26).

```powershell
git clone https://github.com/reet-30/loyalty-rewards-system.git
cd loyalty-rewards-system
npm install
Copy-Item .env.example .env
```

Open `.env` and set:

- `CODE_HMAC_SECRET`: generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
- `ADMIN_USERNAME` and `ADMIN_PASSWORD`: your own admin login (at least 8 characters, no `#`)

Then:

```powershell
npm start
```

Open http://localhost:3000. The admin login is http://localhost:3000/admin/login. The admin account is created automatically on first start from `.env`.

## How to try it

1. Log in as admin, add a product (for example 100 points), then open **Batches** and generate a batch. A CSV downloads. This is the only place the plain codes appear.
2. Register as a customer in a normal window, open **Redeem**, and enter a code from the CSV.
3. As admin, add a reward, then claim it as the customer and manage the claim under **Claims**.
4. Try reusing a code, entering wrong codes five times, and voiding a batch, then look at **Suspicious** and **Audit log**.

Use a private window for one of the two roles, because they share one session cookie.

## Tests

```powershell
npm test
```

Automated tests use an in-memory database, so your data is not touched. **Last result on my machine:** 77 tests passed, 0 failed.

Checked by hand: registration and login, the QR link flow (`/redeem#code=...` through login to a pre-filled box), reuse blocking, lockouts, voiding, rewards claim, cancel and fulfil, admin protection, and the visual design.
Not tested: true concurrent requests, and phone access over Wi-Fi.

## Documentation

- [ASSUMPTIONS.md](ASSUMPTIONS.md): every gap I filled and why, plus known limits
- [ARCHITECTURE.md](ARCHITECTURE.md): stack reasons, data model, diagrams, security design
- [AI_LOG.md](AI_LOG.md): how I used AI, including where it was wrong

## Security notes

Never commit `.env`. The CSV export contains plain codes, so send it only to the printer. Known limits (shared codes, fake accounts, no 2FA, no CSRF tokens) are listed in ASSUMPTIONS.md.