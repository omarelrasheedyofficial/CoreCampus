# Group 00: setup and infrastructure

Scenarios SETUP-01..08 (see `shared/config/scenarios-00.json`) validate tooling only.

| ID | Check | Needs |
|---|---|---|
| SETUP-01..04, 07 | deps load, Vitest, Supertest vs synthetic fixture, guard, report statuses | nothing external |
| SETUP-05 | `SELECT 1` on isolated DB | `TEST_DATABASE_URL` that passes the guard; else BLOCKED |
| SETUP-06 | Playwright (installed Chromium 1255) vs loopback fixture | nothing external |
| SETUP-08 | isolated Auth/DB/Storage verified | dedicated test project; else BLOCKED |

## Manual steps to unblock live groups
1. Create a **new** disposable Supabase project (or local Supabase via Docker + Supabase CLI; neither Docker nor the CLI is installed here).
2. Apply `admin-portal/database/migrations/001-004` and the SQL objects missing from the repo (`check_session_activity`, `issue_email_otp`, `verify_email_otp`, `login_email_otp`, RLS policies/grants; see `PLAN_AND_TC04_GUIDE.md` F10).
3. Copy `.env.example` to `.env`, fill the `TEST_*` values, add the new host to `TEST_ALLOWED_HOSTS`.
4. Create synthetic Admin/Student/Lecturer/Lab Teacher users and course data there only.
5. `npm run security:setup`; SETUP-05 and SETUP-08 should become PASS.

Evidence: `evidence/isolation-report.json`, `evidence/normalized/`, `evidence/execution-logs/`, `evidence/screenshots/`.

## Test project status (provisioned 2026-12-04)
`npm run security:provision` (add `-- --dry-run` to only verify the target) applies repo migrations 001-004, creates 11 synthetic Auth users, seeds fake course data and creates two private PDF-only buckets, ONLY in the verified test project. Idempotent. The repo's own migrate/seed/setup-storage scripts load the portals' production .env and must never be used for testing.

Synthetic role accounts (credentials in git-ignored `.env`, `TEST_*_EMAIL` / `TEST_*_PASSWORD`): admin, lecturer, lab teacher, student. All four log in successfully.

**Known gap:** `check_session_activity`, `issue_email_otp`, `verify_email_otp` and the `login_email_otp` table exist in production but not in repo migrations, so they are absent in the test project. Portal backends pointed at it will fail session/OTP checks, which blocks live API cases (Admin OTP, Group 02) until the SQL is supplied or approved to be re-created.
