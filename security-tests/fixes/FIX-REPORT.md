# FIX-01 / FIX-02 / FIX-03: implementation and verification report

Scope: application source of the four portals, test project only. Production Supabase untouched, nothing deployed.
Originals: `08-final-report/archive/original-app-files-pre-fix/` (19 files, SHA-256 `MANIFEST.json`). Applied by `fixes/apply-policy-fix.mjs`
(each edit asserted to match exactly once; BOM and line endings preserved; 84 lines added / 34 removed across 19 files).

## What changed
| Fix | Files | Change |
|---|---|---|
| FIX-01 policy consistency | all 4 portals: `backend/src/utils/validation.js`, `src/api/password.api.js`, `src/components/ChangePasswordForm.jsx`; Admin: `src/pages/users/NewUserPage.jsx` | Symbol required, using exactly the set Supabase Auth reports (`!@#$%^&*()_+-=[]{};':"\|<>?,./`~`; space and non-ASCII punctuation are not symbols). Validation messages and the hint text name the symbol requirement. No layout/CSS change: text only. Covers normal change, first-login change, recovery (same form component) and Admin account creation |
| FIX-02 Admin create-user | `admin-portal/backend/src/config/identity.js`, `.../users/users.service.js` | `identity.createAuthUser` exposes `authCode`. `createUser` now: `weak_password` -> 400 requirements message; `email_exists`/`user_already_exists` (or legacy "already" text without a code) -> 409 "already exists"; any other Auth 400/422 -> generic 400; other errors rethrown. Before: every 422 was reported as "already exists" |
| FIX-03 Supabase messages | all 4 `backend/src/modules/auth/password.service.js` (+ shared constant `PASSWORD_REQUIREMENTS_MESSAGE` in `validation.js`) | `weak_password` -> 400 requirements sentence; `same_password` -> 400 "different from your current one"; other 422 -> generic 400; 5xx stays a server error. Raw Supabase text is no longer returned. Operators get `console.warn` with `{code, status, reasons}` only (no message text, no password) |

## Tests added / changed (Vitest, Supertest, Playwright)
| Scenario | Kind | Covers |
|---|---|---|
| TC-09-*-01, -02 (updated) | Vitest | new boundary set incl. every Auth symbol, no-symbol, space, non-ASCII "symbols"; frontend == backend on all cases, all 4 portals |
| TC-09-*-05 (new, x4) | Vitest | hint text, frontend and backend messages name the symbol; frontend and backend symbol regex identical; equals Auth's set; Admin New user form logic identical |
| TC-09-*-06 (new, x4) | Vitest, real portal code, mocked Supabase | FIX-03 translations, no raw text, sanitised log, policy-invalid never reaches Supabase |
| TC-09-*-07 (new, x4) | Vitest, real Auth | portal's own supabase-js gets `weak_password` / 422 from the test project (the contract FIX-03 relies on) |
| TC-09-ADM-08 (new) | Vitest, mocked identity | FIX-02 mapping for all failure types |
| TC-09-ADM-09 (new) | Vitest, real Admin services + real Auth (DB stubbed) | weak password -> `weak_password`; email only in Auth -> 409 |
| TC-09-*-03 (updated) | Vitest + Supertest, live | no-symbol password: portal's own 400 symbol message, no raw Auth text |
| TC-09-*-04 (updated) | Playwright (3 portals) | hint visible; weak/no-symbol rejected in the browser, zero backend calls |
| TC-11-*-UI-01 (updated) | Playwright (4 portals) | recovery: no-symbol refused client-side with the portal message, then strong password saved |
| TC-11-*-UI-02 (updated) | Playwright (3 portals) | first-login form shows the symbol message, then completes |
Existing tests were not weakened; only the assertions that encoded the old policy/message were updated. Repo's own Admin backend tests: 8/8 pass.

## Results
See `08-final-report/01-group-reports/comparison-group01-before-after-fixes.md`. Before `RUN-20261204T114344Z-G01`: 148 PASS / 0 FAIL / 3 BLOCKED.
After `RUN-20261204T120204Z-G01`: **162 PASS / 0 FAIL / 4 BLOCKED**. 148 earlier PASS stay PASS (0 regressions), 14 new PASS, 1 new BLOCKED.

## Remaining BLOCKED (honest list)
- TC-09-ADM-04, TC-11-ADM-UI-02, TC-09-ADM-10: Admin portal email-OTP gate (code emailed via SMTP, stored only as HMAC; not bypassed). Needs the Group 02 OTP harness (approved mail sink).
  Admin New user form logic is covered at source/service level (TC-09-ADM-05/08/09) but not driven in a browser.
- TC-12-ALL-03: genuine expired Supabase token (3600 s lifetime, cannot be forged).

## Limits and notes
- `same_password` cannot be provoked against real Auth through the admin API (it accepts an unchanged password), so that branch is tested with mocked Supabase only. `weak_password` cannot be reached end to end through the aligned validators (by design); its mapping is tested with mocks plus the real Auth error shape (TC-09-*-07, TC-09-ADM-09).
- The supabase-js admin client does not expose Auth's `reasons` list, so the sanitised log shows it only when present.
- Not changed (not in the approved scope): seed script/README ("at least 10 characters"), prebuilt `dist/` folders of the portals (still contain the old text until rebuilt), Railway/production Supabase.
- Before deploying: rebuild frontends, and make sure production Auth requires the same symbol set (it does per your settings); enable "Require current password when updating" in production separately.
