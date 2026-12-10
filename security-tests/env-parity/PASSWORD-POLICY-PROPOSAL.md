# Password policy mismatch: frontend vs backend vs Supabase Auth (investigation + proposal, no code changed)

## What each layer enforces
| Layer | Rule | Source |
|---|---|---|
| Frontend `passwordProblem()` (ChangePasswordForm, reset page) | 10-72 chars, lower, upper, digit. **No symbol** | `src/api/password.api.js` (identical in all 4 portals) |
| Frontend hint text | "At least 10 characters, with an upper-case letter, a lower-case letter and a digit." | `ChangePasswordForm.jsx` (identical) |
| Admin "New user" form | its own copy of the same rule, no symbol | `admin-portal/src/pages/users/NewUserPage.jsx` |
| Backend `requiredPassword()` | same, no symbol | `backend/src/utils/validation.js` (identical in all 4) |
| Supabase Auth (production, as reported) | min 10 + lower + upper + digit + **symbol** | dashboard |
| Seed script | only "at least 10 characters" | `database/seeds/seed.js`, README |

All four portals are byte-identical for the three policy files (hash-checked), so one fix applies everywhere.

## Measured consequences (test project with production's Auth settings)
| # | Situation | Result |
|---|---|---|
| 1 | Change password to `Abcdefgh12` (valid for portal, no symbol) | Frontend accepts, backend accepts, **Auth rejects**; user sees Auth's raw message: "Password should contain at least one character of each: abcdefghijklmnopqrstuvwxyz, ABCDEFGHIJKLMNOPQRSTUVWXYZ, 0123456789, !@#$%^&*()_+-=[]{};'\:"|<>?,./`~." (TC-09-*-03, TC-11-*-UI-01, evidence + screenshots) |
| 2 | Recovery/forgot-password page, same password | same raw message in the UI (TC-11-*-UI-01) |
| 3 | **Admin creates an account** with a policy-valid temporary password without a symbol | Auth answers **422 weak_password** (`policy-mismatch-probe.json`). `users.service.createUser` maps every `authStatus === 422` to **409 "An account with this email already exists in the authentication service."**, so the admin is told the account exists when the real cause is the password. Derived from code + the Auth response; the Admin endpoint is OTP-gated so it was not exercised end to end |
| 4 | First-login change with such a password | same as 1 |
| 5 | `SEED_DEFAULT_PASSWORD` of 10+ chars without symbol | seeding against a production-like Auth fails |

No security hole: Auth is the stricter layer and wins. The defects are usability and a misleading error (#3), plus the policy being defined in three places that have drifted.

## Proposed changes (not applied; need your approval)
Preferred direction: **make the application policy equal to Auth's, and surface Auth's rejection cleanly.**
1. **Add the symbol rule to the shared policy** in all four `validation.js`, all four `password.api.js`, the Admin `NewUserPage.jsx` copy and the hint text. Use the same symbol set Auth lists. Keep 10-72 length.
   - Alternative (weaker, not recommended): relax Auth to drop "symbol" in the dashboard. That lowers production security to fit the code.
2. **Fix the 422 mapping in Admin `createUser`**: distinguish `weak_password` (400, show a policy message) from `email_exists` (409). Check `err.code`/`error_code` instead of the status alone.
3. **Translate Auth's `weak_password` in `changePassword()`** (`password.service.js` already turns 422 into 400): return the portal's own sentence, not Auth's character-list string, and include the symbol requirement.
4. **Single source of truth**: one exported policy (regexes + message) per portal consumed by both form and backend, with a unit test that fails if frontend and backend disagree. The suite already has the boundary tests (TC-09-*-01/02) to extend with a symbol column.
5. **Seed/README**: require the same policy for `SEED_DEFAULT_PASSWORD`.
6. **Optional hardening to discuss separately**: leaked-password check (Pro plan) and "Secure password change". Not part of this fix.

## How I will verify once approved
Update TC-09-*-01/02 boundary sets (symbol column), re-run TC-09, TC-11 and the new TC-11-*-UI cases; add a test for the Admin create-user error mapping (needs the Group 02 OTP harness to go through the real endpoint, or a service-level test with a stubbed Auth response).
