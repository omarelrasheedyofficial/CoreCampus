# FIX-04 / FIX-06 / FIX-07 (approved) - implementation and verification

Test project only. Production Supabase untouched, nothing deployed. FIX-05 (accepted) and FIX-08 (deferred to Group 07) not implemented.
Originals: `08-final-report/archive/original-files-pre-fix04-06-07/` (7 app files with SHA-256 `MANIFEST.json`; the two OTP function definitions as they were in the test project = production snapshot, in `db/`). Previous evidence runs untouched.

| Fix | Change |
|---|---|
| FIX-04 | Migration `admin-portal/database/migrations/005_otp_total_failed_attempts.sql` (applied to the test project by `fixes/apply-fix04-db.mjs`; rollback `fixes/fix04-rollback.sql`). New table `login_email_otp_lockout` (per user, RLS on, service_role only). `verify_email_otp`: row-locks the user's counter (parallel calls serialise), counts only real mismatches, 5 incorrect codes per user per rolling 15 min across resends and sessions, then 15-minute cooldown, correct code clears it. `issue_email_otp` refuses while locked. New `email_otp_lock_seconds()`. Signatures/return types unchanged; limits kept (5 sends, 60 s gap, 5 min expiry). App: `emailOtp.service.js` answers 429 "Too many incorrect verification codes. Try again in about N minutes." (falls back to old messages if the function is missing) |
| FIX-06 | `error.middleware.js` in all four portals (the same defect existed in all): the 500 body is always `{success:false,message:"An unexpected error occurred."}`; the log gets method, path without query, name, code, status, a token/key/URL-credential-scrubbed message and 3 stack frames |
| FIX-07 | `identity.js` exposes `authCode` for the reset call; `users.service.js` `sendPasswordReset`: Auth 400/422 (e.g. `email_address_invalid`) -> HTTP 400 application message; 429, 5xx and the success/audit path unchanged |

## Results (vs baselines)
| Suite | Baseline | After | Change |
|---|---|---|---|
| Group 02 (`RUN-20261204T132950Z-G02`) | 32 PASS / 0 FAIL / 1 BLOCKED / 12 N/A | **38 PASS / 0 FAIL / 1 BLOCKED / 12 N/A** | +6 new PASS (TC-23-ADM-09..13, TC-23-ALL-01); every baseline scenario still PASS, none changed state |
| Group 01 (`RUN-20261204T133956Z-G01`) | 167 / 0 / 2 | **169 PASS / 0 FAIL / 2 BLOCKED** | +2 new PASS (TC-11-ADM-X3 live 400, X4 unit mapping); same 2 BLOCKED (TC-11-ADM-X2, TC-12-ALL-03) |
Updated tests (assertions changed because behaviour was intentionally changed, not weakened): TC-23-ADM-01 (5th wrong code -> 429 lock, correct code refused), TC-23-ADM-05 (now proves a resend does NOT reset the counter; was an observation of the old behaviour), TC-23-ADM-07 (no detail in either NODE_ENV). TC-11-ADM-X1's observation text updated.
Regression tests: FIX-04 TC-23-ADM-01/05/09/10/11/12/13; FIX-06 TC-23-ALL-01 (4 portals x 2 modes) and TC-23-ADM-07; FIX-07 TC-11-ADM-X3/X4. Repo's own admin backend tests: 8/8.
Redaction scan: 1,941 files, 0 findings. Cleanup removed this run's synthetic rows (incl. lockout row).

## Documented trade-offs and limits
- FIX-05 accepted: a failed e-mail send still counts as a send (abuse limit); cost: a mail outage uses one of 5 sends and 60 s.
- Lockout availability trade-off: someone who knows a user's password can lock that user out of the OTP step for 15 minutes (there is no self-service unlock; recovery = wait, then request a new code). Password login itself is not blocked.
- The cooldown/window were verified with controlled time (moved timestamps), not a real 15-minute wait. Concurrency was verified at database-function level (8 and 6 parallel calls on the isolated test DB), not as HTTP load.
- The route limiter is still per instance and in memory (FIX-08, Group 07).
- Mock mail delivery only; real delivery unverified (PF-07). Rollback script not executed.
- Not done: production migration/deploy; `env-parity/verify-parity.mjs` will now report the two OTP functions and a new table as differing from production on purpose; `dist/` not rebuilt.
