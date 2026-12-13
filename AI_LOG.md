# AI Log

I used Claude as the AI assistant, in a conversation where I asked it to discuss the design first, then build in small stages with a Git commit each. I ran every command and tested every stage myself. The entries below are real, in the order they happened.

### 1. Design discussion before any code
**Prompt:** Confirm the assignment, list the decisions we must make, and propose 2 or 3 design options with a recommendation. No code yet.
**Result:** Three options (points with accounts, instant-win, tiers). I picked **points with accounts**, with tiers as a future extension. The AI also listed fraud risks (code theft, shared codes, fake accounts, admin compromise).
**My decision:** I approved scope and agreed the limits would be written into the docs.

### 2. Choosing how codes are stored and checked
**Prompt:** How should codes be generated and stored, and how do we stop reuse?
**Result:** Random 12-character codes, stored only as HMAC hashes, with one atomic `UPDATE ... WHERE status='unused'`. I accepted this and later confirmed in the database that only 64-character hashes are stored.

### 3. AI WRONG: guessed the wrong cause of a startup error
**What happened:** `npm start` failed with `MODULE_NOT_FOUND`. From a partly pasted folder listing, the AI guessed that a *folder* was named `db.js`.
**How I noticed:** I ran the command it gave and pasted the full output. It showed the folder was named `src`, a stray `src\src` folder, and `db.js` had never been created.
**Fix:** Created `src/db.js` properly and removed the stray folder.

### 4. AI WRONG: instructions caused a bad commit
**What happened:** The AI told me to run `git add .` without checking the folders first, so the misplaced `db.js` was committed as `src/src/db.js`.
**How I noticed:** `git status` showed `deleted: src/src/db.js` and an untracked `src/db.js`.
**Fix:** A corrective commit ("fix: move db.js from src/src to src"). From then on the AI asked for a `Get-ChildItem` check before every commit.

### 5. AI WRONG (probable): an instruction produced an empty CSV
**What happened:** The AI told me to open the CSV with `code $env:USERPROFILE\Downloads\batch-1.csv`. The file I saw was empty. Most likely that command created a blank file because Chrome had saved the real one elsewhere. This is the likely cause, not a proven one.
**How I noticed:** The file was 0 bytes, but the database showed the batch had codes.
**Fix:** I generated a new batch, opened it through Chrome's "Show in folder", and confirmed one code was `unused` in the database.

### 6. Fraud protection stage
**Prompt:** Build redemption with lockouts, a daily cap and a points ledger.
**Result:** One transaction (check, `UPDATE`, ledger row, log). The AI also added a unique ledger index as a second safety net. I tested reuse, messy input, lockout and the QR flow by hand.
**Limit noted:** locally, every request shares one IP address, and true concurrent requests were not tested.

### 7. AI WRONG: pasted files ended up empty or in the wrong place
**What happened:** The admin page showed "Something went wrong". The AI could not tell why until I pasted the terminal error. The cause was that `views/admin/login.ejs` held the customer template (it could not find `partials/header`), and `views/rewards.ejs` had stayed at 0 bytes.
**How I noticed:** The browser message was useless, so I read the red error in the `npm start` terminal and ran a file-size check.
**Fix:** Replaced both files. Later, the new `style.css` also failed to replace the old one, which I found by reading its first line, so I wrote it from the terminal. After this, every file was given with a verification command.

### 8. Security review of my own system
**Prompt:** Point out risks and weaknesses.
**Result:** Documented in ASSUMPTIONS.md: stolen CSVs, shared codes, fake accounts, per-account lockout abuse, no 2FA, no CSRF tokens. I decided to document these honestly and not hide them.

### 9. Automated tests
**Prompt:** Write tests for the important rules.
**Result:** Four test files with an in-memory database. I ran `npm test` myself: 77 tests, 77 passed, 0 failed, on the first run. The tests found no bugs in the application code.

### Honest summary
No bug in the application logic was found by testing or by hand. The mistakes the AI made were in its **instructions and guesses** (entries 3, 4, 5 and 7), and I caught each by checking real output, not by trusting the AI. Entry 5 remains a probable cause rather than a proven one.