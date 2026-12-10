# CampusCore security assessment: final report (Groups 01 to 07)

Module: KH6000CMD Foundations of Cyber Security. Date of this report: 2026-12-05.
Scope: the four CampusCore portals (Admin, Student, Lecturer, Lab Teacher), their Supabase back end and their Railway deployment.
Group 08 (the final regression group of the plan) was **not started**. This document consolidates Groups 00 to 07 only.

How to read the numbers: every count below is taken from `results.json` (latest record per scenario) and is produced by `gen-final-docs.mjs`; see `TEST-COVERAGE-SUMMARY.md`. Failed attempts are never deleted: they stay in each group's run files and in `results.json`. A test that could not run is **BLOCKED**, never PASS.

---

## 1. Executive summary

CampusCore was tested with 567 distinct scenarios. Latest result per scenario: **532 PASS, 4 FAIL, 11 BLOCKED, 0 SKIPPED, 20 NOT APPLICABLE** (Counting rule: 567 includes 7 records with no registry ID, 6 PASS infrastructure/source-inspection and 1 FAIL historical runner-error; `report.html` and `results.json` summarise the 560 registered scenarios: 526 PASS, 3 FAIL, 11 BLOCKED, 20 N/A. See `TEST-COVERAGE-SUMMARY.md` section 1.). The execution history holds 4080 records, because many scenarios were run more than once; 101 scenarios failed at least once and 82 of those later passed after a fix or after a test-side error was corrected.

What is in good shape (tested, passing): token handling and logout on all four portals, the Admin e-mail OTP flow, input validation, XSS reflection, mass assignment, file-upload validation, database privileges and RLS, browser security headers (CORS, CSP, framing, caching, HSTS), error disclosure and the audit-log access paths.

What is **not** closed (details in section 14 and `FINDINGS-AND-REMEDIATION.md`):

| ID | Item | Status |
|---|---|---|
| F-G07-01 | Rate limits were in memory, per instance, lost at restart | **OPEN.** Redis is deployed on all four portals and **verified in production**: owner-supplied console output shows a key per portal under its own prefix, value 3, TTL 530 to 550 s (consistent with 900 s). **Restart persistence of the counter is now verified on all four portals** (Admin, Student, Lecturer with Redis console screenshots: same key, same counter, TTL decreased by the elapsed time; Lab Teacher on weaker, owner-reported evidence). **Authentication limiter storage is verified on all four portals** (one request each created `cc:rl:<portal>:auth:` with value 1 and TTL about 900, independent of the `api` key). Still not verified: enforcement (429) after a restart or on the auth limiter, multi-instance sharing (replica count known only for Lab Teacher, 1), Railway deployed SHAs, and limiter-level key separation. A request sent after the restart on Admin and Student started a fresh counter, probably because of the unstable key (F-G07-03), not separated by a scan. The earlier Admin TTL 2626 and 599, 599, 598 readings are not reproduced and not explained. |
| **F-G07-03** | Rate-limit key is probably a Railway proxy address, not the caller (keys show 79.127.178.81/.82, caller was 197.134.*.*) | **REMEDIATED for the tested public ingress (2026-12-05; private-network trust limitation documented; see addendum).** Earlier status: investigated. Code inspected in all four portals (`trust proxy 1`, default `req.ip`); the same Redis key was used across a network change (owner-observed, cause not yet established); no bypass in three modelled edge behaviours, real edge not yet measured; log-only diagnostic prepared on a local branch (not deployed); secure fix to be chosen from the measurement. Pre-existing, not caused by Redis. See `F-G07-03-INVESTIGATION.md`. |
| F-G07-SCA-01 | `npm audit`: high advisory in `pdfjs-dist` (Student, Lecturer, Lab Teacher back ends) | **OPEN, new.** |
| F-G05-01 | Default privileges on sequences / migration table | Production fixed by the owner and verified. **Test project still FAIL** (2 scenarios), kept on purpose. |
| F-G06-02 | Railway edge answers 502 for malformed percent-encoded URLs | **OPEN**, platform behaviour, not fixable in application code. |
| F-G07-02 | Forged login-failure audit rows | **FIXED** and retested in the isolated environment. Production: Admin deployed; the other three run the same commit but the fix was not exercised in production (it would need a write to the audit log). |

A large part of the fixes (Groups 01 to 07) exist **only in the local source** and are **not on GitHub `main` and not in production**. The score of 491/540 describes the tested source and test project, not the production deployment. Production was only touched with read-only checks (the 23 production-Redis scenarios added on 2026-12-05 are 17 PASS, 1 FAIL and 5 BLOCKED, counting the TC-53-ALL-08 update separately).

Overall rating, stated carefully: the application showed a sound security design in the areas tested and the defects found were mostly low severity. Rate limiting (F-G07-01) is the one control that cannot yet be rated as effective in production. I do not claim the system is "secure", only what was tested.

---

## 2. System architecture

- Four independent portals. Each has a React front end and a Node/Express back end. Each back end serves one role: Admin (ADMIN), Student (STUDENT), Lecturer (LECTURER), Lab Teacher (LAB_TEACHER).
- One Supabase project shared by all four portals: Auth (sign-in, tokens), Postgres (18 application tables), Storage (two private buckets for PDFs).
- The back ends use the Supabase **service key** and a Postgres pool. Role-based access control (RBAC) is implemented in the Express code (`authenticate`, `requireRole`). In the database, all signed-in users share the single role `authenticated`; RBAC is **not** a database control. Row-level security (RLS) is on with no policy for application tables, so direct Data API access by users returns nothing.
- Deployment: Railway, one service per portal, built from the GitHub repository `omarelrasheedyofficial/CoreCampus`. The Admin service currently points at the branch `admin-redis-rate-limiting`. I cannot see Railway; which branch each other service tracks, whether auto-deploy is on and how many replicas run is **not known to me**.
- Rate limiting: `express-rate-limit` per portal (API 600, upload 40, authentication 10 per 15 minutes; Admin e-mail OTP 15 per 15 minutes). New: Redis store, key prefix `cc:rl:<portal>:<limiter>:`.
- Sessions: Supabase JWT in the browser, no cookies set by the portals (so no cookie-based CSRF surface).

## 3. Methodology

1. **Isolation.** All tests ran against a separate throwaway Supabase project (`campuscore-test`) matched to production for schema and Auth settings (parity checks recorded in `env-parity/`). The real back ends were started with a clean environment and an egress guard that only allows loopback and the test project. Production `.env` files are never loaded.
2. **Groups and gates.** Groups were approved one at a time. Each had a preflight (PF-xx) that must pass before scenarios count; a failed preflight turns scenarios into BLOCKED.
3. **Evidence.** Each scenario record states the endpoint, role, evidence type (runtime, controlled-time, real-time, source inspection, catalog/SQL, browser), expected and actual result. Raw outputs are kept per run ID and passed through a redaction filter.
4. **Fix and retest.** After a failure: root cause, owner-approved fix, retest of only the affected scenarios plus a positive control. Earlier passing groups were not rerun just for a clean report (owner's strategy).
5. **Production.** Only read-only checks (GET/OPTIONS, catalog reads, three health requests on Admin). No credentials, no destructive or high-volume tests. Details per group.

## 4. SAST, SCA and DAST: what was and was not done

| Technique | What I actually did | What I did **not** do |
|---|---|---|
| **SAST** (static analysis) | Source-inspection scenarios that read the code with scripted pattern checks (for example: no signed URLs, route middleware, limiter wiring, store code identical in four portals), plus a source map per group. 43 scenarios are source/unit level. | **No dedicated SAST tool** (no Semgrep, CodeQL, ESLint security plugin) was run. These checks do not cover all code paths. |
| **SCA** (dependencies) | `npm audit` on the production dependencies of the four back ends and four front ends (8 JSON reports in `evidence/scan-reports/`). Result: 1 high advisory (`pdfjs-dist`, three back ends); the other five projects report 0. | No SBOM, no licence check, no check of transitive dependencies beyond what `npm audit` reports; dev dependencies not audited. |
| **DAST** (running system) | Black-box and gray-box HTTP tests (Supertest) and browser tests (Playwright/Chromium) against the **real back ends** running locally on the test project: 367 isolated integration scenarios and 40 browser scenarios; read-only probes against production (10 scenarios). | **No OWASP ZAP or Burp scan.** No full production crawl. No load or denial-of-service testing. |

## 5. Authentication (TC-01, 02, 03, 09, 10, 11, 12, 17)

Result: **PASS** for TC-01, 02, 03, 09, 10, 17. TC-11 and TC-12 are **PARTIAL** (one BLOCKED scenario each).

- Requests without token, with malformed token and with a wrongly signed token are rejected (401) on all four portals.
- Wrong-password sign-in does not disclose whether an account exists.
- Password policy: the portal rule did not require a symbol while Supabase Auth did; the portal now matches (FIX-01/02/03). Admin create-user error mapping fixed.
- Supabase's direct password-change endpoint behaves according to the Auth setting "require current password"; the test project was set to production's value and all password workflows pass.
- **BLOCKED:** TC-11-ADM-X2 (reset e-mail: the test project rejects the reserved synthetic domain) and TC-12-ALL-03 (a genuinely expired token needs a one-hour wait or Supabase's private key). Not counted as PASS.

## 6. Authorization and RBAC (TC-01 to TC-03 role checks, TC-28, TC-29)

Result: PASS, with the BLOCKED item below.

- The route sources were read automatically to produce `ROLE-PERMISSION-MATRIX.md` (91 routes). It shows what the middleware declares; the runtime checks (a token of another role gets 403; no token gets 401) are in Groups 01 to 03 (see `TEST-COVERAGE-SUMMARY.md` for counts per group).
- Mass assignment (TC-28, 17 scenarios PASS): client-supplied `userId`, `authUserId`, `isActive`, `createdAt` and role fields are ignored; roles come from the server.
- Business rules (TC-29, 16 PASS, 1 BLOCKED): TC-29-ALL-DB-02 is blocked because the test project has stricter database constraints than the production snapshot (schema drift S4); it was kept visible rather than hidden.
- Limit: RBAC lives only in Express. A bug in a middleware would not be caught by the database. This is a design observation, not a defect.

## 7. IDOR and ownership

Result: PASS for the scenarios that exist (about 6 scenarios state ownership explicitly, all PASS, for example TC-29-STU-02 visibility limited to own enrollments, TC-30-LEC-03 / TC-30-LAB-03 a teacher who does not own the section cannot upload, TC-34-STU-02 student upload namespace isolation). Ownership is also exercised inside the Group 01 to 04 workflow scenarios.

**This is not an exhaustive IDOR audit.** There was no systematic test of every endpoint with another user's identifiers. Endpoints without a scenario are untested. I recommend adding a dedicated IDOR group if more assurance is needed.

## 8. Injection and input handling (TC-26, 27, 28)

Result: **PASS** (TC-26 17, TC-27 26, TC-28 17; 60 scenarios).

- Reflected XSS payloads in inputs and URLs on all four portals, including in the browser: not executed and not reflected.
- Input validation (type, length, range, format, dates) proven by direct API calls, not by the front end. Fixed: month 13 and non-string `sectionName` returned HTTP 500 (F-G03-01, F-G03-02).
- **SQL injection was not tested as its own category.** No SQL-injection scenario set and no scanner (such as sqlmap) was run. Malformed and hostile values sent in TC-27 did not produce database errors, and the Group 03 fixes removed the two cases that produced HTTP 500, but that is not proof that no endpoint is injectable.
- Two sections of the test project's schema were synchronised to production (approved) so validation could be tested against real constraints.

## 9. File upload and storage (TC-30 to 34, TC-37)

Result: **PASS** (47 PASS, 6 N/A). Admin has no upload workflow (N/A).

- Valid PDF accepted; 16 disallowed file names rejected; fake PDFs, wrong MIME, empty or truncated files rejected; exactly 10 MiB accepted and 10 MiB + 1 byte rejected; hostile file names (`../`, CR/LF, 400 characters, reserved names) cannot control the storage key; nothing stored by rejected uploads.
- Fixes: malformed multipart returned 500 (F-G04-01); signature-only validation replaced by a PDF structure check using `pdfjs-dist` (F-G04-02); misleading long-name message (F-G04-03).
- **Consequence:** that PDF structure check introduced the dependency now flagged by `npm audit` (F-G07-SCA-01). The fix is not on `main`; I recommend not releasing it before the dependency question is settled.
- TC-37 signed URLs: N/A, there are none; downloads are streamed after an authorization check; both buckets are private.

## 10. Database security and RLS (TC-40, 41, 42)

Result: TC-41 PASS; TC-40 and TC-42 **FAIL in the test project** (one finding, F-G05-01), **PASS in production** after the owner's fix.

- RLS is enabled on all application tables; anonymous and authenticated Data API calls get no rows. Destructive SQL tests ran in rolled-back transactions.
- F-G05-01: identity sequences (and in the test project the migration table) were granted to `anon`/`authenticated`. No unauthorized access through the application or Data API was shown. Owner ran `REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;` in production; read-only verification afterwards: 14 of 14 sequences protected, 0 untrusted privileges on the 18 tables, RLS on, trusted roles unchanged (`RUN-20261204T195948Z-G05`).
- The test project still shows the 2 FAIL records and I did not change it without approval. They stay as the latest result.
- An older note recorded that the anonymous key could read 14 of 15 tables in production (2026-11-21, from a test suite no longer on disk). I could not re-run that suite. The 2026-12-04 read-only production catalog check shows no untrusted table privileges, which is consistent with that issue having been fixed, but it is **not** a rerun of the old test.

## 11. Browser and network security (TC-43 to 49)

Result: test environment 62 PASS, 1 N/A; production read-only 6 PASS, 1 FAIL.

- CORS, HTTPS/HSTS, CSP (checked in Chromium), clickjacking, CSRF, sensitive caching and error disclosure all pass in the test environment. The portals set no cookies, so cookie-based CSRF does not apply (TC-47-ALL-NA).
- F-G06-01 (malformed percent-encoding gave HTTP 500): fixed in source and retested (8/8), **not deployed**.
- F-G06-02: on production the Railway edge answers `502 upstream error` for URLs with invalid percent-encoding before the request reaches the application. Not fixable in application code. Open, low.
- Observation: the production bundle contains the Supabase anonymous key. This is public by design and protected by RLS.

## 12. Redis and rate limiting (TC-53, TC-54 and F-G07-01)

Result: **TC-53 FAIL, TC-54 FAIL** (12 scenarios still show the original in-memory failure evidence).

**Problem (original evidence, preserved).** After a restart the first request got a fresh counter, and a second instance of the same portal was not limited when the first was exhausted. An attacker's budget therefore renews at each deployment and multiplies with instance count.

**Remediation (all four portals, source).** Redis-backed store with the same thresholds and 15-minute window; per-portal key prefixes; API fails open, authentication/uploads/Admin OTP fail closed (503 with `Retry-After`); `RATE_LIMIT_REQUIRE_REDIS=true` stops start-up if `REDIS_URL` is missing. The owner decided to use the existing Railway production Redis for all portals and **not** to install a test Redis.

**What is verified**
- Source: identical store code in four portals; thresholds, prefixes, policy, start-up guard (preflight PF-02 PASS).
- Isolated, without a real Redis: Redis unreachable gives 200 on API and 503 on authentication/OTP with no URL in logs (4 PASS); no `REDIS_URL` gives per-process limits and a warning; guard refuses start-up (PASS).
- **Production, all four portals (my read-only check, 2026-12-05 12:52 UTC, `RUN-20261205T125350Z-G07`):** three sequential `GET /api/health` each, 12 of 12 HTTP 200, limit 600, policy `600;w=900`, `remaining` 599, 598, 597, `reset` 900, 899, 897 on every portal (TC-53-PROD-*-01 PASS). The 15-minute window is correct.
- **Production Redis console (owner-supplied, about 12:58 UTC, `RUN-20261205T130321Z-G07`):** one key per portal (`cc:rl:admin:api:...`, `student`, `lecturer`, `lab-teacher`), value 3 each (equal to the 3 requests), TTL 530, 536, 543, 550 s. Each TTL equals first request + 900 s minus the reading time (the four implied reading times agree within 1 s). Recorded per portal as connection and key creation (-03), counter value (-04) and TTL (-05): all PASS. The four prefixes are separate and each counter holds only its own portal's requests (TC-53-PROD-ALL-01 PASS). A process cannot create a Redis key from memory, so the in-memory fallback is ruled out for these requests.
- **New observation, TC-53-PROD-ALL-02 FAIL:** the client part of the keys (79.127.178.82 for Admin and Student, 79.127.178.81 for Lecturer and Lab Teacher) is not the caller's public address (`197.134.*.*`). The limiter is probably keyed by a Railway proxy address (F-G07-03). Hypothesis only; the same key logic existed before Redis; my isolated test TC-53-*-02 used an edge with one forwarded hop and could not see it.
- **Three extra keys** with client part `100.64.0.1` (value 1 each) are unexplained (TC-53-PROD-ALL-03 BLOCKED). Likely a platform probe; not established.
- Admin earlier, as reported by the owner: log "Redis connected" and `PONG`.

**What is NOT verified**
- Persistence across a restart: the 12 original scenarios were retargeted on 2026-12-05 and recorded BLOCKED (not run), because they need production exhaustion, a restart and a second replica; a non-exhausting safe plan awaits approval. Sharing between two instances (replica count unknown). Separation of the limiters inside one portal (TC-53-ALL-08 BLOCKED; portal level observed). Recovery after Redis returns. Railway deploy logs, commit SHAs and replica counts. The `100.64.0.1` keys. Whether the limiter key is the real client address (F-G07-03).
- The two earlier Admin readings (TTL about 2626; `remaining` 599, 599, 598 at 11:56 UTC) were **not reproduced** and remain unexplained. The 599, 599, 598 pattern is possibly the first request being served by the previous in-memory instance during the cut-over (hypothesis). I changed or deleted no key.

Status: **OPEN**. Closing it needs the Redis console and log evidence for all four portals, the replica count, and (with the owner's approval) one restart check; consolidation into `main` is prepared in `ADMIN-REDIS-DEPLOY/MAIN-CONSOLIDATION-PLAN.md` and not executed. Original plan for the rollout (`REDIS-ROLLOUT-STUDENT-LECTURER-LAB-RUNBOOK.md`).

## 13. Audit logging and monitoring (TC-52, and TC-54 audit paths)

Result: **PASS** (after F-G07-02).

- Audit-log tables are not readable by anonymous or authenticated Data API users; access through the application is limited to the Admin portal; database roles checked.
- F-G07-02: `POST /api/auth/login-failed` is unauthenticated by design (the browser reports failed sign-ins). It stored events under the **claimed user's id**, so anyone could pollute another user's audit trail (14 to 16 events with two requests). Fix: events are stored unattributed (`user_id` null, `verified=false`, e-mail kept only as a hash). Retest and a positive control PASS on all four portals (`RUN-20261204T215832Z-G07`). Production: Admin deployed with the Redis branch; the other three are configured to run the same commit (`ddc3c9d`), but I did not send forged events to production, so the fix is not exercised there.
- Limit: this route can no longer prove who failed to sign in; this is by design. Alerting built on these events must treat them as unverified.

## 14. Findings and remediation summary

Full table with root cause, impact, fix, retest and deployment state: `FINDINGS-AND-REMEDIATION.md` (15 numbered items in its summary table). Open: F-G07-01, F-G07-SCA-01, F-G06-02 (platform), and F-G05-01 in the test project. Fixed in source and retested (isolated): all other items, including F-G07-02. Most of these fixes are not deployed. Severities are my judgement from demonstrated impact: no finding is High from a demonstrated exploit; F-G07-01 is Medium; F-G07-SCA-01 is reported High by the advisory but exploitability here was not established.

## 15. Retesting

Retests followed the owner's strategy (failed scenario plus positive control, run IDs kept). Examples: Group 04 targeted retests (`RUN-20261204T185041Z-G04`, `...T190214Z-G04`), Group 05 production verification, Group 06 retest (8/8), Group 07 audit retest (`RUN-20261204T215832Z-G07`), Redis scenarios (`RUN-20261205T123004Z-G07`). Test-side defects (wrong expectations in my own tests, a preflight that decoded opaque keys as JWT, a stale PF-02 regex) were corrected without weakening what an assertion checks, and the failed runs are preserved. A new double-slash expectation was widened from 429 to "429 or 404, never 2xx" because the path is unrouted; this is documented in Group 07.

## 16. Overall assessment

| Area | Assessment | Basis |
|---|---|---|
| Authentication, token handling | Good | Group 01: 161 PASS, 2 BLOCKED (kept visible) |
| Authorization, ownership | Good for tested paths; IDOR coverage is limited | role checks in Groups 01 to 03, few explicit ownership scenarios |
| Input handling, injection, mass assignment | Good | 60 scenarios PASS, 1 BLOCKED |
| File uploads | Good, with an open dependency advisory | 47 PASS; F-G07-SCA-01 |
| Database privileges / RLS | Good in production (sequences fixed); test project still shows the gap | read-only production check |
| Browser / network headers | Good; platform 502 on malformed URLs | 62 PASS test, 6/7 production |
| Audit logging | Fixed in source and retested; deployed to production, not exercised there | F-G07-02 |
| **Rate limiting** | **Redis store works in production and the counter survives restarts; enforcement after restart, sharing and the client-key question still open** | F-G07-01, F-G07-03 open |

## 17. Limitations and recommendations

**Limitations**
- Test results come mostly from an isolated project and local back ends. Production was checked read-only and only for selected controls. Production behaviour behind multiple Railway replicas was not observed.
- Many fixes are only in the local source (not on `main`, not deployed): FIX-01 to FIX-07, F-G03-01/02, F-G04-01/02/03, F-G06-01, plus migration `005_otp_total_failed_attempts.sql` for the Admin OTP counter, which was applied to the test database only. Production still has the original behaviour for those items (the OTP migration needs a production database change by the owner).
- Real e-mail delivery (OTP, password reset) was tested against a mock mail sink. Real Supabase Auth throttles and provider limits were not tested (BLOCKED).
- No penetration test in the sense of an attacker with unlimited time; no load, denial-of-service, social engineering, physical or third-party (Railway, Supabase, Resend) infrastructure testing.
- Group 08 was not run, so there is no final full regression of all groups after all fixes.
- Synthetic data and accounts only.

**Recommendations (in priority order)**
1. Resolve F-G07-03 following `F-G07-03-INVESTIGATION.md`: log-only diagnostic of the headers the edge really sends (with a spoof probe), then choose the client-address source by the measured result. Do not enable `trust proxy true` or trust `X-Forwarded-For` blindly; test in the isolated environment with a two-hop edge emulator first.
2. Finish F-G07-01: supply the Railway log lines and the Redis `SCAN`/`GET`/`TTL`/`PTTL` output for all four portal prefixes and the replica count; persistence after a restart is done; still needed: the replica counts, a Redis scan after a post-restart request, the Railway SHAs, and multi-instance sharing only with evidence (authentication key creation is done); then fast-forward `main` as in the consolidation plan.
3. Decide on `pdfjs-dist` (upgrade to the fixed major version, then rerun TC-32 and TC-34) before releasing the F-G04-02 fix.
4. Decide how the earlier source fixes reach `main` and production (one reviewed change set, with migration 005 applied to the production database by the owner). Until then, the fixed behaviour is not live.
5. Revoke the same default privileges on the test project (F-G05-01) and consider `ALTER DEFAULT PRIVILEGES` so new objects do not inherit grants.
6. A ZAP baseline scan against the isolated environment has not been run (Semgrep 1.187.0 and `npm audit` were run, see `evidence/scan-reports/`); add `npm audit` and Semgrep to CI.
7. Do the Group 08 regression once the fixes are deployed.

## 18. Conclusion

The assessment found no critical flaw in the tested paths. The defects were mostly input-robustness, configuration and audit-integrity issues, and all of them that were approved for fixing were fixed and retested in the isolated environment. Three open items matter: **rate limiting is not yet proven persistent or shared in production** (F-G07-01), **the limiter key is probably a proxy address rather than the client** (F-G07-03), and **a new dependency advisory** (F-G07-SCA-01). Several fixes are not on `main` and not deployed. I recommend treating the assessment as complete for Groups 01 to 07 with these open items explicitly listed, and not claiming that all findings are closed.

---
Evidence locations: group run files `<group>/evidence/execution-logs/RUN-*`; consolidated `results.json`, `results.csv`, `report.html`; `coverage-matrix.csv`; per-group reports `GROUP-02` to `GROUP-07-REPORT.md` (Group 01 evidence in `01-authentication/evidence` and the comparison files in this folder); Admin production verification in `ADMIN-REDIS-DEPLOY/production-verification/`.


## Addendum: F-G07-03 closed for the tested public ingress (2026-12-05)
Candidate commit 959f573 (opt-in `CLIENT_IP_SOURCE=x-real-ip`) is active on all four portals (Admin 9d6520d5, Student 821e7ace, Lecturer 385474aa, Lab Teacher a341ea1b). Production retest on each: two networks give two separate client keys, no key ends in a Railway edge address, TTL at most 900 (TC-53-PROD-{ADM,STU,LEC,LAB}-08 PASS; TC-53-PROD-ALL-02/-04 PASS in `RUN-20261205T212413Z-G07`). Original FAIL records are preserved. **Retained limitations:** private-network trust (a service inside the Railway environment could forge `X-Real-IP` over `railway.internal`; the environment holds only the five known services), no Railway stability contract for the edge, Edge Rules and the full commit SHA not verified, `main` not merged (the fix runs from branch `fix/client-ip-trusted-proxies`; merge needs owner approval). Group 07 state: 129 scenarios, 120 PASS / 0 FAIL / 8 BLOCKED / 1 N/A.

## Group 08 final position (2026-12-06)
Latest results: registered 560 = 528 PASS / 1 FAIL / 11 BLOCKED / 20 N/A; aggregate 567 = 534/2/11/20. The remaining FAIL is a Railway platform behaviour (TC-49). Fixes from Groups 01-06 and the pdfjs upgrade are verified in the isolated environment only and exist as branch `fix/release-reconcile-g01-g07` (`a21d629`); production runs older code until the owner deploys. Residual risks: private-network trust of `X-Real-IP`, Railway edge behaviour, unverified deployed SHAs, 11 justified BLOCKED. This is not a claim that the application is secure. See `GROUP-08-REPORT.md`.
