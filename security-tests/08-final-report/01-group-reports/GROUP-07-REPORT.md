# Group 07 report: Monitoring and abuse prevention (TC-52 audit log access, TC-53 API rate limiting, TC-54 authentication rate limiting)

The assessment ran in two environments, reported separately. **Isolated environment** (real backends of the four portals in `NODE_ENV=production` against the `campuscore-test` project, a loopback edge emulator, loopback mail sink, direct HTTP to the test project's Supabase endpoints; **no real Redis server exists in this environment, by the owner's decision**). **Production** (Admin only, after the owner deployed the Admin Redis branch): three read-only `GET /api/health` requests, plus the owner's own read-only Redis and log observations, reported in section 8. No threshold, lockout, brute-force or outage probing was done against production, and nothing in Railway or production was changed by me.

Final state per scenario (latest record wins; failed attempts stay in their run files): **120 PASS, 0 FAIL, 8 BLOCKED, 1 N/A** (129 scenarios including preflights PF-01..05 and the 23 production-Redis scenarios added on 2026-12-05). The 2 remaining FAILs are TC-53-PROD-ALL-02 and TC-53-PROD-ALL-04 (F-G07-03). The 12 F-G07-01 persistence, shared-counter and enforcement scenarios (TC-53-{c}-03, -04, TC-54-{c}-03; original in-memory FAIL kept in `RUN-20261204T211301Z-G07`) are now latest-PASS from the isolated run against a **Redis test double, not real Redis** (section 8e); their production counterparts are not all verified (see 8d). The 8 BLOCKED are TC-54-ALL-SUP-02 (enumeration; no deliverable test mailbox), TC-53-PROD-{ADM,STU,LEC,LAB}-02 (Railway evidence supplied, only the Git commit SHA is not visible), TC-53-PROD-{ADM,STU}-07 (post-restart fresh counter) and TC-53-PROD-ALL-03 (the three 100.64.0.1 keys themselves). Closed since: TC-53-PROD-DIAG-P3 (P3 PASS), TC-53-PROD-DIAG-P2 and -P4 (new, PASS), TC-54-ALL-SUP-03 (configuration evidence, PASS), the TC-53-FIX-* candidate-fix tests (9, PASS) and TC-53-ALL-08 (isolated PASS). The two FAILs are unchanged until the fix is verified in production (`F-G07-03-REMEDIATION.md`).

## 1. Runs (IDs preserved)
| Run ID | UTC | Scope | Result |
|---|---|---|---|
| `RUN-20261204T211301Z-G07` | 21:13 | first full run (15-min recovery scenarios excluded) | 17 PASS, 29 FAIL, 1 BLOCKED, 1 N/A. 12 failures were **test-side** (edge-emulator harness bug), the rest are genuine findings. Kept as history. |
| `RUN-20261204T211722Z-G07` | 21:17 | targeted retest of the harness-affected scenarios | 13 PASS, 4 FAIL (test expectation, below), 1 BLOCKED |
| `RUN-20261204T211940Z-G07` | 21:19 | TC-54-{ADM,STU,LEC,LAB}-01 retest after correcting the expectation | 9 PASS, 0 FAIL |
| `RUN-20261204T212022Z-G07` | 21:20 | real-time window recovery (TC-53-*-05, TC-54-*-02, about 15 min wait) | 13 PASS, 0 FAIL |
| `RUN-20261204T215832Z-G07` | 2026-12-04 21:58 | TC-52-{ADM,STU,LEC,LAB}-02 retest after the F-G07-02 fix (source change in the four `auth.service.js`) | 9 PASS (4 scenarios + preflights), 0 FAIL |
| `RUN-20261205T122907Z-G07` | 2026-12-05 12:29 | first attempt of the Redis-less scenarios | 7 BLOCKED: preflight PF-02 failed because my source-map check still expected the first policy (`passOnStoreError: true`). **Test-side**; kept as history. |
| `RUN-20261205T180249Z-G07` | 2026-12-05 18:02 | F-G07-03 production diagnostic, Admin only (log-only build f3b9e4f), probes P1 and P3: `F-G07-03-DIAGNOSTIC-RESULTS.md` | TC-53-PROD-DIAG-P1 PASS, P3 BLOCKED (forged header not shown as sent); P2 and P4 not yet run |
| `RUN-20261205T170843Z-G07`, `...T171615Z`, `...T172002Z`, `...T172219Z` | 2026-12-05 17:06 to 17:22 | production authentication limiter Redis storage, Admin, Student, Lecturer, Lab Teacher (TC-54-PROD-*-01; the first run also holds three not-yet-executed placeholders, later superseded) | 4 PASS |
| `RUN-20261205T163608Z-G07` | 2026-12-05 16:36 | production restart persistence, Admin/Student/Lecturer/Lab Teacher (TC-53-PROD-*-06) and the two unexplained post-restart requests (TC-53-PROD-ADM/STU-07) | 4 PASS (counter persistence), 2 BLOCKED |
| `RUN-20261205T140651Z-G07` | 2026-12-05 14:06 | targeted Redis retest of the 12 pre-Redis FAIL scenarios (TC-53-*-03/-04, TC-54-*-03): repository pre-checks done, scenarios not executed | 12 BLOCKED (not run: need exhausted production limits, a restart and a second instance, none approved); original FAIL records of `RUN-20261204T211301Z-G07` preserved |
| `RUN-20261205T134930Z-G07` | 2026-12-05 13:49 | TC-53-PROD-ALL-04 re-recorded from the owner's network-change sequence (mobile data to Wi-Fi, same Redis key, 4 to 6) | 1 FAIL (observation; cause not established); supersedes the BLOCKED record |
| `RUN-20261205T134842Z-G07` | 2026-12-05 13:48 | automated SIMULATED tests of the log-only client-address diagnostic (branch `diagnostic-client-ip-logging`), TC-53-DIAG-01..13 | 13 PASS |
| `RUN-20261205T134834Z-G07`, `...T134706Z-G07`, `...T134351Z-G07` | 2026-12-05 13:43 to 13:48 | earlier runs of the same diagnostic tests | `...134834Z`: 12 PASS, 1 FAIL (DIAG-08, my wrong expectation of the number of IPv6 keys); `...134706Z` and `...134351Z`: 1 PASS, 12 FAIL each (my request helper sent no `Host` header, HTTP 400, no log line). All three are **test-side defects**, corrected, kept as history. |
| `RUN-20261205T131555Z-G07` | 2026-12-05 13:15 | F-G07-03 investigation: source inspection of the four backends (TC-53-SRC-ALL-01 PASS), local spoofing model (TC-53-ALL-11 PASS), shared-bucket status (TC-53-PROD-ALL-04 BLOCKED); no production traffic | 2 PASS, 1 BLOCKED |
| `RUN-20261205T130343Z-G07` | 2026-12-05 13:03 | re-record of TC-53-PROD-*-01 (PASS) and -02 (BLOCKED) from the 12:52 requests, after my recorder wrongly emitted BLOCKED placeholders for -01 in the previous run | 4 PASS, 4 BLOCKED |
| `RUN-20261205T130321Z-G07` | 2026-12-05 13:03 | owner-supplied production Redis console evidence: TC-53-PROD-{ADM,STU,LEC,LAB}-03/-04/-05, TC-53-PROD-ALL-01/02/03, TC-53-ALL-08 | 13 PASS, 1 FAIL (ALL-02), 10 BLOCKED (includes 4 bogus `-01` placeholders, superseded by `RUN-20261205T130343Z-G07`; recorder bug, test-side) |
| `RUN-20261205T125350Z-G07` | 2026-12-05 12:53 | PRODUCTION, read-only: 3 sequential `GET /api/health` on each of the four portals (12 requests); records TC-53-PROD-*-01 and -02 | 4 PASS (-01), 4 BLOCKED (-02, Redis evidence not yet supplied), 0 FAIL |
| `RUN-20261205T123004Z-G07` | 2026-12-05 12:30 | TC-53-{ADM,STU,LEC,LAB}-07, TC-53-ALL-08/09/10 after updating PF-02 to the final policy | 11 PASS, 1 BLOCKED (TC-53-ALL-08), 0 FAIL |

**Test-side errors (no product defect):**
1. `startEdge(p.port)` passed an undefined port, so the edge emulator answered 502 in TC-53-*-02/06, TC-54-*-01 and TC-54-ADM-OTP-01. Fixed in `lib/g07.mjs` and the test; those scenarios were rerun.
2. TC-54-*-01 expected the `//api/auth/...` variant to return 429. It returns 404 because the path is not routed and never reaches a handler, so it is not a bypass. The expectation now requires 429 for trailing slash and upper case and 429-or-404 for the unrouted double slash (a 2xx would still fail). This changes what is asserted for an unrouted path only; the security property (no variant is accepted) is unchanged and is stated here openly.
3. TC-54-ALL-SUP-02 first FAILED (see 4.3) and was re-recorded as BLOCKED, not PASS.

## 2. Architecture (from source: `evidence/source-map.json`, PF-02)
- `express-rate-limit` 8.7.4, default **MemoryStore** in all four portals, no external store. Window 15 min. `apiLimiter` 600 per window on `/api`, `uploadLimiter` 40 (not in Admin), `authLimiter` 10 on `/api/auth/login-failed` and `/api/auth/password`. Admin also has a 15-per-window OTP route limiter keyed by authenticated user (plain-text 429, no standard headers).
- The key is the **client IP only**. `trust proxy 1` in production, so behind an edge that appends the client address a forged `X-Forwarded-For` does not change the key.
- Audit: `audit_logs` is written only by the backend (service role); RLS enabled, 0 policies, no privileges for `authenticated`/`anon`. No audit-review route or page exists for any role.

## 3. Results
### TC-52 Unauthorized audit log access
| Scenario | ADM | STU | LEC | LAB |
|---|---|---|---|---|
| -01 audit access paths (unauthenticated, other roles, own role positive control) | PASS | PASS | PASS | PASS |
| -02 audit trail integrity (unauthenticated writes) | **FAIL** | **FAIL** | **FAIL** | **FAIL** |

TC-52-ALL-01 (source review, scanner positive control) PASS. TC-52-DB-01 (Data API: anon and every application role denied SELECT/INSERT/UPDATE/DELETE, error 42501, state unchanged, service-role positive control 200) PASS. TC-52-DB-02 (role-scoped SQL and catalog) PASS. All matrix probes returned 401/403/404 with no audit data exposed; the own-role endpoint returned 200 as positive control.

### TC-53 API rate limiting (per portal)
- -01 contract: exactly 600 accepted then 429 JSON, `RateLimit`/`RateLimit-Policy`/`Retry-After` (900 s), not bypassed by method, case, trailing slash, double slash, real routes. **PASS x4**
- -02 key and forwarded headers: attacker exhausts only its own bucket; spoofed `X-Forwarded-For` through the edge is still 429; other client unaffected. **PASS x4**. Observation: with a process reached directly (no edge) a spoofed header obtains a fresh bucket, so safety depends on the platform edge (Railway behaviour not probed).
- -03 restart persistence: **FAIL x4** (counter resets, see F-G07-01). -04 two instances share state: **FAIL x4**.
- -05 real-time recovery after the announced window: **PASS x4** (916 s wait, counter fresh).
- -06 upload limiter 40: PASS (STU, LEC, LAB); **N/A** for Admin (no upload limiter).

### TC-54 Authentication rate limiting
- -01 (10 accepted, 11th 429 JSON; identical answers for existing and unknown e-mail (204); sibling route shares the bucket; variants and forged header do not bypass; other client unaffected): **PASS x4**.
- -02 recovery after the window, no permanent lockout: **PASS x4**.
- -03 persistence/shared state: **FAIL x4** (F-G07-01).
- TC-54-ADM-OTP-01 (Admin OTP route limiter: 16th request refused, still refused from another address because it is keyed by user, distinguishable from the database rules): PASS. Existing Group 02 OTP evidence was reused; OTP tests were not repeated.
- TC-54-ALL-SUP-01 (Supabase Auth, test project): wrong password and unknown e-mail give identical answers (400 `invalid_credentials`), three wrong attempts do not lock the account, a per-client provider throttle returns 429 `over_request_rate_limit` (first at attempt 27 of the burst, cleared after about 21 s). PASS.
- TC-54-ALL-SUP-02 recovery enumeration: **BLOCKED** (4.3). TC-54-ALL-SUP-03 configured provider limits: **BLOCKED** (not readable with project keys).

## 4. Findings
### F-G07-01 (FIX-08): rate limiting is local, in-memory and per instance
**Current status: OPEN. Remediation (Redis store) is implemented in all four portals and Admin is deployed, but persistence, shared counters and TTL are not verified with evidence. See sections 7 and 8 and FINDINGS-AND-REMEDIATION.md.** The text below is the original finding.

Evidence: TC-53-*-03/04, TC-54-*-03. After a restart the first request is accepted with a fresh counter (remaining 598 of 600, auth 204), and a second instance is not limited when the first is exhausted. So the limiter is **not persistent and not shared**. Impact: an attacker's budget resets at every deploy/restart and multiplies by the number of instances; the replica count in production is undocumented (`RAILWAY.md` names services only) and was not probed. Root cause: default MemoryStore. Proposed fix (not implemented, needs approval): a shared store (Redis, or a Postgres-backed store which needs a new table, a DB change) and keep per-IP keys, plus an account-based key for `/api/auth/password`. Status: **OPEN**.

### F-G07-02: forged, attributed audit records through the unauthenticated `POST /api/auth/login-failed`
**Current status: FIXED and retested in the isolated environment on all four portals (`RUN-20261204T215832Z-G07`); deployed to production for Admin only.** The text below is the original finding.

Evidence: TC-52-{ADM,STU,LEC,LAB}-02 (14 to 16 `login_failed` rows attributed to the victim after two requests). Anyone can write `login_failed` rows with the victim's `user_id`, polluting the audit trail and any lockout or alerting built on it. Bounded by the authLimiter (10 per 15 min per IP, itself per instance). Root cause: the backend cannot see Supabase sign-in failures, so the browser reports them without authentication and the row is stored as a genuine event with the victim's id. Proposed fix (needs approval): do not attribute `user_id` for unauthenticated reports, store them as `client_report` unverified events, add per-e-mail throttling. Status: **OPEN**.

### 4.3 TC-54-ALL-SUP-02 (BLOCKED, not a finding)
The first run sent two recovery requests: the existing synthetic account got 400 `email_address_invalid`, the unknown one 200. This is explained by the non-deliverable `campuscore.test` domain and cannot be attributed to provider design, so enumeration through recovery is **NOT VERIFIED**. It needs a deliverable test mailbox or test SMTP sink. Not retried, to avoid more recovery e-mails.

### Observations (not scored)
- IP-only key: users behind one NAT share quota, including the password-change route.
- The OTP limiter returns plain text 429 without a JSON contract or standard headers.
- Static SPA files and CORS preflights are not limited.
- No audit-review feature exists for any role (design gap; no access-control risk).
- Audit rows use `ON DELETE SET NULL` for `user_id`.

## 5. Not covered / limitations
- Multi-instance behaviour was shown with two local processes; the real production replica count was not established (**NOT VERIFIED**).
- Railway edge behaviour (appending the client address, replica count) not probed; the edge emulator is an assumption.
- Provider limits not readable (SUP-03 BLOCKED); recovery enumeration not verified (SUP-02 BLOCKED).
- Production was not tested by this group (thresholds must not be probed there).

## 6. Cleanup, redaction, commands
Cleanup removes audit rows since the run start and the synthetic Admin's OTP rows and verifies seeded fixtures. Redaction scan run on the evidence and reports. Commands: `node shared/reporting/run.mjs --group 07 [--only IDS]`; recovery IDs: TC-53-{c}-05, TC-54-{c}-02.

## 7. Redis remediation (2026-12-04 to 2026-12-05)
**What changed (application source, all four portals):** `config/redis.js` (new), `config/security.js`, `auth.service.js`, `package.json`/`package-lock.json`, `.env.example`; Admin also `emailOtp.routes.js`. Thresholds and windows unchanged. Policy: API fails open; authentication, uploads and Admin OTP fail closed (503); `RATE_LIMIT_REQUIRE_REDIS=true` stops start-up without `REDIS_URL`. GitHub: Admin `admin-redis-rate-limiting` (`19343f0`); all portals `redis-rate-limiting-all-portals` (`ddc3c9d`); `main` unchanged (`b15a8e4`).

**Isolated environment (no real Redis):**
| Scenario | Result | What it shows |
|---|---|---|
| TC-53-{ADM,STU,LEC,LAB}-07 | PASS x4 | Redis unreachable: `/api/health` 200 on three requests (fail open, no RateLimit header); `login-failed` and `password` 503 with `Retry-After: 30`; Admin OTP send 503 while `/status` stays 200; no Redis URL in the logs. |
| TC-53-ALL-09 | PASS | Without `REDIS_URL` the backend still starts, limits at 600 per process, resets on restart, logs a warning. |
| TC-53-ALL-10 | PASS | With `RATE_LIMIT_REQUIRE_REDIS=true` and no `REDIS_URL` all four backends refuse to start and the log names the missing variable without credentials. |
| TC-53-ALL-08 | BLOCKED | Key and counter isolation between portals needs a real Redis. Prefixes were verified from source for all four portals (`cc:rl:admin:`, `student:`, `lecturer:`, `lab-teacher:`). |
| TC-53-*-03/04, TC-54-*-03 | FAIL (original) | Not rerun: needs a real Redis. |

**Not tested:** recovery after Redis returns, restart persistence, two-instance sharing, TTL behaviour and the 15-minute recovery with a real Redis.

## 8. Production verification, Admin only (2026-12-05, low volume, read-only)
Evidence: `ADMIN-REDIS-DEPLOY/production-verification/`.
| Check | Result | Evidence |
|---|---|---|
| Three sequential `GET /api/health` | 3 x HTTP 200 | `ratelimit: limit=600`, `ratelimit-policy: 600;w=900`, `Cache-Control: no-store` |
| Counter decrement | **Unexpected** | `remaining` 599, 599, 598 (second request created a new counter). Cause not established (candidates: deployment cut-over, several replicas, different client keys). |
| Redis connection | PASS (owner-reported) | Railway log `[rate-limit] Redis connected: shared rate-limit store active.`, `PONG`; not independently re-checked by me. |
| Admin keys | PASS (owner-reported) | Key `cc:rl:admin:api:<client>` with value 1 and a TTL. |
| TTL | **NOT VERIFIED** | A TTL of about 2626 was reported; the rate-limit script sets `PX 900000` and only increments afterwards, so a TTL above 900 s is not expected. Needs `TTL` and `PTTL` on the same key. |
| Restart persistence, two-instance sharing | NOT VERIFIED | Not tested in production (needs a restart or a second instance, both outside the approved scope). |
### 8.1 All four portals (2026-12-05 12:52 UTC, after the owner configured the three remaining portals)
The owner set `REDIS_URL=${{Redis.REDIS_URL}}` and `RATE_LIMIT_REQUIRE_REDIS=true` on all four services (Student, Lecturer, Lab Teacher on branch `redis-rate-limiting-all-portals`). I sent three sequential `GET /api/health` per portal (`RUN-20261205T125350Z-G07`, full detail in `ADMIN-REDIS-DEPLOY/PRODUCTION-VERIFICATION-ALL-PORTALS.md`).
| Portal | HTTP | limit | remaining | reset (s) | Policy | Record |
|---|---|---|---|---|---|---|
| Admin | 200 x3 | 600 | 599, 598, 597 | 900, 899, 897 | `600;w=900` | TC-53-PROD-ADM-01 PASS |
| Student | 200 x3 | 600 | 599, 598, 597 | 900, 899, 897 | `600;w=900` | TC-53-PROD-STU-01 PASS |
| Lecturer | 200 x3 | 600 | 599, 598, 597 | 900, 899, 897 | `600;w=900` | TC-53-PROD-LEC-01 PASS |
| Lab Teacher | 200 x3 | 600 | 599, 598, 597 | 900, 899, 897 | `600;w=900` | TC-53-PROD-LAB-01 PASS |
- The window is correct (policy 900 s, reset never above 900). The earlier Admin 599, 599, 598 and TTL about 2626 were **not reproduced**; Admin's counter was fresh again (the 11:56 counter had expired), so this does not explain them.
- **The headers do not prove Redis**: the old in-memory store sent the same headers. TC-53-PROD-*-02 (Railway log "Redis connected" with the deployed commit, plus key, value and TTL from the Redis console) is **BLOCKED / NOT VERIFIED** until the owner supplies it. Restart persistence and multi-replica sharing remain not tested (excluded by the owner).
### 8.2 Redis console evidence (owner-supplied, 2026-12-05 about 12:58 UTC)
Seven keys were reported. I did not access Redis; recorded in `RUN-20261205T130321Z-G07`. Full analysis: `ADMIN-REDIS-DEPLOY/PRODUCTION-VERIFICATION-ALL-PORTALS.md` (update section).
| Portal | Key | Value | TTL | -03 connection/key | -04 counter | -05 TTL |
|---|---|---|---|---|---|---|
| Admin | `cc:rl:admin:api:79.127.178.82` | 3 | 530 s | PASS | PASS | PASS |
| Student | `cc:rl:student:api:79.127.178.82` | 3 | 536 s | PASS | PASS | PASS |
| Lecturer | `cc:rl:lecturer:api:79.127.178.81` | 3 | 543 s | PASS | PASS | PASS |
| Lab Teacher | `cc:rl:lab-teacher:api:79.127.178.81` | 3 | 550 s | PASS | PASS | PASS |
- TTLs match "first request + 900 s minus reading time" for all four (implied reading time agrees within 1 s), so the key lifetime is the configured 900 s. A process cannot create a Redis key from memory, so the in-memory fallback is ruled out for these requests.
- TC-53-PROD-ALL-01 PASS: four separate prefixes, each counter holds only its own 3 requests. TC-53-ALL-08 stays BLOCKED (limiter-level separation not observed).
- **TC-53-PROD-ALL-02 FAIL (new, F-G07-03):** the key's client part is 79.127.178.81/.82, but the caller's public address was `197.134.*.*`. The limiter appears to be keyed by a Railway infrastructure address, so users could share one bucket. Hypothesis, not confirmed; pre-existing (same key function before Redis); the isolated TC-53-*-02 PASS rests on an edge emulator with exactly one forwarded hop.
- F-G07-03 follow-up (`F-G07-03-INVESTIGATION.md`): source shows `trust proxy 1` and default `req.ip` key in all four portals; local model shows no bypass by forged `X-Forwarded-For`/`X-Real-IP` with the current setting (TC-53-ALL-11 PASS) but a shared bucket if the edge adds a hop; whether users actually share a key is not demonstrated (TC-53-PROD-ALL-04 BLOCKED). Fix prepared (diagnostic first), not applied.
- F-G07-03 network-change observation (owner): requests over mobile data raised `cc:rl:admin:api:79.127.178.81` to 4; after switching to Wi-Fi and two more requests the same key rose to 6. TC-53-PROD-ALL-04 FAIL (a different network did not get a different counter). Whether both networks had the same public address (very unlikely) or the key is an infrastructure address is not established.
- F-G07-03 diagnostic: log-only, Admin only, local branch `diagnostic-client-ip-logging` (not pushed, not deployed); 13 simulated tests PASS (TC-53-DIAG-01..13, not Railway evidence). Package, Postman probe, interpretation table and rollback: `F-G07-03-DIAGNOSTIC-PACKAGE.md`.
- TC-53-PROD-ALL-03 BLOCKED: three extra keys with client part `100.64.0.1`, value 1 each; origin not established (likely a platform probe; hypothesis).
- Restart persistence and multi-instance sharing: not tested; the original FAIL records stay.
- Runbook: `ADMIN-REDIS-DEPLOY/REDIS-ROLLOUT-STUDENT-LECTURER-LAB-RUNBOOK.md`. Consolidation into `main`: `ADMIN-REDIS-DEPLOY/MAIN-CONSOLIDATION-PLAN.md` (prepared, not executed).


### Safe retest plan for F-G07-01 (needs your approval; nothing below was done)
The 12 scenarios as written exhaust a limit (600 API, 10 auth), restart a service and use a second instance. In production that would throttle real users, and the auth limiter key is probably a shared address (F-G07-03). I did not change their assertions. Equivalent, non-exhausting production checks, to be recorded as new scenarios (`TC-53-PROD-*-06`, `-07`) if you approve:
1. **Persistence (per portal, start with Lab Teacher):** I send 3 `GET /api/health`; you read `GET`/`TTL` of the key; you restart that one service from Railway; I send 1 request. Expected: the key survives, value rises by 1 (not back to 1), TTL keeps falling. The restart is the only disruptive step (about a minute of downtime for that portal).
2. **Sharing between replicas:** you tell me the replica count. If it is 1, sharing cannot be tested in production and stays BLOCKED (one process cannot share with itself). If you approve 2 replicas for one portal for 15 minutes, I send about 6 requests and you confirm that one key counts all of them.
3. **Authentication limiter:** one `POST /api/auth/login-failed` per portal writes one unattributed audit row; you then see `cc:rl:<portal>:auth:` in Redis with value 1 and a TTL at or below 900. This needs your explicit OK because it writes to the production audit table. Exhaustion (10) stays untested.
4. **Still missing evidence you can send now (no risk):** Railway deployed commit SHA, the `Redis connected` log line and replica count per service.
F-G07-01 is closed only if 1 passes on all four portals, 3 shows the auth key, and the replica question is answered (1 replica documented, or sharing shown). Status: step 1 done (section 8b); step 3 storage part done (section 8c), enforcement not done; step 2 not done.

## 8b. Restart persistence of the Redis counters (2026-12-05 16:20 to 16:33 UTC, run `RUN-20261205T163608Z-G07`)
Procedure per portal, one at a time, approved by the owner: I sent exactly 3 `GET /api/health`; the owner read `GET`/`TTL` of the key in the Redis console (`date -u` shown), restarted that backend in Railway, and read the same key again. No limit was exhausted, no key was changed or deleted, no replica was added.

| Scenario | Portal | Before restart | After restart | TTL decrease vs wall clock | Result |
|---|---|---|---|---|---|
| TC-53-PROD-ADM-06 | Admin | 16:21:40, counter 3, TTL 826 | 16:22:46, counter 3, TTL 760 | 66 s / 66 s | PASS |
| TC-53-PROD-STU-06 | Student | 16:29:32, counter 3, TTL 873 | 16:30:22, counter 3, TTL 823 | 50 s / 50 s | PASS |
| TC-53-PROD-LEC-06 | Lecturer | 16:32:41, counter 3, TTL 863 | 16:33:20, counter 3, TTL 824 | 39 s / 39 s | PASS |
| TC-53-PROD-LAB-06 | Lab Teacher | counter 4, TTL 108 | counter 4, TTL 44 | no time stamps | PASS on **weaker evidence**: readings reported in chat, no screenshot, wall clock not checkable |

In each verifiable case the expiry instant (reading time + TTL) is identical before and after (Admin 16:35:26, Student 16:44:05, Lecturer 16:47:04) and equals the first request + 900 s. So the same window continued: the counter was not reset by the restart. Screenshots (client address redacted except the last octet): `07-monitoring-rate-limiting/evidence/persistence/TC-53-{ADM,STU,LEC}-03_*_{before,after}-restart_redacted.png`. Unredacted originals are in `private-unredacted/` and must not be submitted.

**What this proves and what it does not.** It proves that the counter and its TTL live in Redis and survive a backend restart (the main failure of the original in-memory design). It does **not** prove that the limit is *enforced* after a restart: nobody exceeded 600, so no 429 was seen. Restart facts are the owner's statement; Railway restart time stamps and the deployed SHA were not supplied (Lab Teacher shows `38dc74c9`, which is not a commit in the repository; recorded as unresolved, no Git relationship is claimed).

**Unexplained observation (TC-53-PROD-ADM-07 and -STU-07, BLOCKED).** The single request I sent after the restart (Admin 16:27:44, Student 16:31:47) returned `remaining=599, reset=900`, i.e. a fresh counter, although the key read just before held 3. Since the counter survived (above), the likely cause is that the request was counted under a different key (the client part of the key is not stable, F-G07-03). A Redis scan after those requests was not supplied, so "different key" and "reset for new requests" are not separated. Not a PASS and not recorded as a persistence failure. For Lecturer and Lab Teacher no post-restart request was sent.

**Replica count.** Reported only for Lab Teacher (1). Admin, Student and Lecturer: not supplied. With one replica, multi-instance sharing cannot be observed in production; it stays BLOCKED (TC-53-*-04) and would need a temporarily added replica, which has not been approved.

**Authentication limiter (TC-54-*-03).** Three levels are separate: (1) source: all four `authLimiter` use the Redis store with prefix `cc:rl:<portal>:auth:` (verified in the repository, PASS); (2) key creation in production: not observed, needs one `POST /api/auth/login-failed` which writes an audit row (not approved); (3) enforcement (10 allowed, then 429): not tested because it would exhaust a limiter key that may be shared by real users. TC-54-*-03 stay BLOCKED.

## 8c. Authentication limiter: Redis storage in production (2026-12-05 17:06 to 17:21 UTC, `TC-54-PROD-*-01`)
One request per portal, each separately approved by the owner (one unattributed `UNAUTHENTICATED_ACCESS` audit row each): `POST /api/auth/password`, no `Authorization` header, no body. The auth limiter counts the request (the route runs `authLimiter` before `authenticate`), then `authenticate` answers 401. The owner read Redis before (empty) and after. Procedure: `TC-54-AUTH-LIMITER-PROCEDURE.md`.

| Portal | Request (UTC) | HTTP / RateLimit | Redis baseline | Redis after | Expiry check | Result |
|---|---|---|---|---|---|---|
| Admin | 17:06:43.994 | 401, limit=10 remaining=9, policy 10;w=900 | 17:06:03 none | 17:07:06 auth 1/TTL 878, api 1/TTL 878 | 17:21:44 = request + 900 s | PASS |
| Student | 17:13:37.806 | same | 17:11:59 none | 17:14:50 auth 1/828, api 1/828 | 17:28:38 | PASS |
| Lecturer | 17:17:52.994 | same | 17:16:50 none | 17:18:31 auth 1/862, api 1/862 | 17:32:53 | PASS |
| Lab Teacher | 17:20:54.584 | same | 17:20:04 none | 17:21:14 auth 1/881, api 1/881 | 17:35:55 | PASS |

Evidence folders: `ADMIN-REDIS-DEPLOY/tc54-auth-{admin,student,lecturer,lab-teacher}/` (request JSON, baseline and after screenshots, client address redacted except the last octet). Unredacted copies: `07-monitoring-rate-limiting/evidence/persistence/private-unredacted/` (not for submission).

**What this proves:** on each portal the authentication limiter writes its counter to the shared Redis under its own prefix (`cc:rl:<portal>:auth:`), separate from the `api` key, with the right 900 s lifetime and the 10-per-window policy. **What it does not prove:** that the 11th request is refused (429). `TC-54-*-03` stay BLOCKED. The client part of the key differed again between portals and over time (Lecturer `.82` now, `.81` earlier), which is F-G07-03, not a storage problem.

## 8d. Remaining FAIL and BLOCKED in Group 07 (latest result per scenario)
| Scenario | Status | Finding | What finishes it |
|---|---|---|---|
| TC-53-PROD-ALL-02, TC-53-PROD-ALL-04 | FAIL | F-G07-03: the key client part is not the caller's address; two distinct clients were keyed to one key (P2, observed) | candidate fix implemented and tested on local branch `fix/client-ip-trusted-proxies` (not deployed); production verification per `F-G07-03-REMEDIATION.md` section 6 |
| TC-53-{ADM,STU,LEC,LAB}-03 | PASS (isolated, Redis test double) | F-G07-01: exhausted limit survives a restart | `RUN-20261205T182835Z-G07`; first attempt `RUN-20261205T181854Z-G07` FAIL = harness defect (see 8e), kept. Production: counter survival PASS (`-06`); production enforcement deliberately not tested |
| TC-53-{ADM,STU,LEC,LAB}-04 | PASS (isolated, Redis test double) | F-G07-01: sharing between two real instances | `RUN-20261205T181854Z-G07`. Production replica counts still unknown; no production multi-replica test |
| TC-54-{ADM,STU,LEC,LAB}-03 | PASS (isolated, Redis test double) | F-G07-01: auth limit enforcement | `RUN-20261205T181854Z-G07`. Production: storage PASS (`TC-54-PROD-*-01`); production enforcement deliberately not tested |
| TC-53-PROD-{ADM,STU}-07 | BLOCKED | post-restart request started a fresh counter | one Redis scan right after a request to separate "different key" from "reset" |
| TC-53-PROD-{ADM,STU,LEC,LAB}-02 | BLOCKED (partial evidence recorded) | Railway evidence supplied for all four: Redis connected log, 1 replica each, healthcheck `/api/health`, restart policy, restart timestamps | the full commit SHA of each deployment (Admin `2c7feb12` branch `diagnostic-client-ip-logging`; Student `b2622da0`, Lecturer `e93cde5d`, Lab Teacher `38dc74c9` branch not visible) (the healthcheck interval is not a requirement: Railway healthchecks run at deployment time only, one attempt `[1/1]`) |
| TC-53-PROD-ALL-03 | BLOCKED | three `100.64.0.1` keys | the three key names/values/TTLs. Mechanism now consistent: Admin n=1 shows a start-up request without edge headers keyed by the peer `::ffff:100.64.0.x`, and the Student/Lecturer/Lab Teacher build logs each show exactly one healthcheck attempt on `/api/health` at 14:49 GMT+2 (`[1/1]`), matching three keys of value 1 (inference) |
| TC-53-ALL-08 | PASS (isolated, Redis test double) | per-limiter isolation | `RUN-20261205T183038Z-G07`, derived from the key-event log (12 key families). Production observed only api/auth keys |
| TC-54-ALL-SUP-02 | BLOCKED | recovery enumeration | needs a deliverable test mailbox; the configuration page does not answer it |
| TC-54-ALL-SUP-03 | PASS (configuration evidence only) | Supabase Rate Limits page recorded (e-mail 30/h, token refresh 150/5 min/IP, verification 30/5 min/IP, sign-up/sign-in 30/5 min/IP, minimum interval 60 s with custom SMTP) | project not named in the screenshots; enforcement not shown by them |

Lab Teacher second persistence run (supplementary): the owner supplied two Redis readings, 17:00:42 (counter 3, TTL 782) and 17:01:22 (counter 3, TTL 743), key `...82`, after my three requests at 16:58:44 to 16:58:48 (`pilot-persistence-lab-teacher/before.json`). Which reading is before and which after a restart was **not confirmed**, and no Railway restart or "Redis connected" evidence was supplied, so nothing was recorded from it; the first Lab Teacher result (owner-reported) stands as the weaker one.

## 8e. Isolated Redis run, 2026-12-05 (Redis TEST DOUBLE, not real Redis)
- **Environment:** the real four backends (NODE_ENV=production) with the real `ioredis` client and `rate-limit-redis` store, against `lib/resp-test-redis.mjs`: a Node program on 127.0.0.1:6390 that speaks RESP2 and emulates the store's two scripts. No Redis binary, Docker or WSL exists here and the owner declined installing Redis, so this is a **deviation** from a real-Redis test. It proves how the code uses an external store (shared by processes, survives a process restart, key layout, TTL 900 s); it does **not** prove real Redis behaviour (persistence of Redis itself, eviction, failover), which only the production observations (TC-53-PROD-*) cover. Logs: `07-monitoring-rate-limiting/evidence/isolated-redis/` (`key-events.jsonl`, `run-output.log`, `run2/`).
- **Run `RUN-20261205T181854Z-G07`:** TC-53/54 -01, -02, -04, -06 and TC-54-*-03 and TC-54-ADM-OTP-01: PASS. TC-53-{ADM,STU,LEC,LAB}-03: **FAIL**, cause = harness defect, not the application: after the restart the exhausted counter correctly made `/api/health` answer 429, and the test launcher treated that as "backend failed to start". (The 429 after restart is itself the expected persistence behaviour.) The FAIL records are kept.
- **Harness fix (test code only, no application code):** `shared/launch/servers.mjs` accepts 429 with a `RateLimit` header as "process is up" when `readyOn429` is set (only for restarts that keep state, `lib/g07.mjs`). Rerun `RUN-20261205T182835Z-G07`: TC-53-{ADM,STU,LEC,LAB}-03 PASS (first request after restart 429, remaining 0, limit 600).
- **TC-53-ALL-08:** recorded in `RUN-20261205T183038Z-G07` (`client-ip-f-g07-03/record-all08-isolated.mjs`) from the 13,242 logged counter events: 12 key families, all under `cc:rl:<portal>:<limiter>:`, TTL at most 900 s, each bucket counted to its own limit independently (api about 744, auth 15, upload 41, Admin OTP 18, keyed by user id).
- Run annotations: run files for the two runs carry the label "Redis TEST DOUBLE (not real Redis)" in `environment` and `observations`.

## 8f. F-G07-03: remaining probes, deployment evidence and candidate fix (2026-12-05 evening)
- Probes P4 (forged `X-Real-IP`: the edge replaced it with the client), P2 (second network: a different client got the same key fingerprint as the first network, i.e. a shared key observed) and P3 (Headers-tab proof; forged `X-Forwarded-For` discarded) are recorded; details and transcribed values in `F-G07-03-DIAGNOSTIC-RESULTS.md` section 7. The original FAILs are kept.
- Railway evidence for the four services (owner screenshots, transcribed): deployments Admin `2c7feb12` (diagnostic branch), Student `b2622da0`, Lecturer `e93cde5d`, Lab Teacher `38dc74c9`; all production, 1 replica, region iad, healthcheck `/api/health` (retry window 5 min on three; one attempt each, succeeded), restart on failure (10), "Redis connected" in every log. The Student, Lecturer and Lab Teacher logs also give Railway timestamps of the owner restarts (16:30:03Z, 16:33:10Z, 17:01:11Z; Lab Teacher earlier process start 16:14:52Z), each between the owner Redis readings of the persistence tests, which upgrades the earlier "restart is the owner's statement" caveat (TC-53-PROD-*-06 stays PASS). `38dc74c9` is a Railway deployment ID, not a commit: the earlier "SHA not in the repository" discrepancy is explained, the commit itself is still unverified. All four services run **one replica**, so production multi-instance sharing cannot occur until a replica is added.
- Candidate fix and tests: `F-G07-03-REMEDIATION.md` (branch `fix/client-ip-trusted-proxies`, runs `RUN-20261205T200758Z` to `T201940Z`, Redis test double, not real Redis).

## 8g. Supabase Auth configuration (owner screenshots, nothing modified)
Rate limits and Sign In / Providers settings recorded; review against provisioning, RBAC and e-mail OTP and the remaining risks (open sign-up with Confirm email OFF: e-mail squatting, possible sign-up enumeration, bulk account creation; no portal access, no role escalation, no Data API access by source and Group 05 evidence) in `SUPABASE-AUTH-CONFIGURATION-REVIEW.md`. Configuration evidence only; `TC-54-ALL-SUP-02` stays BLOCKED.

## 9. Confirmation
- Group 07 testing was done in the isolated environment. The only production activity by me: three read-only `GET /api/health` requests to the Admin portal (2026-12-05 11:56 UTC) and three to each of the four portals (12:52 UTC). Production Redis was never written, flushed or deleted by me. I did not change Railway settings or deploy; the owner performed all deployments and Railway variables.
- Application code was changed with approval for F-G07-01 (Redis) and F-G07-02 (audit attribution); no database schema or data was changed by me. Test harness files were edited.
- Synthetic data only. Redaction scan: see the final summary in README.md.


## 9. Final state (2026-12-05, night)
F-G07-03 remediated for the tested public ingress and verified on all four portals (TC-53-PROD-*-08 and TC-53-PROD-ALL-02/-04 PASS; original FAILs preserved in their runs). Group 07: 129 scenarios, 120 PASS / 0 FAIL / 8 BLOCKED / 1 N/A. The eight BLOCKED are justified (see `GROUP-07-COMPLETION-CHECKLIST.md`). Group 07 complete; Group 08 not started.
