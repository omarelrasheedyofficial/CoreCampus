# Group 03 — schema drift review and proposed synchronisation

Status: **PROPOSAL ONLY. Nothing has been applied to any database.** Test project only; production is never touched.
Inputs (read-only): `production-snapshot.json` (metadata only, no rows), a fresh `test-project-snapshot-g03-before.json`, and the diff `g03-drift.json` produced by `g03-drift.mjs`.

## 1. Confirmed counts (from evidence, not from the approximate figures in the brief)

| Section | Production only | Test only | Changed |
|---|---|---|---|
| Columns | 0 | 6 (all in OTP-lockout / `schema_migrations`) | **26** |
| Constraints | 18 | 27 | 20 (all foreign-key ON DELETE rules) |
| Indexes | 5 | 20 | 0 |
| Functions | 0 | 1 (`email_otp_lock_seconds`) | 2 (`issue_email_otp`, `verify_email_otp` — FIX-04) |
| Relations | 0 | 2 (`login_email_otp_lockout`, `schema_migrations`) | 0 |
| Triggers / views / RLS policies | 0 / 0 / 0 | 0 / 0 / 0 | 0 |

The "40 constraint differences" in the brief is therefore 18 + 27 test-only/prod-only names plus 20 changed FK rules; most of the 45 one-sided names are the **same rule under a different name** (see 2.4).

## 2. Classification

### 2.1 Intentional remediation differences — keep, never "align"
`login_email_otp_lockout` (+ its PK), `email_otp_lock_seconds()`, the FIX-04 versions of `issue_email_otp` / `verify_email_otp` (migration 005), and `schema_migrations`. They are part of the approved Group 01/02 fixes. The proposal below does not touch them, and the Group 02 preflight PF-03 keeps checking them.

### 2.2 Differences that change what Group 03 can observe
| # | Difference (production → test) | Effect on Group 03 | Proposal |
|---|---|---|---|
| S1 | 16 length limits: titles 255→200, course code 50→20, section names 100→50, semester name 100→60, employee no. 50→30, university id 50→30, full name 255→150, role name 50→30, department/major 150→120, academic title 100→60, assignment type 30→10 | Only direct-database probes (bypassing the API) differ. API-level boundary tests are unaffected because the application's own limits (200 / 20 / 50 / 60 / 30 / 150 …) are at or below **both** schemas. | Widen the test columns to the production values (widening cannot fail or change data). **Recommended.** |
| S2 | `lecture_sections.lecturer_staff_id`, `lab_sections.lab_teacher_staff_id`: NOT NULL in production, nullable in test | A DB-level "section without staff" probe would be accepted by the test schema and rejected by production. | `SET NOT NULL` (guarded; fails if a NULL exists). **Recommended.** |
| S3 | `students.academic_year`: varchar(50) in production, smallint + `CHECK 1..7` in test | The API returns the number `3` on test and the string `"3"` on production. The application range 1–7 is enforced in code on both. | **Optional, not recommended**: converting would remove a stricter DB check. Instead, Group 03 tests tolerate both representations and record the difference as an observation. |
| S4 | Test-only stricter rules, missing in production: `enrollments_status_check` (+ default `'active'` vs production `'enrolled'`), `assignments_assignment_type_check`, `assignments_type_section_check`, `submissions_grading_consistency`, `students_academic_year_check`, `users_full_name_check`, `*_storage_key_key` | A DB-level rejection that passes on the test project says nothing about production. The application always sends `'active'`, so the `'enrolled'` default is never used by the code, but production would accept any status string and any assignment type. | **Do not relax the test schema.** Direct-DB probes that depend on these are registered **BLOCKED** ("test-schema-only, not representative of production") and listed as hypotheses to verify read-only on production later. |

### 2.3 Differences that do not affect Group 03
- `audit_logs`: `log_id` integer→bigint, `details` text→jsonb, `event_type`/`entity_type` 100→60. Group 03 does not assert on audit payload types; event names are short.
- `roles.role_id`, `user_roles.role_id` integer→smallint.
- 20 changed FKs: production has the default NO ACTION, the test project has `ON DELETE RESTRICT` (and `CASCADE` on `user_roles.user_id`). No Group 03 request deletes users, staff, students or courses; the only deletes are API-level (assignment, announcement, material, section, semester), which are guarded in code. Cleanup deletes only synthetic rows in child-first order.

### 2.4 Same rule, different name (equivalent — no action)
`announcements/assignments/course_materials *_single_section_check` ≡ `*_one_section`; `courses_semester_code_unique` ≡ `courses_code_per_semester_unique`; `*_course_name_unique` ≡ `*_name_unique`; `submissions_student_assignment_unique (student_id, assignment_id)` ≡ `submissions_assignment_student_unique (assignment_id, student_id)`; `users_email_key` ≡ `users_email_unique`; `users_auth_user_id_fkey` ≡ `users_auth_user_fk`; the production `*_lecture_course_fk` / `*_lab_course_fk` composite FKs ≡ the test `*_lecture_section_fk` / `*_lab_section_fk`; `submissions_grade_range_check` ≡ `submissions_grade_check` (production explicitly allows NULL, the test one is NULL-tolerant by SQL semantics).

## 3. Decision requested

| Option | What happens | Consequence for Group 03 |
|---|---|---|
| **A (recommended)** | Approve S1 + S2 only. | DB-level length and section-staff probes become representative of production. S3/S4 stay as documented test-only differences. |
| B | Approve nothing. | All API-level scenarios run (they do not depend on the drift). DB-level probes (S1, S2, S3, S4) are BLOCKED. |
| C | Approve A and also S3. | Not recommended (removes a stricter DB check to mimic a looser production). |

Group 03 is built so that **API-level scenarios run now under either option**; the schema-dependent ones are registered BLOCKED with the reason and are re-evaluated only after an approved sync.

## 4. Files, dependencies, rollback, checks
- Proposal: `g03-proposal/g03-sync-proposal.sql`; rollback: `g03-proposal/g03-sync-rollback.sql` (one transaction each).
- Dependencies: none between S1 and S2; S1 does not touch indexes (all uniques/FKs keep working; widening a varchar needs no rewrite); S2 needs zero NULL staff rows (verified by the guard; the synthetic seed has none).
- Synthetic-data compatibility: every synthetic value is shorter than the old limits, so both directions apply cleanly; rollback narrowing fails safely if a longer value was inserted in the meantime.
- Before/after check: `node env-parity/snapshot.mjs <name>.json` then `node env-parity/g03-drift.mjs <name>.json`; expected change: changed columns 26 → 8 (the remaining ones are audit_logs ×4, role ids ×2, enrollments.status, students.academic_year) and the two nullability differences gone. The remediation objects must stay (functions 2 changed, relations 2 test-only).
- Not copied from production: rows, credentials, `.env` files.
