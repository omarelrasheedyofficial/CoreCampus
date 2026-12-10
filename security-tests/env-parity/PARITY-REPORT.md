# Environment parity report (production -> isolated test project)

Production was only read through a SELECT-only catalog snapshot the user ran; nothing in production was modified. No data, credentials or keys were copied.

## Database (verified by env-parity/verify-parity.mjs: 0 mismatches)
Applied to the TEST project only (`parity-test-project.sql`, dry-run + single transaction, target allow-list verified):
- tables `session_activity`, `login_email_otp` (columns, constraints, index, RLS) as in production
- functions `check_session_activity`, `issue_email_otp`, `verify_email_otp`, `handle_profile_update` with production's exact definitions, owners, SECURITY DEFINER/search_path, EXECUTE grants
- view `public.profiles` + `trg_profiles_update`
- privileges: only postgres + service_role on every public relation (the test project had extra anon/authenticated default grants production does not have)
- already identical: event triggers (incl. ensure_rls / rls_auto_enable), storage buckets, extensions, zero policies

NOT reproduced (outside the tested controls, documented in DIFF): column lengths/types, FK delete rules, check constraints, extra indexes on business tables, `audit_logs.details` text-vs-jsonb. They do not affect Group 01 (it only counts `login_failed` rows). Align before Group 03.

## Auth settings (user-reported production values; verified behaviourally by auth-probe.mjs / session-probe*.mjs)
| Setting | Production | Test project (probe) |
|---|---|---|
| Email provider | ON | ON |
| Confirm email | OFF | OFF (mailer_autoconfirm true) |
| Min length / classes | 10, lower+upper+digit+symbol | enforced (7 rejected cases return weak_password) |
| Leaked-password check | OFF | not enforced |
| Secure password change / Require current password | OFF / OFF | not enforced (wrong/no current password accepted) |
| Sign-ups | ON | ON |
| Single session per user | OFF | multiple sessions allowed |
| Access token expiry | 3600 s | 3600 s (ES256) |
| Refresh-token rotation / reuse | ON / 10 s | reuse after 12 s refused (refresh_token_already_used); descendant revocation not observed |
| Time-box / inactivity (Auth) | 0 / 0 | not configured; app-level 1 h inactivity is check_session_activity |
Not independently verifiable from outside: reuse interval exactly 10 s, anonymous sign-ins OFF, manual linking OFF, rate limits, SMTP, hooks, MFA, URL config.

## Result
Group 01 retest: see 08-final-report/01-group-reports/comparison-group01-run1-vs-retest.md.
