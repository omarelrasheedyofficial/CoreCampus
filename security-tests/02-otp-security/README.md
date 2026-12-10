# Group 02: Email OTP security (Admin portal)

Status: executed (see `evidence/normalized/` for the latest run and `../08-final-report/01-group-reports/GROUP-02-REPORT.md` for the report).
Scope: TC-19, TC-20, TC-21, TC-23 for the **Admin** portal only. Student, Lecturer and Lab Teacher are recorded as
**NOT APPLICABLE** (no OTP step; source-inspection evidence in `PF-08`). Nothing was added to those portals.

## What is exercised
Real Admin backend (`emailOtp.routes/service`, `emailOtp.middleware`, DB functions `issue_email_otp` / `verify_email_otp`,
table `login_email_otp`) against the isolated test project. No application code, production setting or deployment was touched.

## Mail capture (isolated, mock)
`shared/helpers/mail-sink.mjs` is a loopback HTTP sink held in the test process. The application sends its OTP e-mail through the
Resend HTTPS API with a hardcoded host; `shared/launch/egress-guard.mjs` answers exactly `https://api.resend.com/emails` with the
sink when `SECURITY_MAIL_SINK_URL` is set (same technique as the synthetic JWKS). All other provider hosts stay blocked.
This is **mock delivery**: it proves what the application hands to its provider, **not** that a real mailbox receives it
(registered as limitation `PF-07`, BLOCKED). Codes live in memory only and are registered with the redactor.

## Evidence classes (kept separate in the records)
- `runtime` real backend + real DB, mock delivery
- `controlled-time` the synthetic OTP row's `sent_at` / `expires_at` is moved in the test DB (helper `shift`, refuses rows this run did not create)
- `real-time` genuine waiting (5-minute expiry, 61-second resend gap), no manipulation
- `source-inspection` source scan, no server

## Files
- `preflight.mjs` PF-01..PF-06 (hard gate: PF-01..PF-05), `cleanup.mjs`
- `tests/otp-core.test.mjs` TC-19 + TC-21, `tests/otp-expiry.test.mjs` TC-20, `tests/otp-realtime.test.mjs` real-time waits,
  `tests/otp-limits.test.mjs` TC-23, `tests/otp-ui.pw.spec.mjs` browser checks, `tests/not-applicable.test.mjs`
- Shared: `shared/helpers/{mail-sink,admin-otp,otp-fixture,otp-ui}.mjs`, `shared/config/group02-scenarios.mjs`
- `evidence/config-under-test.json` application file hashes, FIX-01/02/03 presence, versions, OTP constants

## Run
```
node shared/reporting/run.mjs --group 02
```
Outstanding Group 01 Admin scenarios that need the OTP gate run with Group 01: `node shared/reporting/run.mjs --group 01`.
