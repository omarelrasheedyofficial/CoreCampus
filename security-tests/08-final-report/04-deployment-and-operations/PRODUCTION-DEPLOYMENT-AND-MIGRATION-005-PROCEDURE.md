# Production deployment, rollback and migration 005 procedure (prepared, NOT performed)

Nothing in this document was executed. It needs the owner. Branch: `fix/release-reconcile-g01-g07` (local commits on top of `959f573`; see `GROUP-08-MORNING-HANDOVER.md` for the exact SHA).

## 1. What changes in production
- Backends of all four portals: error handler (no token/key text in logs, framework 4xx no longer 500), calendar-date validation, password-service validation, malformed multipart answered 400, PDF structure check (Student, Lecturer, Lab Teacher), `pdfjs-dist` 6.5.438 (advisory GHSA-hq66-cqwq-w95j), Admin OTP cumulative-failure cooldown (FIX-04), Admin identity error codes and user/section services; four frontends: change-password API alignment and the Admin new-user page.
- Unchanged: Redis limiter, client-IP source (`CLIENT_IP_SOURCE=x-real-ip` stays set on all four services).

## 2. Migration 005 (Admin database, FIX-04)
**File:** `admin-portal/database/migrations/005_otp_total_failed_attempts.sql`. **Effect:** creates `public.login_email_otp_lockout` (RLS on, grants only to `service_role`) and adds `email_otp_lock_seconds` and replaces `issue_email_otp` / `verify_email_otp` so at most 5 incorrect codes are accepted per user per rolling 15 minutes across resends and sessions. Signatures and return types are unchanged. The production snapshot of 2026-12-04 does not contain the table, so assume it is not applied.

**Prerequisites:** `public.login_email_otp` exists (it does). Take a note of the two current function definitions first:
```sql
select pg_get_functiondef('public.issue_email_otp(uuid,uuid,text)'::regprocedure);
select proname, pg_get_function_identity_arguments(oid) from pg_proc where proname in ('issue_email_otp','verify_email_otp');
```
Save the output (this is the rollback source; the repo also has `security-tests/fixes/fix04-rollback.sql`).

**Apply (Supabase SQL editor, production project, one execution):** paste the contents of the migration file and run.

**Verify (read-only):**
```sql
select to_regclass('public.login_email_otp_lockout');                       -- expect login_email_otp_lockout
select relrowsecurity from pg_class where oid = 'public.login_email_otp_lockout'::regclass;   -- expect true
select has_table_privilege('anon','public.login_email_otp_lockout','SELECT'), has_table_privilege('authenticated','public.login_email_otp_lockout','SELECT');  -- expect false,false
select proname from pg_proc where proname in ('issue_email_otp','verify_email_otp','email_otp_lock_seconds'); -- expect all three
```
Then a real Admin login with the correct code must still work (do it once as the owner).

**Rollback:** run `security-tests/fixes/fix04-rollback.sql` (restores the previous functions), then optionally `drop table public.login_email_otp_lockout;`.
**Order:** apply the migration BEFORE deploying the Admin backend. If it is applied late, the Admin code keeps working (it falls back to the old messages) but the cumulative lock is inactive.

## 3. Deployment order (one portal at a time)
1. Push is done by the assistant only after approval; otherwise `git push origin fix/release-reconcile-g01-g07`.
2. Railway: service > Settings > Source > branch `fix/release-reconcile-g01-g07` (Lab Teacher, Lecturer, Student, Admin in this order). Do not change variables.
3. After each deploy: startup log must show `[client-ip] source: X-Real-IP (CLIENT_IP_SOURCE=x-real-ip)`, `[rate-limit] Redis connected: shared rate-limit store active.`, PostgreSQL connected, healthcheck succeeded.
4. Smoke checks (read-only): `GET /api/health` returns 200 on each portal; Student/Lecturer/Lab Teacher: upload one small valid PDF through the normal UI (expected success) and, optionally, a renamed text file (expected "not a valid PDF", HTTP 400).
5. Send the four startup logs to the assistant for recording as production evidence.

## 4. Rollback
Railway > Deployments > previous deployment > Redeploy (the earlier deployment ids are in `ROLLOUT-STUDENT-LECTURER-LAB-959f573.md`: Admin 9d6520d5, Student 821e7ace, Lecturer 385474aa, Lab Teacher a341ea1b). Re-point the branch back to `fix/client-ip-trusted-proxies` if needed. Migration rollback as in section 2.

## 5. What this does not do
It does not merge into `main`, change Supabase settings, or touch Redis. The `pdfjs-dist` upgrade requires Node >= 22.13 on Railway (the same requirement as the previous version).
