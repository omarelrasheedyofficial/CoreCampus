# Test coverage summary (generated from results.json)

Generated: 2026-12-06T09:17:32.581Z. Source: `08-final-report/results.json` (4833 execution records, 567 distinct scenarios). **Rule: the latest record per scenario counts; every earlier record, including failures, stays in the run files and in results.json.** Counts below are computed by `08-final-report/scripts/gen-final-docs.mjs`, not typed.

## 1. Overall (latest result per scenario)

| All groups | Scenarios | PASS | FAIL | BLOCKED | SKIPPED | N/A |
|---|---:|---:|---:|---:|---:|---:|
| All | 567 | 536 | 2 | 9 | 0 | 20 |
| **Total** | **567** | **536** | **2** | **9** | **0** | **20** |

**Reconciliation with `results.json` / `report.html`.** The table above counts every latest record (567). The report summary (`summary_latest_per_scenario`) leaves out the 7 records whose scenario ID is not in the registry (6 PASS: five Group 00 setup checks and one Group 04 source inspection; 1 FAIL: the historical Group 03 runner-error record, a test-side defect), so it shows 560 registered scenarios: 530 PASS, 1 FAIL, 9 BLOCKED, 20 N/A. Both views are correct; they differ only by those 7 records.

## 2. By group

| Group | Scenarios | PASS | FAIL | BLOCKED | SKIPPED | N/A |
|---|---:|---:|---:|---:|---:|---:|
| G00 | 13 | 13 | 0 | 0 | 0 | 0 |
| G01 | 163 | 163 | 0 | 0 | 0 | 0 |
| G02 | 44 | 32 | 0 | 0 | 0 | 12 |
| G03 | 78 | 76 | 1 | 1 | 0 | 0 |
| G04 | 49 | 43 | 0 | 0 | 0 | 6 |
| G05 | 26 | 26 | 0 | 0 | 0 | 0 |
| G06 | 70 | 68 | 1 | 0 | 0 | 1 |
| G07 | 124 | 115 | 0 | 8 | 0 | 1 |
| **Total** | **567** | **536** | **2** | **9** | **0** | **20** |

Group 00 is the harness/provisioning validation (infrastructure, not control evidence).

## 3. By portal

| Portal | Scenarios | PASS | FAIL | BLOCKED | SKIPPED | N/A |
|---|---:|---:|---:|---:|---:|---:|
| Admin | 157 | 149 | 0 | 2 | 0 | 6 |
| All portals (production) | 11 | 9 | 1 | 1 | 0 | 0 |
| All portals / database / not portal-specific | 78 | 73 | 1 | 2 | 0 | 2 |
| Lab Teacher | 109 | 104 | 0 | 1 | 0 | 4 |
| Lecturer | 109 | 104 | 0 | 1 | 0 | 4 |
| Student | 103 | 97 | 0 | 2 | 0 | 4 |
| **Total** | **567** | **536** | **2** | **9** | **0** | **20** |

## 4. By testing method / evidence class

| Method | Scenarios | PASS | FAIL | BLOCKED | SKIPPED | N/A |
|---|---:|---:|---:|---:|---:|---:|
| Blocked (not executed) | 3 | 2 | 0 | 1 | 0 | 0 |
| Browser automation (Playwright) | 40 | 40 | 0 | 0 | 0 | 0 |
| Database security testing (catalog and role-scoped SQL) | 19 | 19 | 0 | 0 | 0 | 0 |
| Infrastructure validation (not evidence of control effectiveness) | 13 | 13 | 0 | 0 | 0 | 0 |
| Isolated integration testing (real backends, test project) | 390 | 387 | 1 | 1 | 0 | 1 |
| Preflight checks | 6 | 6 | 0 | 0 | 0 | 0 |
| Production verification (read-only) | 52 | 44 | 1 | 7 | 0 | 0 |
| Static code analysis / source inspection / unit-level | 44 | 25 | 0 | 0 | 0 | 19 |
| **Total** | **567** | **536** | **2** | **9** | **0** | **20** |

Production verification is read-only (GET/OPTIONS, catalog reads). Everything else ran against the isolated `campuscore-test` Supabase project and loopback backends. Unit-level and source-inspection results are not production verification.

## 5. Every scenario that is not PASS (latest record)

| Scenario | Outcome | Run | Note |
|---|---|---|---|
| TC-19-LAB-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-19-LEC-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-19-STU-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-20-LAB-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-20-LEC-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-20-STU-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-21-LAB-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-21-LEC-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-21-STU-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-23-LAB-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-23-LEC-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-23-STU-NA | NOT APPLICABLE | RUN-20261205T221235Z-G02 | no assertion executed |
| TC-29-ALL-DB-02 | BLOCKED | RUN-20261205T222314Z-G03 | Schema drift S4: the test project has stricter DB constraints than the production snapshot (enrollments_status_check, assignments_assignment_type_chec |
| TC-30-ADM-NA | NOT APPLICABLE | RUN-20261205T223932Z-G04 | no assertion executed |
| TC-31-ADM-NA | NOT APPLICABLE | RUN-20261205T223932Z-G04 | no assertion executed |
| TC-32-ADM-NA | NOT APPLICABLE | RUN-20261205T223932Z-G04 | no assertion executed |
| TC-33-ADM-NA | NOT APPLICABLE | RUN-20261205T223932Z-G04 | no assertion executed |
| TC-34-ADM-NA | NOT APPLICABLE | RUN-20261205T223932Z-G04 | no assertion executed |
| TC-37-ALL-01 | NOT APPLICABLE | RUN-20261205T223932Z-G04 | no assertion executed |
| TC-47-ALL-NA | NOT APPLICABLE | RUN-20261205T225227Z-G06 | no assertion executed |
| TC-49-PROD-ALL-01 | FAIL | RUN-20261204T203551Z-G06 | production verification found: {"ADM":["malformed percent-encoding: status 502"],"STU":["malformed percent-encoding: status 502"],"LEC":["malformed pe |
| TC-53-ADM-06 | NOT APPLICABLE | RUN-20261204T211301Z-G07 | no assertion executed |
| TC-53-PROD-ADM-02 | BLOCKED | RUN-20261205T203249Z-G07 | Verified from owner-supplied screenshots: Redis log line, 1 replica, healthcheck path /api/health, restart policy, deployed branch and deployment mess |
| TC-53-PROD-ADM-07 | BLOCKED | RUN-20261205T163608Z-G07 | No result produced. |
| TC-53-PROD-ALL-03 | BLOCKED | RUN-20261205T212748Z-G07 | Names, values and TTLs of the 100.64.0.1 keys are now captured, one per portal prefix: [{"key":"[REDACTED]","value":3,"ttl":27},{"key":"[REDACTED]","v |
| TC-53-PROD-LAB-02 | BLOCKED | RUN-20261205T203243Z-G07 | Verified from owner-supplied screenshots: Redis connected log, 1 replica, healthcheck path /api/health (retry window 5 min, succeeded), restart policy |
| TC-53-PROD-LEC-02 | BLOCKED | RUN-20261205T203253Z-G07 | Verified from owner-supplied screenshots: Redis connected log (after the benign "not ready at start; scripts will load on first use" warning), 1 repli |
| TC-53-PROD-STU-02 | BLOCKED | RUN-20261205T203251Z-G07 | Verified from owner-supplied screenshots: Redis connected log (preceded by the benign "not ready at start; scripts will load on first use" warning in  |
| TC-53-PROD-STU-07 | BLOCKED | RUN-20261205T163608Z-G07 | No result produced. |
| TC-54-ALL-SUP-02 | BLOCKED | RUN-20261204T211722Z-G07 | First attempt FAILED (preserved in RUN-20261204T211301Z-G07): for the existing synthetic account Supabase answered 400 email_address_invalid while the |
| UNREGISTERED:[runner-error] | FAIL | RUN-20261204T154634Z-G03 | SyntaxError: D:\LLMs_system\security-tests\03-input-validation\tests\tc26-ui.pw.spec.mjs: Unexpected token (214:0) |

## 6. History kept

- All execution records by outcome: SKIPPED 175, PASS 3791, BLOCKED 509, FAIL 205, NOT APPLICABLE 153.
- Scenarios that failed at least once: 133; of these 130 have a later PASS (fixed and retested or a test-side error corrected). The original FAIL records are still present in the run files under each group's `evidence/execution-logs` folder and in results.json.
- A record with the id `UNREGISTERED:[runner-error]` (Group 03) is a runner syntax error in a test file that was corrected afterwards (see GROUP-03-REPORT.md section 7); it is kept, not hidden.
