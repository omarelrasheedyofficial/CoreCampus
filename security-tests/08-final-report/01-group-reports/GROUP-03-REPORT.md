# Group 03 report: Input validation and business logic (TC-26, TC-27, TC-28, TC-29)

Final run: `RUN-20261204T173331Z-G03` — **82 PASS, 0 FAIL, 1 BLOCKED, 0 SKIPPED** (83 scenarios; the matrix stays at 35 categories). Before the approved S1/S2 test-schema sync the final run was `RUN-20261204T164030Z-G03` (80/0/3); it is kept.
All earlier runs are kept under `03-input-validation/evidence/{execution-logs,normalized}/` (7 Group 03 runs).
Nothing in production was contacted and nothing was deployed to Railway. The approved S1/S2 sync was applied to the **isolated test project only** (section 3).
Application code was changed **only** for the two approved defect fixes (section 5).

## 1. Preflight and schema-drift decisions
| ID | Result | Detail |
|---|---|---|
| PF-01 | PASS | DB, Auth/API, storage (buckets private), backend and browser all resolve to the one allowlisted test project; production `.env` files are never loaded |
| PF-02 | PASS | Drift confirmed from a fresh read-only snapshot against `env-parity/g03-drift.json`: columns changed 26, constraints prod-only 18 / test-only 27 / changed 20, indexes prod-only 5 / test-only 20 |
| PF-03 | PASS | Synthetic roles/resources, sign-ins and `G03-*` fixtures available |
| PF-04 | PASS | Admin OTP gate works without bypass (403 before verify, one mail captured by the loopback sink, code verifies) |
| PF-05 | PASS | Approved FIX-01/02/03/04/06/07 remediations present in the code under test (native current-password enforcement and OTP lockout functions untouched) |
| PF-06 | PASS | Application rules derived from source recorded with file hashes (`03-input-validation/evidence/config-under-test.json`) |

The S1/S2 synchronization was approved and **applied to the test project** after a dry run (`env-parity/apply-g03-sync.mjs`, logs `g03-sync-dryrun-log.json` / `g03-sync-apply-log.json`; proposal and rollback in `env-parity/g03-proposal/`; analysis in `env-parity/G03-DRIFT-REPORT.md`). The preflight now reads the post-sync state: S1 and S2 aligned, so those probes run live.

## 2. Results per category and portal (final run)
| Category | Admin | Student | Lecturer | Lab Teacher | Shared / all portals | Result |
|---|---|---|---|---|---|---|
| TC-26 reflected XSS | 4 PASS | 4 PASS | 4 PASS | 4 PASS | 1 PASS (source) | **PASS (17)** |
| TC-27 input validation | 8 PASS | 4 PASS | 6 PASS | 6 PASS | 2 PASS (DB-level, live after sync) | **PASS (26)** |
| TC-28 mass assignment | 5 PASS | 2 PASS | 5 PASS | 5 PASS | — | **PASS (17)** |
| TC-29 business rules | 5 PASS | 2 PASS | 4 PASS | 4 PASS | 1 PASS, 1 BLOCKED (S4) | PARTIAL (16 PASS, 1 BLOCKED) |
| Preflight | 6 PASS | | | | | PASS |

Evidence types (final run): live API+DB runtime 60, browser (Playwright) 12, preflight 6, DB-level probes 3 (live, rolled-back transactions), source inspection 1, static BLOCKED 1 (S4).
Browser tests ran against the real frontends and backends; the Admin tests include the real OTP step through the mail-capture sink. Frontend validation was never taken as backend proof: every TC-27/28/29 result is from direct API calls plus a before/after database check.

## 3. Schema synchronization (approved and applied to the test project) and the remaining BLOCKED scenario
**Applied:** S1 (16 varchar columns widened to the production sizes) and S2 (`lecture_sections.lecturer_staff_id` and `lab_sections.lab_teacher_staff_id` set NOT NULL). Method: verified-test-target guard, only the two ALTER forms accepted, NULL-staff guard (0 rows), dry run in a rolled-back transaction (18 columns would change), then one committed transaction. Production was not contacted.
**Before/after (read-only snapshots):** changed columns 26 → 8, as predicted. The 8 left are documented and unrelated to Group 03 assertions: audit_logs ×4 (log_id, event_type, entity_type, details), roles.role_id, user_roles.role_id, enrollments.status (S4), students.academic_year (S3). New test-only objects (login_email_otp_lockout, schema_migrations) are untouched, so the approved OTP lockout remediation is preserved; PF-05 and the Group 02 regression confirm it.
**Rollback:** `env-parity/g03-proposal/g03-sync-rollback.sql` (narrowing fails safely if a longer value exists; DROP NOT NULL on the two staff columns).

| Scenario | Before sync | After sync |
|---|---|---|
| TC-27-ALL-DB-01 (DB length limits, S1) | BLOCKED | **PASS** (live, rolled back: a value at the production column limit is accepted, one above it is rejected with SQLSTATE 22001) |
| TC-27-ALL-DB-02 (section without staff, S2) | BLOCKED | **PASS** (live, rolled back: a section with a teacher is accepted, a NULL teacher is rejected with SQLSTATE 23502) |
| TC-29-ALL-DB-02 (DB-level business-rule constraints, S4) | BLOCKED | **BLOCKED (kept, by design)** |

### S4 stays documented as a configuration difference (not synchronized)
The test project has stricter rules than the production snapshot: `enrollments_status_check` (+ default `'active'` vs production `'enrolled'`, varchar 20 vs 30), `assignments_assignment_type_check`, `assignments_type_section_check`, `submissions_grading_consistency`, `students_academic_year_check` (+ smallint vs varchar(50), S3), `users_full_name_check`, unique `course_materials_storage_key_key` and `submissions_storage_key_key`. A DB rejection on test says nothing about production, so TC-29-ALL-DB-02 is not run. Making the test project looser was rejected because it would remove checks. Hypothesis to verify read-only on production later: whether production holds rows those rules would reject.

### Which S4/drift items could affect Group 04 (files and storage)
- **Most relevant — `submissions_grading_consistency`:** on test, grade, grader and graded-at must be all set or all null. A file-submission or grading test that leaves a half-graded row would be rejected on test but accepted on production. Group 04 must not read a DB rejection here as production behaviour; assert at the API level.
- **`course_materials_storage_key_key` / `submissions_storage_key_key` (test-only unique storage keys):** a duplicate-key upload would collide on test and not on production. Use unique keys per synthetic upload and treat a collision as a test-only effect.
- **Production-only on these tables (not present on test):** `submissions_grade_range_check` and the equivalent unique/section rules exist under different names (`materials_single_section_check`, `submissions_student_assignment_unique`, `materials_lab_course_fk`, `materials_lecture_course_fk`). The test project has equivalent `*_one_section`/`*_unique` rules; a missing grade-range rule on the test side is covered by the application grade bounds (TC-27 grade tests passed).
- **Foreign keys:** `course_materials` and `submissions` FKs are `ON DELETE RESTRICT` on test and plain NO ACTION on production (same effect for deletes). Cleanup must delete submissions and materials before their assignments, staff and students.
- **Storage buckets match production:** both buckets `course-materials` and `student-submissions` are private, 10 MiB limit, PDF only, on test and production (compared from the snapshots). This is a good basis for the Group 04 upload tests.
- Not affecting Group 04: enrollment status, assignment type/section, academic year, full-name checks.

## 4. Findings versus hypotheses
**Confirmed product defects (fixed, section 5):** F-G03-01 (semester date with month 13 → HTTP 500), F-G03-02 (non-string `sectionName` → HTTP 500).
**Hypotheses (not findings, not fixed):**
- H-G03-1: the test database now mirrors production for lengths and section staff, but S4 constraint behaviour on production is unverified (needs a read-only production check, only with your approval).
- H-G03-2: ids sent as arrays (e.g. `semesterId: [id, 1]`) are coerced by `String()/Number()` in `requiredId()` rather than rejected; no security impact seen.
- H-G03-3: grade parsing is lenient (`"0x10"` is accepted as 16); within the 0–100 range check, so no bound is bypassed.
No blanket claim is made that injection or access-control flaws are absent: TC-26 shows the marker was never reflected or executed in the paths tested (4 portals, API + browser + source scan), nothing more.

## 5. Fixes (approved by you) and verification
| Defect | Root cause | Fix | File |
|---|---|---|---|
| F-G03-01 | `requiredDate` matched the YYYY-MM-DD pattern, then called `toISOString()` on an Invalid Date, which throws a RangeError (→ 500) | check the parsed date with `Number.isNaN(getTime())` before formatting; invalid dates now return 400 "must be a valid date (YYYY-MM-DD)" | `admin-portal/backend/src/utils/validation.js` |
| F-G03-02 | `body.sectionName?.trim()` threw a TypeError for a number/object/array | non-string `sectionName` now returns 400 "Section name must be text."; strings and omitted/null names behave as before | `admin-portal/backend/src/modules/sections/sections.service.js` |

Verification: TC-27-ADM-02 and TC-27-ADM-04 FAIL → PASS; the valid-input positive controls in the same tests pass (valid semester/section create still 201); Admin backend unit tests 8/8; full Group 03 rerun 80/0/3.

## 6. Regression comparison (latest valid runs after the fixes)
| Group | Baseline | After fixes | Run |
|---|---|---|---|
| 01 | 169 PASS / 0 FAIL / 2 BLOCKED | 169 / 0 / 2 | `RUN-20261204T162415Z-G01` |
| 02 | 38 PASS / 0 FAIL / 1 BLOCKED / 12 NOT APPLICABLE | 38 / 0 / 1 / 12 | `RUN-20261204T163038Z-G02` |
Both regression runs were executed after the application fixes. The Group 03 run that followed changed only a Group 03 test file, so no further Group 01/02 cycle was run. An earlier Group 01 run showed 2 TC-17 failures (Auth sign-in HTTP 429 after heavy back-to-back runs); it is preserved, and the rerun passed with no code change.

## 7. Failed and intermediate runs (preserved)
- Runs 1–2: TC-27-ADM-02/04 FAIL (the two real defects); run 1 also TC-26-ADM-UI-02 (HTTP 500 on test-data creation), run 2 TC-26-ADM-UI-02 (session-pooler limit of 15 reached).
- Post-sync run `RUN-20261204T171020Z-G03` (81/1/1): TC-27-ALL-DB-01/02 PASS live; TC-26-ADM-UI-02 FAIL = my test read a response body twice (test bug, fixed; the next run passed). Group 02 regression after the sync: `RUN-20261204T172407Z-G02` = 38/0/1/12 (baseline).
- Run after the fixes: TC-26-LEC-UI-02 FAIL (HTTP 401 on a just-issued token; transient session validation).
- Next run: all 12 browser tests BLOCKED because I introduced a syntax error in `tc26-ui.pw.spec.mjs` (test bug, fixed).
- Run 161112: TC-26-ADM-UI-02 FAIL on the pooler limit during a DB lookup; the test now takes the user id from the API's 201 response.
- Test-side mitigations (counted in the evidence, setup steps only, assertions never weakened): replay of a transient 5xx/401 on test-data creation, one page reload on the generic error page, bounded wait on the pooler limit. In the final run these counters were 0 in the browser file. The OTP lock left by an interrupted Group 02 run was cleared with Group 02's own cleanup (synthetic admin only).

## 8. Redaction and cleanup
- Redaction scan over `03-input-validation/evidence`, `08-final-report` and `env-parity`: 3204 files, **0 findings** (no tokens, passwords, OTP codes or keys).
- Cleanup (final run): leftover `G03-*` semesters/courses/users/auth users/submissions 0; seeded fixtures intact (11 users, 5 courses, 14 enrollments); synthetic OTP/lock/audit rows removed; admin sign-in still 200.

## 9. Still blocked or deferred (kept visible)
- Real expired JWT (TC-12-ALL-03), real reset e-mail (TC-11-ADM-X2), real OTP e-mail delivery (PF-07): need a real mailbox/provider and are unchanged.
- FIX-08 (persistent shared rate limiting) stays deferred to Group 07.
- Limitations: tests ran on the isolated test project, not production; production behaviour of the S4 differences is unverified; the shared test project causes transient errors (pooler limit, sign-in 429, brief 5xx/401) that the harness handles as above.

## 10. Commands
```
node env-parity/apply-g03-sync.mjs --apply   # S1+S2 on the test project (dry run first)
node shared/reporting/run.mjs --group 03          # final: RUN-20261204T173331Z-G03
node shared/reporting/run.mjs --group 01          # regression: RUN-20261204T162415Z-G01
node shared/reporting/run.mjs --group 02          # regression: RUN-20261204T163038Z-G02; after sync: RUN-20261204T172407Z-G02
node 03-input-validation/scan-evidence.mjs 03-input-validation/evidence 08-final-report
```
Group 04 has **not** been started.
