# Assumptions

The brief left many gaps. Each gap, the choice made and the reason are listed here.

| # | Gap | What I assumed | Why |
|---|-----|----------------|-----|
| A1 | Where is the code placed? | On a card **inside the sealed box**, readable only after opening. | A code on the outside could be photographed in a shop without buying. |
| A2 | Code format | 12 random characters from a 32-character alphabet (no I, L, O, U), printed as `XXXX-XXXX-XXXX`. A QR with the redeem link is optional and made by the printer from the CSV. | About 1.15 x 10^18 combinations, hard to misread when typed. The app does not draw QR images, which keeps the codes out of any admin screen. |
| A3 | Do customers need accounts? | Yes, with email and password. | Points must accumulate for one person. Accounts are what make it loyalty rather than a lottery. |
| A4 | Reward model | Points per box, plus a reward catalog. No tiers. | Fits "increase loyalty" with the least scope. Tiers are listed as a future extension. |
| A5 | Points per product | The owner sets points per product. Points are read from the product **at redemption time**, so changing a product's points changes the value of boxes already printed. | Simple. Locking points into each batch is an easy future change. |
| A6 | Rewards and fulfilment | The app only **records** claims. The owner sends the item in real life and marks it Fulfilled. No payments, shipping or addresses. | Keeps scope small. The owner contacts the customer by account email. |
| A7 | Cancelling a claim | Admin only. A cancel refunds the points and restores the stock. Customers cannot cancel. | Prevents customers from churning claims. A refund can happen once only. |
| A8 | Who are the admins? | One admin, created from `.env` on first start. No admin signup page. | A public admin signup would let anyone become admin. Multi-admin and 2FA are out of scope. |
| A9 | Codes: storage | Only an HMAC-SHA256 hash (with a secret from `.env`) is stored. The plain codes exist only in the CSV downloaded when a batch is generated. | A leaked database gives an attacker no usable codes. |
| A10 | Lost CSV | A lost CSV cannot be recovered. The owner can void the whole batch and generate a new one. | A direct consequence of A9. |
| A11 | Void rules | Voiding a batch voids its **unused** codes. Redeemed codes stay redeemed and customers keep their points. A single code can be voided by typing it. Voiding is permanent. | The customer already earned those points honestly. |
| A12 | Lockouts and limits | 5 failed code tries per account or 20 per IP in 15 minutes. 20 redemptions per account per 24 hours. 5 failed logins per email or username or 20 per IP in 15 minutes. | Stops guessing and bulk abuse. Values are constants in `src/redeem.js` and `src/loginLimit.js`. |
| A13 | Same error message | A wrong, used and voided code all show "not valid or already used". The real reason goes only in the attempts log. | Gives an attacker no information. |
| A14 | Sessions | Random token in an HttpOnly, SameSite=Lax cookie, valid 24 hours. Only the SHA-256 of the token is stored. `Secure` is added when `NODE_ENV=production`. | A leaked database cannot be used to hijack logins. |
| A15 | One cookie for both roles | Admin and customer share one session cookie. Logging in as one replaces the other in that browser. | Simple. Use a private window to test both. |
| A16 | Verification and recovery | No email or phone verification and no password reset. | Out of scope. Documented as a known limit. |
| A17 | Scale | One factory, thousands to a few hundred thousand codes, one server process. SQLite via Node's built-in `node:sqlite`. | No install needed, easy to explain. The upgrade path is PostgreSQL. |
| A18 | Platform | A responsive web app, not a native app. | Works on any phone, no app store. |
| A19 | Privacy | Only name, email and a password hash are stored. No data-retention or deletion policy is implemented. | Minimum data. A real launch would need a privacy policy and a deletion process. |
| A20 | Proxies and IPs | `req.ip` is used as is. Behind a hosting proxy, `trust proxy` would need configuring. | Not needed locally. Noted for deployment. |
| A21 | Styling | One stylesheet using system fonts and CSS variables. No external fonts or scripts. | The security headers (`default-src 'self'`) block external resources. |

## Known limits (honest)

- **A stolen or leaked code is a valid code.** If the CSV or the printed cards leak before sale, those codes work until voided. This is a process problem as well as a software one.
- **A shared code is a shared code.** A buyer can post an unused code online. First come, first served. The suspicious-activity page may show patterns, but the system cannot prove who owns a box.
- **Fake accounts.** With no email verification, one person can make many accounts. The per-IP limits are the only defence.
- **Per-account lockout can be abused.** Someone who knows an email can lock that account for 15 minutes with wrong passwords.
- **Shared IPs.** Many people on one Wi-Fi share the per-IP limits and can trigger false alarms.
- **No CSRF tokens.** Only `SameSite=Lax` cookies. This is basic protection.
- **Admin has no 2FA** and there is one shared login.
- **Suspicious-activity rules are simple counters.** They warn, they do not block, and a patient attacker can stay under the thresholds.
- **Concurrency.** `node:sqlite` is synchronous, so two requests cannot interleave inside one process. The atomic `UPDATE ... WHERE status = 'unused'` is designed to protect two processes on one database, but I did **not** test that case.