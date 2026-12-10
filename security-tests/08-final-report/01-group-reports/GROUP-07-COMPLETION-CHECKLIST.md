# Group 07 completion checklist (final state, 2026-12-05 late)

Nothing deployed, nothing merged, no production request after the approved probes, no production Redis or Railway/Supabase setting touched. Application code changed **only on the branch `fix/client-ip-trusted-proxies`** (commit `959f573`, repository `D:\CoreCampus-Redis-Release`, worktree `D:\CoreCampus-g07-candidate`), which is **pushed to GitHub for review** (no PR, not merged, no service tracks it, nothing activated); the working copy and the diagnostic branch are untouched. The earlier trusted-CIDR design was withdrawn after the Railway ingress review. Group 08 not started. Evidence classes: PROD (production observation), TD (real backends + **Node Redis test double, not real Redis**), SIM (simulated headers), SRC (source), CONFIG (dashboard screenshots).

## Counts (latest result per scenario)
| | Scenarios | PASS | FAIL | BLOCKED | N/A |
|---|---|---|---|---|---|
| Group 07 | 129 | 120 | 0 | 8 | 1 |
| All groups, every latest record | 567 | 532 | 4 | 11 | 20 |
| All groups, registered only (`report.html`) | 560 | 526 | 3 | 11 | 20 |
4,080 records in `results.json` and `results.csv`. The 7 unregistered records (6 PASS setup/source, 1 FAIL historical Group 03 runner error) explain 567 vs 560. The two original Group 07 FAIL records (TC-53-PROD-ALL-02/-04) are preserved in their run files; the new retest records (RUN-20261205T210405Z-G07) set the latest status to BLOCKED, not PASS.

Per-portal production retests of F-G07-03 (new scenarios TC-53-PROD-{ADM,STU,LEC,LAB}-08): Admin PASS (RUN-20261205T211418Z-G07), Student PASS (RUN-20261205T211421Z-G07, deployment 821e7ace), Lecturer PASS (385474aa), Lab Teacher PASS (a341ea1b). TC-53-PROD-ALL-02/-04 are PASS (RUN-20261205T212413Z-G07); the original FAIL records stay in their run files. **Group 07 is complete.**

## Remaining FAIL and BLOCKED (8 scenarios, 0 FAIL)
| Test ID | Portal | Status | Who completes it | Required evidence |
|---|---|---|---|---|
| TC-53-PROD-ADM-02 | Admin | BLOCKED (partial evidence recorded) | Owner | full commit SHA of deployment `2c7feb12` (deployment menu / GitHub link). The healthcheck interval is no longer required: Railway healthchecks are deployment-time checks (one attempt) |
| TC-53-PROD-STU-02 | Student | BLOCKED (partial) | Owner | full commit SHA and branch of `b2622da0` |
| TC-53-PROD-LEC-02 | Lecturer | BLOCKED (partial) | Owner | full commit SHA and branch of `e93cde5d` |
| TC-53-PROD-LAB-02 | Lab Teacher | BLOCKED (partial) | Owner | full commit SHA and branch of `38dc74c9` (this value is a deployment ID, not a commit) |
| TC-53-PROD-ADM-07, -STU-07 | Admin, Student | BLOCKED | Owner (+ one health request by me if approved) | a Redis scan right after one request, to tell "different key" from "counter reset"; likely explained by F-G07-03 (key follows the edge address .81/.82), not proven |
| TC-53-PROD-ALL-03 | all | BLOCKED (accepted limitation; keys reconciled, partly explained) | none | see `GROUP-07-LIMITATIONS-REGISTER.md`: Lecturer and Lab Teacher keys match their healthcheck; Admin 3 and Student 2 exceed it and are unattributed |
| TC-54-ALL-SUP-02 | Supabase | BLOCKED | Owner (test project only) | a deliverable test mailbox for the recovery comparison; configuration evidence cannot answer enumeration |

## Closed since the previous checklist (with limits kept)
TC-53-PROD-DIAG-P2, -P3, -P4 PASS (Admin diagnostic, owner screenshots transcribed, originals to be saved by the owner); TC-54-ALL-SUP-03 PASS as **configuration evidence only** (rate limits, sign-up/providers, attack protection; production badge visible on one screenshot); Railway evidence recorded for all four services (partial, see above); TC-53-FIX-ALL-01 and TC-53-FIX-{ADM,STU,LEC,LAB}-01/-02 PASS (candidate fix, SIM + TD); regression of 24 existing scenarios on the candidate PASS (TD). Earlier this day: TC-53/54 -03, -04 and TC-53-ALL-08 PASS in isolation (TD).

## Not tested, by design or access
Real Redis behaviour in isolation (only the test double); production 429 enforcement and multi-replica sharing (all four services have 1 replica); Railway chain after the fix (needs deployment); a caller inside the private network; sign-up enumeration and the recovery endpoint behaviour; any Supabase control at runtime.

## Deliverables
`F-G07-03-REMEDIATION.md` (design, tests, deployment, rollback, production retest), `F-G07-03-DIAGNOSTIC-RESULTS.md` (sections 1-7), `SUPABASE-AUTH-CONFIGURATION-REVIEW.md`, `GROUP-07-REPORT.md` (8e-8g), `FINDINGS-AND-REMEDIATION.md`, `FINAL-SECURITY-ASSESSMENT.md`, `README.md`, `TEST-COVERAGE-SUMMARY.md`, `coverage-matrix.csv`, `results.json`, `results.csv`, `report.html`. Source comparison of the four backends: see the table below.

## Owner actions, consolidated
1. Review branch `fix/client-ip-trusted-proxies` on GitHub. Then, per portal and only with your approval: verify the trust boundary (no TCP proxy, no untrusted service in the Railway environment), deploy with `CLIENT_IP_SOURCE` unset, then set `CLIENT_IP_SOURCE=x-real-ip`, Admin first; run the three-minute check in `F-G07-03-REMEDIATION.md` section 6 (two requests, one Redis read).
2. Send the commit SHAs / branches of the four deployments (Admin `2c7feb12`, Student `b2622da0`, Lecturer `e93cde5d`, Lab Teacher `38dc74c9`).
3. Save the transcribed screenshots as files next to the `FG0703_*` evidence (P2, P3 Headers tab, P4, deployment pages, Supabase pages).
4. Optionally the Redis keys for ADM/STU-07 and ALL-03, and a test mailbox for SUP-02.
5. Supabase: decide on disabling open sign-up, leaked-password protection and CAPTCHA (CAPTCHA needs frontend work first); see `SUPABASE-AUTH-CONFIGURATION-REVIEW.md`.
6. Separate decisions still open: `pdfjs-dist` upgrade (F-G07-SCA-01), rollback of the Admin diagnostic, `main` consolidation.


## Source comparison (path relative to `<portal>-portal/backend/src/`)
| Item | Admin | Student / Lecturer / Lab Teacher |
|---|---|---|
| `trust proxy 1`, production only (before the branch; the branch makes it configurable) | `app.js:25` | `app.js:22` |
| `/api` limiter before routes | `app.js:33` | `app.js:30` |
| Limits API 600, upload 40, auth 10; window 15 min; auth and upload fail closed (503, Retry-After 30), API fails open | `config/security.js:6,37-40` | same lines |
| Key generator | default (`req.ip` via `ipKeyGenerator`) | default |
| Auth limiter routes | `modules/auth/auth.routes.js:8-9` | `auth.routes.js:9-10` |
| Upload limiter route | none | Student `modules/submissions/submissions.routes.js:11`; Lecturer, Lab Teacher `modules/materials/materials.routes.js:18` |
| OTP limiter 15/window, key = `req.auth.authUserId`, fail closed | `modules/auth/emailOtp.routes.js:13-18` | none |
| Redis prefix `cc:rl:<portal>:<limiter>:` | `config/redis.js:62` | same |
| Redis client (no offline queue, 1 retry, 2 s connect timeout, backoff); "not ready at start" warning; "connected" log | `config/redis.js:32-36,47,39` | same |
| `RATE_LIMIT_REQUIRE_REDIS` guard | `config/redis.js:57-59` | same |
| `req.ip` uses (audit rows) | `middleware/error.middleware.js:51`, `modules/auth/auth.controller.js:17` | same in each backend |

## Why the remaining BLOCKED scenarios stay BLOCKED (justified)
- **TC-53-PROD-{ADM,STU,LEC,LAB}-02:** the scenario names the deployed commit SHA; Railway's deployment panels show a deployment ID and, for Admin, a commit message matching `f3b9e4f`, never the SHA. Everything else (Redis log, replicas, healthcheck path, restart policy) is recorded. Marking PASS would assert a SHA nobody has seen.
- **TC-53-PROD-ADM-07, -STU-07:** the first request after the restart showed a counter that does not continue the previous one; the only explanation available is F-G07-03 (the key follows the edge address .81/.82), which is consistent with P1/P3 but was not shown for those requests. The Redis scan right after the request was never taken.
- **TC-53-PROD-ALL-03:** the three `100.64.0.1` keys. Explained as likely by the logs (one deployment-time healthcheck per portal, peer-keyed, no `X-Forwarded-For`; Admin's n=1 line) but their names and times were never captured, so the scenario ("explained and harmless") cannot be closed from existing evidence.
- **TC-54-ALL-SUP-02:** recovery-endpoint enumeration needs a deliverable test mailbox in the test project; the dashboard configuration cannot answer it.
- **TC-53-PROD-ALL-02, -04** are not BLOCKED but FAIL: they change only after production verification of the fix.


## Closure
Owner accepted the eight BLOCKED scenarios as documented limitations; reasons, security implications and future verification are in `GROUP-07-LIMITATIONS-REGISTER.md`. **Group 07 is closed.** Group 08 requires the owner's explicit authorization.
