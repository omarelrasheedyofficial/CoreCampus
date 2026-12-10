# Supabase Auth configuration review (owner-supplied screenshots, 2026-12-05; nothing modified)

Evidence: four dashboard screenshots (Authentication > Rate Limits, two; Sign In / Providers, two). The Attack Protection screenshot shows the project header `main` with the **PRODUCTION** badge, so the configuration is that of the production project; the other screenshots are cropped (no header), the owner is asked to confirm they come from the same project. All of this is **configuration evidence**: it does not show runtime enforcement, e-mail enumeration behaviour or that the setting is what the running project uses.

## 1. Recorded values
| Area | Value |
|---|---|
| Rate limits | e-mails 30/h; SMS 30/h (greyed); token refresh 150 per 5 min per IP; token verification 30 per 5 min per IP; sign-up and sign-in 30 per 5 min per IP (excludes anonymous); anonymous sign-ins 30/h per IP (greyed); Web3 30 per 5 min per IP (greyed); minimum interval per user 60 s (only with custom SMTP) |
| User signups | Allow new users to sign up **ON**; manual linking OFF; anonymous sign-ins OFF; **Confirm email OFF** |
| Providers | Email ENABLED; Phone, SAML 2.0, Web3 Wallet, Apple, Azure, Bitbucket, Discord, Facebook DISABLED (the list continues below the screenshot: the remaining providers were not seen) |
Recorded as: `TC-54-ALL-SUP-03` PASS (configuration evidence, `RUN-20261205T202117Z-G07`, rate-limit values); this sign-in section is documented here and in `env-parity/PARITY-REPORT.md` terms (it turns the user-reported "Sign-ups ON / Confirm email OFF / manual linking OFF / anonymous OFF" into screenshot-backed values). `TC-54-ALL-SUP-02` (recovery enumeration) **stays BLOCKED**: nothing here shows what the recovery or sign-up endpoints answer for existing and unknown addresses.

## 2. Review against account provisioning, RBAC and e-mail OTP (source: `admin-portal/backend/src`)
| Question | Finding (source) | Result |
|---|---|---|
| Does a self-registered Auth user get portal access? | `middleware/auth.middleware.js`: a valid token is not enough; `usersRepository.findByAuthUserId` must find a row in `users` (linked by `auth_user_id`), otherwise **403 "not registered in CampusCore"**; inactive users are refused. No frontend code calls `signUp`, `signInAnonymously` or `linkIdentity`. | No access through the application. |
| Can the caller choose the role? | Roles come from `user_roles` in the database, never from the token. `user_metadata` is not read. `app_metadata.must_change_password` is set only server-side (`config/identity.js`, `password.service.js`); a self-registered user cannot write `app_metadata`. | No role escalation by signing up. |
| Does the Data API give a self-registered user data? | Group 05: in the production catalog snapshot every public relation is granted only to `postgres` and `service_role`, RLS enabled, zero policies (the test project had extra `anon`/`authenticated` grants that production does not). A new `authenticated` JWT therefore reads nothing. | No data access (as recorded in Group 05; not re-tested here). |
| Is the e-mail trusted from the token? | `req.auth.trustedEmail = user.email` from the database, not from the token; the Admin e-mail-OTP flow proves mailbox ownership itself. | Open sign-up with unconfirmed e-mail does not bypass the OTP. |
| How are accounts provisioned? | Administrator creates the Auth user with the service role (`auth.admin.createUser`, `email_confirm: true`, `must_change_password`), then the `users` row. On `email_exists` the code answers **409** and does **not** link to the existing Auth user (`users.service.js:114-115`). | No pre-registration takeover (an attacker's account is never adopted). |

## 3. Remaining risks and limitations
1. **E-mail squatting (availability, medium-low).** With sign-up open and Confirm email OFF anyone holding the public anon key can create a confirmed Auth user for an e-mail address they do not own. If it is the address of a person the administrator is about to provision, `createUser` fails with 409 and the application has no way to remove the squatter (needs the Supabase dashboard). Not exploitable for access; it blocks provisioning and pollutes `auth.users`.
2. **Possible account enumeration through the sign-up endpoint (not tested).** With e-mail confirmation off the provider typically refuses a sign-up for an existing address; that would reveal registered e-mails. Not tested here (production is out of scope, and the test project would need a synthetic sign-up and cleanup). It is separate from `TC-54-ALL-SUP-02`.
3. **Bulk account creation.** Limited only by 30 sign-ups per 5 minutes per IP (360/h per IP, all clients behind the same address share it); there is no CAPTCHA setting in the screenshots. Anonymous sign-ins are off.
4. **Provider e-mail limit 30/h is project-wide.** It bounds password-reset e-mails for all users (a few resets could exhaust it for an hour): availability of recovery, not a confidentiality issue.
5. **Supabase limits are per IP and the browser talks to Supabase directly.** F-G07-03 does not affect them (Supabase sees the real client), but users behind one NAT share those limits.
6. **Not seen in the screenshots:** Secure email change, the rest of the provider list, CAPTCHA/Attack Protection, SMTP, hooks, MFA, URL configuration, password rules. They remain "user-reported" in `env-parity`.

## 4. Recommendation (owner decision; setting change not made)
Turn **Allow new users to sign up** OFF. CampusCore creates every account server-side with the service role, which is not affected by that switch; nothing in the frontends calls sign-up. Before doing it in production, confirm in the test project that administrator provisioning, e-mail OTP and password reset still work with sign-ups disabled, then retest sign-up (expect "signups not allowed"). Optional: enable CAPTCHA/Attack Protection.

## 5. Attack Protection (owner screenshot, production badge visible; nothing modified)
| Setting | Value |
|---|---|
| CAPTCHA protection | **Disabled** |
| Prevent use of leaked passwords | **Disabled** ("rejects known or easy to guess passwords on sign up or password change"; configured in the e-mail provider) |
Recorded in `TC-54-ALL-SUP-03` (new record `RUN-20261205T202409Z-G07`, supersedes the earlier PASS record, which stays in the history). Consistent with `env-parity/PARITY-REPORT.md` ("Leaked-password check OFF").

**Assessment against the requirements of this group (abuse prevention, authentication throttling):**
- *CAPTCHA off.* Sign-in, sign-up and recovery on Supabase are protected only by the per-IP limits of section 1 (30 per 5 min per IP; 360/h) and the project-wide 30 e-mails/h. Automated credential stuffing from many addresses (a botnet or rotating proxies) is limited per address only; there is no per-account lockout (Supabase does not lock accounts, and `TC-54-ALL-SUP-01` showed wrong attempts do not lock). The CampusCore `authLimiter` does not cover password sign-in because the browser signs in directly at Supabase (backend only receives `login-failed` reports). Residual risk: medium for password guessing against known student/staff e-mail addresses; mitigations in place: password policy (min 10, four classes, user-reported), per-IP provider throttle, admin-provisioned accounts with forced first-login change, audit trail of reported failures.
- *Leaked-password protection off.* A user (or the temporary-password change) may choose a password present in breach corpora; the composition rule alone does not exclude them. Residual risk: medium-low, amplified by CAPTCHA being off (guessing common passwords is cheaper).
- *Combined with open sign-up (section 3):* CAPTCHA off makes bulk sign-up bounded only by per-IP limits.

**Recommended improvements (owner decisions; none made):**
1. **Leaked-password protection ON.** No code change. Test first in the test project: administrator account creation with the generated temporary password (`createAuthUser`) and the password-change route (`weak_password` is already handled by `err.authCode`), then enable in production. Note: if the feature is not available on the current plan the toggle opens the e-mail-provider page.
2. **CAPTCHA ON, but only together with frontend support.** Supabase then requires a `captchaToken` on sign-in, sign-up and recovery calls; the four frontends do not send one, so switching it on **without code changes would break every sign-in**. It needs a provider (hCaptcha/Turnstile), frontend changes in four portals and a test project run first. Treat as a planned change, not a quick setting.
3. **Disable open sign-up** (section 4), which removes the bulk-sign-up and squatting risks without any code change.
4. Keep the backend limits; consider server-side lockout or alerting on repeated `login-failed` reports per account (the data exists in `audit_logs`).
Limitations: the screenshots show configuration, not behaviour; none of the controls was exercised.
