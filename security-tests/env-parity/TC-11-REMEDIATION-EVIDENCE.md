# TC-11 remediation check: Supabase "Require current password when updating"

Scope: isolated TEST project only. Production untouched. No application code changed.
The setting is a Supabase Auth dashboard option, so enabling it needs no code change; this document checks it does not break the portals.

## Before / after (direct Auth call: `PUT /auth/v1/user` with the user's own session)
| Case | Before (setting OFF = production today) | After (setting ON) |
|---|---|---|
| New password, no `current_password` | 200 accepted | **400 `current_password_required`** |
| New password, wrong `current_password` | 200 accepted | **400 `current_password_invalid`** |
| New password, correct `current_password` | 200 accepted | 200 accepted |
| Scenario TC-11-API-01 | FAIL | **PASS** ("Auth rejected the change") |

Evidence kept: `env-parity/auth-probe-2-test-after-prod-config.json` (before), `env-parity/auth-probe-3-test-require-current-password-ON.json` (after),
`08-final-report/archive/run-2-before-native-current-password/` (full results + Group 01 evidence before), current run `RUN-20261204T114344Z-G01`.

## Workflows with the setting ON (all PASS, all four portals unless stated)
| Workflow | Scenario | API | Browser |
|---|---|---|---|
| Normal change, correct current password | TC-11-*-C1 | PASS x4 | n/a (UI covered by first-login form, same component) |
| Wrong current password rejected, password unchanged | TC-11-*-01 | PASS x4 | n/a |
| Mandatory first-login change (428 on protected routes, change with temporary password, flag cleared) | TC-11-*-02 / UI-02 | PASS x4 | PASS Student, Lecturer, Lab Teacher; **Admin BLOCKED** (email-OTP gate) |
| Recovery link / administrative reset completes without a current password; link is single-use (replay 403) | TC-11-*-03 / UI-01 | PASS x4 | PASS x4 (Admin too: the reset page is public) |
| Direct Auth change without / with wrong current password rejected; correct current password works | TC-11-*-04, TC-11-API-01 | PASS x4 + API-01 | n/a |

Why nothing breaks: no frontend calls `supabase.auth.updateUser`. Every change goes to the portal backend (`POST /api/auth/password`), which verifies the current password itself
and then calls the **admin** API (`admin.updateUserById`); recovery sessions are exempt from the native check. Measured, not assumed (see rows above).

## Limits of this evidence
- "Administrative password reset": the Admin endpoint (`POST /api/users/:id/password-reset`) calls `resetPasswordForEmail`, is behind the Admin email-OTP gate and sends real email. I tested the recovery token it produces
  (`admin generate_link type=recovery`, no email) through each portal's backend and browser. The Admin endpoint itself is Group 02 territory.
- Admin-created accounts: `POST /api/users` (temporary password) is also OTP-gated; its Auth-level behaviour is in PASSWORD-POLICY-PROPOSAL.md.
- Secure password change (nonce/reauthentication) was left OFF, matching production; it was not evaluated.
- Remaining BLOCKED in Group 01: TC-09-ADM-04 and TC-11-ADM-UI-02 (Admin email OTP), TC-12-ALL-03 (real token expiry).

## Recommended production change (yours to make, dashboard only)
Turn on "Require current password when updating" in production after the same checks. Expected effect on users: none through the portals; direct Auth calls without the current password stop working.
