# Loyalty Rewards System

A reward system for a factory that sells products in boxes. Each box contains a
unique secret code. Customers enter the code to earn points and exchange points
for rewards. The factory owner manages products, codes, rewards and monitors
fraud from an admin area.

> Status: work in progress (Assignment 2).

## Tech stack

- Node.js + Express
- SQLite (Node's built-in `node:sqlite`)
- EJS server-rendered pages
- Node built-in `crypto` (scrypt for passwords, HMAC-SHA256 for codes)
- Node built-in test runner

## Setup (Windows / PowerShell)

```powershell
git clone https://github.com/YOURNAME/loyalty-rewards-system.git
cd loyalty-rewards-system
npm install
Copy-Item .env.example .env
# edit .env and set your own secrets
npm start
```

Then open http://localhost:3000

## Documentation

- ASSUMPTIONS.md (coming)
- ARCHITECTURE.md (coming)
- AI_LOG.md (coming)

## Deployed link

None yet.