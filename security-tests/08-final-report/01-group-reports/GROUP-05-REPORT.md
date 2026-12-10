# Group 05 report: Database security (TC-40, TC-41, TC-42)

Two environments are reported separately (sections 1-6 = isolated test environment; sections 7-8 = PRODUCTION read-only verification). **Test environment, final and unchanged:** 23 security scenarios: 21 PASS, 2 FAIL (one finding, F-G05-01), 0 BLOCKED, 0 SKIPPED, 0 N/A**. Supporting preflight PF-01..PF-05: 5 PASS (counted separately).
Categories: **TC-40 FAIL** (6 PASS, 1 FAIL), **TC-41 PASS** (8/8), **TC-42 FAIL** (7 PASS, 1 FAIL). Only the isolated `campuscore-test` project was used; no production contact, no Railway deploy, **no application or database change**. Groups 01-04 were not rerun.

## 1. Runs (IDs and dates preserved)
| Run ID | UTC | Scope | Result |
|---|---|---|---|
| `RUN-20261204T192139Z-G05` | 19:21 | first attempt | Preflight PF-01 FAILED (test-side: the project uses opaque `sb_publishable_/sb_secret_` keys, my preflight tried to decode them as JWTs). All 27 scenarios correctly BLOCKED. Kept as history. |
| `RUN-20261204T192230Z-G05` | 19:22 | full group | 22 PASS, 6 FAIL: 2 real (TC-40-ALL-02, TC-42-ALL-02), **4 test-side** (below) |
| `RUN-20261204T192457Z-G05` | 19:24 | targeted retest `--only` (4 scenarios + preflight) | 9 PASS, 0 FAIL |

Test-side errors (not product defects, assertions not weakened): in TC-40-DB-01/API-01/API-02 the UPDATE targeted the first column, a `GENERATED ALWAYS` identity key (PostgreSQL error 428C9 before any privilege check), and Data API filters used `=eq.0` on uuid keys (22P02). Fixed to update the last column and filter with `is.null`; TC-42-ALL-03 had the same identity-column error. Retest: every statement is now `PRIV_DENIED`.

## 2. Effective roles and architecture
- Test harness connection `postgres` (BYPASSRLS, trusted backend equivalent); `SET LOCAL ROLE anon|authenticated|service_role` works (all negative SQL checks run in transactions that are always rolled back, one savepoint per statement).
- Data API: anon key; real JWTs of three synthetic accounts (student, lecturer, admin) which all map to the **single database role `authenticated`**: application RBAC lives in the four backends; it is not a database control. Trusted identity: service key (what the backends use through supabase-js) and the backend `pg` pool.
- Layers kept apart: SQL permission denial (42501 "permission denied"), RLS denial (42501 "row-level security" or zero rows), other errors (counted as non-compliant, never as denial).

## 3. Results
| ID | Result | Evidence | Summary |
|---|---|---|---|
| TC-40-ALL-01 | PASS | catalog | No write privilege for anon/authenticated/PUBLIC on any application table or view; service_role holds all |
| **TC-40-ALL-02** | **FAIL** | catalog + live SQL | `schema_migrations` and all 14 identity sequences carry untrusted grants (F-G05-01) |
| TC-40-DB-01 | PASS | live SQL | 122 INSERT/UPDATE/DELETE statements as anon and authenticated: all 42501 permission denied; state and synthetic rows unchanged |
| TC-40-API-01 | PASS | live Data API | 59 anon write requests: all 401/42501; state unchanged |
| TC-40-API-02 | PASS | live Data API | 177 requests as student/lecturer/admin plus profiles role-escalation, own-row and user_roles attempts: all denied; auth metadata and tables unchanged |
| TC-40-API-03 | PASS | live Data API | `schema_migrations`: INSERT refused by RLS, UPDATE/DELETE 0 rows, SELECT 0 rows although the table holds 4 |
| TC-40-POS-01 | PASS | live | service_role and the backend pool create/update/delete a synthetic course, so denials are not caused by invalid fixtures |
| TC-41-ALL-01 | PASS | catalog | 6 routines: 4 RPCs (session check, OTP issue/verify, lock query), 1 trigger function, 1 event-trigger function; none unexpected |
| TC-41-ALL-02 | PASS | catalog | Effective EXECUTE (explicit, PUBLIC, inherited): only service_role on every RPC |
| TC-41-ALL-03 | PASS | catalog + body review | All owned by postgres; observation I-G05-1 below |
| TC-41-DB-01 | PASS | live SQL | each RPC as anon/authenticated: 42501 before the body runs; OTP/session tables unchanged |
| TC-41-API-01 | PASS | live Data API | each RPC via anon and 3 JWTs: 401/42501; no state change |
| TC-41-POS-01 | PASS | live Data API | service_role: lock query 0, unknown session false, issue true, verify true (synthetic session; rows removed) |
| TC-41-TRG-01 | PASS | live SQL + API | trigger/event-trigger functions have PUBLIC EXECUTE but direct calls are rejected by PostgreSQL (0A000) or not exposed; nothing executed |
| TC-41-OTP-01 | PASS | catalog vs production snapshot | Group 02 remediation represented (lockout table with RLS and no untrusted grants, lockout-aware issue/verify, `email_otp_lock_seconds` service-only); absent from the archived production snapshot, **not claimed deployed** |
| TC-42-ALL-01 | PASS | catalog | 19 ordinary tables all RLS-enabled, 0 policies (default deny), FORCE off (owner/BYPASSRLS roles trusted by design); `profiles` reported as a view, no RLS flag claimed |
| **TC-42-ALL-02** | **FAIL** | catalog | Same root cause as TC-40-ALL-02: 15 of 34 objects (schema_migrations + 14 sequences) carry untrusted privileges |
| TC-42-ALL-03 | PASS | live SQL (rolled back) | With a transient GRANT inside a rolled-back transaction, anon/authenticated see 0 rows and INSERT is refused by RLS on all 18 application tables (14 hold rows, so zero visibility is meaningful); no grant persisted |
| TC-42-API-01 | PASS | live Data API | anon: every table and `profiles` 401/42501 (privilege layer); `schema_migrations` 200 with 0 rows (RLS) |
| TC-42-API-02 | PASS | live Data API | same for student, lecturer, admin |
| TC-42-PROF-01 | PASS | catalog + live | `profiles`: owner postgres, security_invoker off, no untrusted privileges, anon/authenticated denied (SQL and Data API), service_role reads it |
| TC-42-SCH-01 | PASS | catalog + live SQL | CREATE TABLE/FUNCTION in `public` and SELECT on `auth.users` denied for anon and authenticated |
| TC-42-PAR-01 | PASS | catalog vs production snapshot | Every difference classified; default privileges and (empty) policies identical to the snapshot |

Coverage: live SQL 5, live Data API 8, live both 3 (positive controls, PROF-01, TRG-01), catalog inspection 11 (several combine catalog with a live check). Where requests were stopped by missing grants, the report says the privilege layer acted; independent RLS enforcement is claimed only for `schema_migrations` (first barrier) and TC-42-ALL-03 (transient grants).

## 4. Findings
**F-G05-01 (Low, configuration deviation, NOT fixed, awaiting your approval): default privileges leave `schema_migrations` and all 14 identity sequences granted to anon and authenticated.**
- Cause: Supabase default privileges for objects created by `postgres` in `public` grant ALL to anon/authenticated/service_role. The 18 application tables were explicitly revoked (earlier hardening); the migration-runner table and the sequences were not. Default privileges equal the archived production snapshot.
- Evidence: TC-40-ALL-02, TC-42-ALL-02. Live SQL as anon/authenticated on `schema_migrations`: INSERT refused by RLS, UPDATE/DELETE 0 rows, **TRUNCATE succeeds** (RLS does not apply to TRUNCATE; rolled back, table verified unchanged). Sequences: catalog only, not advanced (`nextval` is not transactional).
- Impact: **no unauthorized access was demonstrated through any application or Data API interface.** PostgREST has no TRUNCATE and does not expose nextval/setval; the SQL-level TRUNCATE needs a direct session as those roles, which untrusted users do not have. It is a defence-in-depth gap: RLS (on, no policy) is the only barrier on the migration table, and a new table or function created later inherits the same grants. Production: the snapshot has no `schema_migrations` and does not list sequences, so production exposure is unknown.
- Minimal proposed remediation (test project first, your approval needed): `REVOKE ALL ON public.schema_migrations FROM anon, authenticated;` and `REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;` Optional hardening: `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES/SEQUENCES/FUNCTIONS FROM anon, authenticated;` (a design decision; would also stop future objects inheriting grants). No application code change is needed. Retest would be TC-40-ALL-02, TC-42-ALL-02 plus positive controls TC-40-POS-01 and TC-41-POS-01.

**Observation I-G05-1 (Info, no exploit path, same as production snapshot):** `handle_profile_update` is SECURITY DEFINER without a pinned `search_path`. It is a trigger function (no direct caller), `public` allows no CREATE for untrusted roles, and its body uses only schema-qualified relations. Hardening (`SET search_path`) can be proposed if wanted.
Other observations: PUBLIC holds EXECUTE on the two trigger-only routines and TEMPORARY on the database (defaults; proven not callable / only relevant to direct SQL sessions); `profiles` runs with owner rights, so its empty privileges are what protect `auth.users` data (`security_invoker` would add depth).

## 5. S4 and outstanding limitations
S4 test-only constraints (unique `storage_key`, `submissions_grading_consistency`, RESTRICT foreign keys) were not used as evidence of any control; no Group 05 scenario depends on them, so none is BLOCKED. Outstanding historical limitations, not retested: real expired JWT, real reset e-mail, real OTP e-mail delivery, S4 drift (Group 03), FIX-08 persistent rate limiting (Group 07). Nothing here asserts anything about production beyond the archived metadata.

## 6. Cleanup, redaction, commands
- Cleanup (run 192457): no G05 semesters/courses/OTP rows left, seeded fixtures intact (11 users, 5 courses, 14 enrollments, `schema_migrations` 4 rows), anon/authenticated grants on application tables 0, lecturer sign-in 200. Redaction scan: 2212 files, 0 findings. No credentials, tokens, OTPs or function bodies with secrets were stored (function bodies are only reviewed in memory).
- `node shared/config/gen-scenarios-05.mjs` | `node shared/reporting/run.mjs --group 05` | targeted: `--group 05 --only TC-40-ALL-02,TC-42-ALL-02,...` | `node 04-file-security/scan-evidence.mjs 05-database-security/evidence 08-final-report`
- Evidence: `05-database-security/evidence/` (per-run raw logs, `catalog-inventory.json`, normalized runs); coverage matrix updated (TC-40 FAIL, TC-41 PASS, TC-42 FAIL).

Group 06 has **not** been started.

## 7. Production read-only verification BEFORE remediation (requested after the report; 2026-12-04 19:49 UTC)
Method: `05-database-security/production-readonly-check.mjs`: connection with `default_transaction_read_only=on`, every query inside `BEGIN READ ONLY` (confirmed `transaction_read_only = on`), catalog metadata only (pg_class, pg_proc, pg_default_acl, `has_*_privilege`). No TRUNCATE/INSERT/UPDATE/DELETE/GRANT/REVOKE, no application rows, no function bodies stored, no credential printed; the script refuses the test project. Evidence: `05-database-security/evidence/production-before-remediation.json`. Nothing in production or the application was changed.

| Check | Production | Test project | Verdict |
|---|---|---|---|
| `schema_migrations` | **does not exist** (so no anon/authenticated grants, no TRUNCATE exposure) | exists, full grants incl. TRUNCATE | **Production PASS.** The table is a test-project artefact of the migration runner; discrepancy recorded separately (test only) |
| Tables and views (18 incl. `profiles`) | no privilege for anon, authenticated or PUBLIC; RLS on all tables | same | **Production PASS** |
| Identity sequences | **all 14 grant USAGE, SELECT, UPDATE to anon and authenticated** | same (14 of 14) | **Production FAIL (Low configuration weakness)** |
| Default privileges in `public` | identical to the test project and the archived snapshot (ALL to anon/authenticated/service_role for future tables, sequences, functions) | identical | Same hazard for future objects; no existing object affected except the sequences |
| `handle_profile_update` | SECURITY DEFINER, `search_path` **not set**, PUBLIC EXECUTE, trigger-only | same | Info (I-G05-1) confirmed in production; unchanged risk assessment |

**What this means.** The test finding is only partly a production issue. The `schema_migrations`/TRUNCATE part does not exist in production. The sequence grants **do** exist in production: a role holding USAGE/UPDATE can call `nextval`/`setval`, which would burn or reset identity values (possible duplicate-key errors or denial of inserts). It is not reachable through the Data API (PostgREST does not expose sequence functions) and no exploitation was attempted or demonstrated; it needs a direct SQL session as anon/authenticated.

**Change that would be needed in production (NOT applied; needs your approval):**
```sql
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
```
`service_role` and `postgres` keep their grants, and the backends use `service_role` (Data API) or the owner connection, so they are unaffected. Optional hardening for future objects (separate decision): `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;` (the same for TABLES and FUNCTIONS). For the test project the matching fix is the same sequence statement plus `REVOKE ALL ON public.schema_migrations FROM anon, authenticated;`. Rollback for either is the corresponding GRANT. No search_path change is proposed for `handle_profile_update`.

## 8. Production remediation and verification (PRODUCTION, read-only)
**Original finding.** F-G05-01: default privileges give anon and authenticated USAGE/SELECT/UPDATE on identity sequences. Production: all 14 sequences exposed (verified 19:49 UTC, `evidence/production-before-remediation.json`). `schema_migrations` does not exist in production (test-environment artefact only).
**Root cause.** Supabase default privileges for objects created by `postgres` in `public` grant ALL to anon/authenticated/service_role; the application tables had been revoked explicitly, the sequences had not.
**SQL remediation (executed manually by the project owner in the production SQL editor; I executed nothing in production):**
```sql
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
```
**Verification** (`05-database-security/production-verify-remediation.mjs`, read-only transaction, run `RUN-20261204T195948Z-G05`, 2026-12-04 19:59 UTC, evidence `production-after-remediation.json` + per-scenario files):
| Production scenario | Result | Evidence |
|---|---|---|
| TC-40-PROD-01 sequences protected | **PASS** | 14 of 14 sequences: USAGE/SELECT/UPDATE revoked from anon, authenticated and PUBLIC (before: 14 exposed, now 0) |
| TC-40-PROD-02 trusted identities and nothing else changed | **PASS** | `postgres` and `service_role` keep USAGE/SELECT/UPDATE on all 14 sequences and SELECT/INSERT/UPDATE/DELETE on all 18 tables; function ACLs and search_path, relation set and default privileges identical to the pre-remediation inspection |
| TC-42-PROD-01 production privilege picture | **PASS** | 0 untrusted privileges on 18 tables/views; RLS on every table; `schema_migrations` absent |
**Application compatibility.** The backends reach the database only as `postgres` (owner connection) or `service_role` (service key); both retain every privilege they need, including `nextval` for identity inserts, and the frontends use the anon key for authentication only. No application code change is necessary. This conclusion rests on permission metadata: by design no production record was created and no destructive test was run, so an end-to-end write was not exercised in production.
**Unchanged by decision (informational, not defects shown):** default privileges for future objects (a new table/sequence/function would again inherit broad grants unless revoked), and `handle_profile_update` without a pinned search_path (trigger-only, schema-qualified body).

**Test environment (actual results preserved, NOT converted to PASS):** TC-40-ALL-02 and TC-42-ALL-02 remain FAIL in `RUN-20261204T192230Z-G05` because the isolated test database still has the default grants on `schema_migrations` and its 14 sequences. The test database has not been changed (awaiting your approval); a production fix does not alter those isolated results. If you approve the test-side REVOKE, only those two scenarios plus TC-40-POS-01 and TC-41-POS-01 will be retested.

**Final counts.** Test environment: 21 PASS, 2 FAIL, 0 BLOCKED (plus 5 preflight PASS). Production verification: 3 PASS, 0 FAIL, 0 BLOCKED. Overall records: 24 PASS, 2 FAIL (both test-environment configuration), 0 BLOCKED, 0 SKIPPED, 0 N/A.
**Security conclusion.** CampusCore production is correctly protected for everything this group examined: no untrusted privilege on tables, views, sequences or the RPC surface (the RPC/function ACLs were inspected before and are unchanged), RLS is on for all tables, and the only production weakness found (sequence grants) is remediated and verified. Remaining production items are informational (default privileges for future objects, unpinned search_path on a trigger function).
**Group 05 completion.** Complete for production. For the isolated test environment it is complete with one open, documented configuration finding (F-G05-01 test-side) that awaits approval; no further Group 05 testing is pending otherwise. Group 06 has **not** been started.
