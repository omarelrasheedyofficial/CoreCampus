# Group 02 report: Email OTP security (Admin portal)

Latest run: `RUN-20261204T123953Z-G02` (an earlier identical-result run `RUN-20261204T123129Z-G02` is kept; the rerun only fixed a test-side screenshot helper).
Group 01 regression: `RUN-20261204T124742Z-G01`. Previous Group 01 runs and archives are untouched.
Nothing in production was contacted, nothing deployed, **no application source changed** in Group 02 (the FIX-01/02/03 files remain as approved earlier).

## 1. Preflight and mail-capture readiness
| ID | Result | Detail |
|---|---|---|
| PF-01 | PASS | Allowlisted test project (DB, Auth, API same ID); portal `.env` files all resolve to production and are never loaded; synthetic Admin signs in |
| PF-02 | PASS | `login_email_otp` columns complete, RLS on, `issue_email_otp`/`verify_email_otp` executable by `service_role` only; table not readable by anon/authenticated |
| PF-03 | PASS | Both functions equal the production snapshot definitions (whitespace-normalised). Constants found in them: expiry 5 min, 5 sends, 60 s gap, 5 attempts |
| PF-04 | PASS | Guard refuses Mailjet/Brevo/other hosts; only `api.resend.com/emails` is answered, by the loopback sink |
| PF-05 | PASS | Round trip backend -> sink: one message, correct subject/template, synthetic recipient |
| PF-06 | PASS | Config under test recorded: `02-otp-security/evidence/config-under-test.json` (file hashes, FIX-01/02/03 present, versions) |
| PF-07 | BLOCKED | Real end-to-end delivery is **not verified** (mock only). Next action: approve a dedicated test mailbox/provider account, or a small change making the provider endpoint configurable |
| PF-08 | PASS | Source inspection: Student/Lecturer/Lab Teacher have no OTP code; Admin does |

Mail capture design: the application's provider hosts are hardcoded (Resend, else Mailjet, Brevo, Gmail SMTP), so a local SMTP sink was impossible without changing the app. The harness (`egress-guard.mjs`) answers exactly `https://api.resend.com/emails` with a loopback sink in the test process (same technique as the synthetic JWKS). Codes are held in memory only and registered with the redactor. No installation was needed.
Differences found between the brief and the code: none in the constants. Notes: attempts are counted per OTP row and reset on resend; the route limiter (15 requests / 15 min / user, shared by send and verify) is in-memory per backend instance.

## 2. Category outcomes (Admin only)
Run total: 32 PASS, 0 FAIL, 1 BLOCKED (PF-07), 12 NOT APPLICABLE, 0 SKIPPED.
| Category | Subtests | Result | Scenarios |
|---|---|---|---|
| TC-19 | 7 PASS | PASS | correct OTP (control); wrong OTP; malformed input (no attempt consumed); no code issued / unauthenticated 401; session-bound code; hash-only storage + no client DB access; browser flow |
| TC-20 | 5 PASS | PASS | unexpired accepted (controlled-time); expired correct code rejected (controlled-time); configured lifetime 300 s (runtime); resend after expiry (controlled-time); **real 5-minute expiry (real-time, 300+ s waited)** |
| TC-21 | 4 PASS | PASS | replay rejected; replay/resend after success change nothing; superseded code rejected; used code does not carry to a new session |
| TC-23 | 9 PASS | PASS | 5 attempts then 6th refused even with the correct code; 5th attempt still evaluated; resend gap (59 s/61 s, controlled-time); **real 61 s resend**; 5 sends then 6th refused; attempts reset on resend (observation); route limiter distinct from OTP limits; failed mail (observation); browser resend refusal |
| NOT APPLICABLE | 12 | NOT APPLICABLE | each of TC-19/20/21/23 for Student, Lecturer, Lab Teacher: no OTP step in those portals (`*-NA` records) |

Evidence class is stored in each scenario record (`runtime`, `controlled-time`, `real-time`, `source-inspection`); delivery is always mock.
Evidence: `02-otp-security/evidence/execution-logs/RUN-20261204T123953Z-G02/` (scenarios/*.json, vitest.json, playwright.json, cleanup.json, egress log), normalized: `02-otp-security/evidence/normalized/`, screenshots: `02-otp-security/evidence/screenshots/` (taken only before typing a code or after the screen is gone; checked visually), consolidated `08-final-report/results.{json,csv}, report.html`.

## 3. Group 01 outstanding results (recorded against Group 01)
Group 01 is now **167 PASS / 0 FAIL / 2 BLOCKED** (was 162/0/4). Per-category counts are unchanged except as listed.
| Scenario | Result |
|---|---|
| TC-09-ADM-04 (change-password form, weak passwords, browser) | PASS (OTP gate completed through the normal flow) |
| TC-11-ADM-UI-02 (first-login change, then OTP gate, portal opens) | PASS |
| TC-09-ADM-10 (New user form: symbol hint, no-symbol refused client side, duplicate email, Auth-only email -> "already exists in the authentication service") | PASS |
| TC-09-ADM-11 (regression extra, API: same cases through POST /api/users, no row created) | PASS |
| TC-11-ADM-X1 (regression extra: admin reset endpoint 401 / OTP-unverified 403 / bad id, unknown user, bad redirect refused before any e-mail) | PASS |
| TC-11-ADM-X2 (regression extra: reset e-mail accepted for a synthetic recipient) | **BLOCKED**: test-project Auth rejects the reserved `.test` domain ("Email address ... is invalid", 400), so no valid reset can be requested with a safe fixture |
| TC-12-ALL-03 (genuinely expired Supabase token) | BLOCKED, unchanged; not claimed from synthetic-issuer tests |
The two regression extras are new IDs inside existing categories; the coverage matrix stays at 35 planned categories, no double counting.

## 4. Findings and proposed fixes (none applied; need your approval)
No access-control failure was found: every wrong, expired, used, replayed, superseded, exhausted, cross-session and unauthenticated case was refused and never granted verification. Design observations:
1. **Attempt counter resets on resend** (`issue_email_otp`: `attempts = 0`). A session can make 5 sends x 5 attempts = 25 guesses (about 25 in 1,000,000 chance). Proposal: keep a cumulative attempt counter per session (or lock the session after N total failures).
2. **A failed mail delivery still consumes a send and starts the 60 s gap** (500, then 429 on immediate retry). Proposal: roll the issue back or refund the send when `sendOTPEmail` fails.
3. **`error.middleware.js` returns `err.message` as `detail` whenever `NODE_ENV` is not exactly `production`.** Verified: production mode hides it; development mode exposes provider error text. Proposal: never return `err.message`; log it server-side. Confirm Railway sets `NODE_ENV=production`.
4. **Route limiter is in-memory per instance** (resets on restart, not shared across instances); the database limits are the durable controls. Proposal: shared store if the app scales out.
5. **Admin password reset maps an Auth 400 (invalid e-mail) to a generic 500.** Proposal: map to a 400/422 message.
6. Expired and wrong codes give the same message (good: no oracle). Verification state is bound to the session, so a new sign-in requires a new code (good).
Test bugs found and fixed during the work (not application problems): wrong-code message check used a non-waiting `isVisible`; a source-scan regex matched Supabase's own recovery `verifyOtp`; the digit clearing helper did not clear the form (found by viewing a screenshot, rerun).

## 5. Files
Created: `shared/helpers/{mail-sink,admin-otp,otp-fixture,otp-ui}.mjs`, `shared/config/{group02-scenarios,gen-scenarios-02}.mjs` + `scenarios-02.json`, `02-otp-security/{preflight,cleanup,scan-evidence}.mjs`, `02-otp-security/tests/{otp-core,otp-expiry,otp-realtime,otp-limits,not-applicable}.test.mjs`, `otp-ui.pw.spec.mjs`, `01-authentication/tests/admin-otp-outstanding.pw.spec.mjs`, this report.
Changed (test infrastructure only): `shared/launch/egress-guard.mjs` (sink intercept), `shared/launch/servers.mjs` (`mailSinkUrl`, `nodeEnv`), `shared/helpers/redact.mjs` (runtime OTP secrets, code patterns), `shared/reporting/normalize.mjs` (NOT APPLICABLE mapping), `shared/config/group01-scenarios.mjs` (three scenarios unblocked, three added), `approved-groups.json` (+"02", after preflight conditions were met), `coverage-matrix.csv`, `02-otp-security/README.md`.

## 6. Cleanup and safety
Cleanup deleted this run's audit rows and all OTP rows of the synthetic Admin (0 remain); the Admin password was verified valid afterwards; Auth-only users created for duplicate checks were deleted; no other data touched. Egress log: only the test project hosts; no blocked unexpected attempt. Redaction scan (`node 02-otp-security/scan-evidence.mjs 02-otp-security/evidence 01-authentication/evidence`): 1,645 files, 0 findings (no code-in-context, JWT, bearer, shared password, service key or OTP secret). The scan is pattern-based; codes were never written by design.

## 7. Limitations
Mock delivery only (PF-07); real-time checks cover the 5-minute expiry and 61 s resend, the rest use controlled time (labelled); route limiter and counters were tested on a single instance; Supabase sign-in rate limits forced pacing; TC-12-ALL-03 and TC-11-ADM-X2 remain BLOCKED.

## 8. Reproduce
```
node shared/config/gen-scenarios-02.mjs
node shared/reporting/run.mjs --group 02      # about 7 minutes (real-time waits)
node shared/reporting/run.mjs --group 01      # regression incl. the outstanding Admin OTP scenarios
node 02-otp-security/scan-evidence.mjs 02-otp-security/evidence 01-authentication/evidence
```
## 9. Ready for review
Yes. Stopped before Group 03.
