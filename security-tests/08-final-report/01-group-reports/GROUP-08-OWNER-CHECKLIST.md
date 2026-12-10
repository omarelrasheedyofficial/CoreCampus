# Group 08: owner checklist (essential actions only)

Everything else in Group 08 was completed independently. Nothing was pushed, deployed or merged, and no production setting was touched.

## Action 1 (essential): approve and perform the release reconciliation deployment
**Why it is essential.** The code running in production is the release tree `ddc3c9d` + `959f573` (Redis limiter and the client-IP fix). The fixes made and verified in the isolated environment during Groups 01 to 06 are **not in that tree** (38 files differ; see `GROUP-08-REPORT.md` section 4). Production therefore still has, for example, the weaker error handler, no calendar-date validation, no malformed-multipart 400, no PDF structure check, the vulnerable `pdfjs-dist` 5.7.284, and, for Admin, the unlimited cumulative OTP guessing path (FIX-04 needs migration 005, which is absent from the production snapshot). Only you can deploy, run SQL on the production database, or approve pushing a branch. I cannot automate it (no Railway or production database access, and the restrictions forbid it without approval).

**What is ready.** Local branch `fix/release-reconcile-g01-g07` in `D:\CoreCampus-g07-candidate` (commits `ce40e98` reconcile, `a21d629` pdfjs-dist upgrade, on top of `959f573`). It is pushed to GitHub as the new branch `fix/release-reconcile-g01-g07` (HEAD `a21d6294f9f2ea9e5f3d977d3e4c0704fd856931`); no service tracks it, so nothing deployed.

**Steps, in order (one portal at a time, each takes a few minutes):**
1. Tell me to push the branch (or run `git push origin fix/release-reconcile-g01-g07` in `D:\CoreCampus-g07-candidate`).
2. **Admin database first:** run `admin-portal/database/migrations/005_otp_total_failed_attempts.sql` on the production database (SQL editor, one execution). It creates `login_email_otp_lockout` (RLS on, no access for anon/authenticated) and replaces two OTP functions. It requires `login_email_otp` to exist (it does in production). If the migration is not applied, the Admin code still works (it falls back to the old messages); the cumulative lock simply is not active.
3. Point each service at the branch in this order: Lab Teacher, Lecturer, Student, Admin. Keep `CLIENT_IP_SOURCE=x-real-ip` (already set on all four).
4. After each deployment, send the startup log. Expected: `[client-ip] source: X-Real-IP ...`, `[rate-limit] Redis connected`, PostgreSQL connected, healthcheck succeeded.
5. Optional smoke check I can evaluate: one `GET /api/health` per portal (200) and, for Admin, send me the result of `select to_regclass('public.login_email_otp_lockout')` (expected `login_email_otp_lockout`).

**Rollback.** Redeploy the previous deployment in Railway (Deployments > previous > Redeploy). For the migration: `security-tests/fixes/fix04-rollback.sql`.

**Expected evidence.** The four startup logs and the `to_regclass` output. I then record "release reconciled" for the portals. Until then the isolated-environment results are not production results.

## Not essential (decisions, not blockers)
Merge to `main`, the Supabase hardening recommendations, a test mailbox for `TC-54-ALL-SUP-02`, and the full commit SHAs are optional; they are listed in `GROUP-08-REPORT.md` section 7 and the Group 07 limitations register.

## Correction (2026-12-06)
An earlier version listed a second action (production database grants). That was wrong: production sequence grants were already revoked by the owner and verified read-only (TC-40-PROD-01/-02, TC-42-PROD-01, `RUN-20261204T195948Z-G05`), and `schema_migrations` does not exist in production. F-G05-01 is closed in production; only the isolated test project needed the fix, which is done. No database action remains except migration 005.
