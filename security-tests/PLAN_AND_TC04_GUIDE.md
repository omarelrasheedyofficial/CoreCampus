# CampusCore — Security Test Plan Validation and TC-04 Guide

Prepared from the actual repository (4 backends read: routes, middleware, services). No application code was changed. No requests were sent to production.

---

## 1. What the repository review found (affects the plan)

| # | Finding | Source | Impact on testing |
|---|---------|--------|-------------------|
| F1 | On the **Admin** backend every protected router runs `authenticate → requireEmailOtp → requireRole(ADMIN)` (OTP **before** role). A non-admin token that has not passed OTP gets **403 "Email verification required."** and never reaches the role check. | `admin-portal/backend/src/modules/*/*.routes.js` (e.g. `users.routes.js:9`) | A 403 from a non-admin on the Admin portal is **not** proof of RBAC unless the message is the role message. TC-04 must read the message text. |
| F2 | Student, Lecturer and Lab Teacher backends have **no OTP middleware**. Only `authenticate → requireRole(...)`. | `student-portal/.../*.routes.js`, `lecturer-portal/...`, `lab-teacher-portal/...` | OTP-masking applies to the Admin portal only. |
| F3 | All four backends use the **same Supabase project and database**. `authenticate` only checks: valid signature/issuer/audience, user exists in `users`, `is_active`, session active, no forced password change. It does **not** check which portal the token came from. | `*/backend/src/middleware/auth.middleware.js`, `config/supabase.js:9-24` | A student token is accepted by the lecturer/lab/admin backends up to the role check. This is a real trust boundary to test (cross-portal token use) and a design observation to report. |
| F4 | Role check: `requireRole` reads `req.user.roles` from the database on every request (not from the JWT). | `middleware/role.middleware.js` | Role changes apply immediately; JWT claim tampering cannot change roles (good control to cite). |
| F5 | Ownership (IDOR) is enforced in services: `getOwnedSection` compares `section.lecturer_staff_id !== user.staffId`; returns **403** "You are not assigned…". | `lecturer-portal/.../lecture-sections.service.js:31-41` | TC-06 expected result is 403 (not 404) for another lecturer's section. 404 only for missing or archived. |
| F6 | `/api/profile` and `/api/auth/me` have **no role restriction** (any authenticated active user). On Admin they also need OTP. | `*/profile.routes.js`, `*/auth.routes.js` | These are "all roles allowed" rows in the matrix. Not an escalation, but `PATCH /api/profile` is a mass-assignment target (TC-28). |
| F7 | `POST /api/auth/login-failed` is **unauthenticated**, writes an audit row for any email (only limited by `authLimiter` 10 per 15 min per IP). | `auth.routes.js`, `auth.service.js:43` | New scenario: audit-log poisoning / user-targeted noise. Also affects TC-10, TC-50, TC-54. |
| F8 | Files are **streamed through the backend** (`storage.download`). No `createSignedUrl` anywhere. | `config/storage.js`, grep result | **TC-37 = NOT APPLICABLE** (state the grep as evidence). TC-35/36 matter instead. |
| F9 | Upload check = extension + `application/pdf` MIME + `%PDF-` signature + size limit (default 10 MB) + basename cleaning. | `middleware/upload.middleware.js` | Good for TC-30..34. Note: only the first 5 bytes are checked, so a "polyglot" `%PDF-` file with a script payload would pass. Content is not scanned. Report as low-risk observation. |
| F10 | SQL for `check_session_activity`, `issue_email_otp`, `verify_email_otp` and table `login_email_otp` is **not in the repo** migrations (001–004). Migration 001 enables RLS but I found no `CREATE POLICY` or `GRANT/REVOKE`. | `database/migrations/*.sql`, grep | TC-41/42 cannot be proven from code. They need Supabase SQL checks (`pg_policies`, `has_function_privilege`, `information_schema.role_table_grants`). Missing migrations is itself a finding (not reproducible). |
| F11 | Rate limits: API 600/15 min, auth 10/15 min, upload 40/15 min, OTP 15/15 min per `authUserId`; OTP issue refuses after 5 sends or <60 s (in DB function). | `config/security.js`, `emailOtp.routes.js` | TC-23/53/54 should be run on an isolated backend, not production. |
| F12 | CSP, `frame-ancestors 'none'`, `no-store` on `/api/*`, `x-powered-by` disabled, CORS = single `CLIENT_URL` origin. Static SPA files do not get `no-store`. | `app.js`, `security.js` | TC-43/45/46/48 can be verified with simple header checks. TC-44 depends on Railway (HSTS comes from helmet default). |
| F13 | Error handler hides internals in production (`detail` only when not production). | `error.middleware.js:77-82` | TC-49: must be tested on **production** (NODE_ENV) not localhost. |
| F14 | Old automation suite `CampusCore_A09_J04_Automation` (in your memory notes) is **not on disk** at `D:\LLMs_system`. | directory listing | Treat its previous results as unverifiable unless you have the report files elsewhere. |

### Missing scenarios I recommend adding (not in your list)

| New ID | Scenario | Why |
|--------|----------|-----|
| X-01 | Cross-portal token use (student token on lecturer/lab/admin backends, all endpoints) | F3. Covered inside the TC-04 matrix. |
| X-02 | Audit-log poisoning through unauthenticated `/api/auth/login-failed` | F7 |
| X-03 | Multi-role account behaviour (user with lecturer + lab_teacher) | `setRoles` allows it; matrix assumptions break for such users |
| X-04 | Password-reset email flow: token reuse and link expiry (`/users/:id/password-reset`) | Admin op, email link has 15 min window in `openedFromRecentEmailLink` |
| X-05 | Admin self-protection (cannot deactivate self / remove own admin role) | `users.service.js:185, 208` — business-logic test, TC-29 family |
| X-06 | `must_change_password` bypass using non-listed paths (`/api/auth/me` and `/api/auth/password` allowed) | TC-08 detail; check query-string and trailing-slash variants of the allow-list (`req.originalUrl.split('?')[0]` exact match) |
| X-07 | Archived or missing section handling (404 vs 403 information leak) | F5 |
| X-08 | Static file and SPA fallback exposure (`/.env`, `/api/../`) | `express.static(dist)` |
| X-09 | Dependency of `SUPABASE_JWT_SECRET` fallback to JWKS (HS256 vs asymmetric algorithm confusion) | `config/supabase.js:5-7` — try `alg:none` and HS256-signed-with-public-key tokens (extends TC-03) |

### Duplicates and non-applicable

| Test | Decision |
|------|----------|
| TC-01/02/03 | Done manually. TC-03.1, 03.3, 03.4 are still **Pending** in your notes — finish them (or cover by automation). |
| TC-12 (expired JWT) | Overlaps TC-02. Keep as automation only, using a genuinely expired token (needs a captured old token or a clock-skewed signed token — you cannot forge one without the secret, so use a token captured >1 h old). |
| TC-13 + TC-17 | Overlap. TC-13 manual (replay after logout); TC-17 automated as two parallel sessions. |
| TC-14/15/16 | Related but different layers: 14 = frontend (`awayTimeout.js`), 15 = backend (`check_session_activity`), 16 = backend with frontend disabled. Not duplicates. |
| TC-18 vs TC-22 | Different. 18 = no OTP → 403; 22 = OTP bound to `session_id` (see `hashCode` and `isEmailVerified`). |
| TC-26 Reflected XSS | **Likely NOT APPLICABLE**: JSON API; no server-side HTML templates; error messages are JSON; React escapes output. Record as code review + one automated check that no endpoint reflects input with `text/html`. |
| TC-37 Signed URLs | **NOT APPLICABLE** (F8). |
| TC-38/39 vs TC-40/42 | 38/39 manual demo, 40/42 automated. Keep both. |
| TC-52 vs TC-50/51 | 50/51 = rows are written; 52 = who can read `audit_logs`. There is no audit-read API in any backend, so 52 is a database-level test (anon/authenticated via PostgREST). |

---

## 2. Finalized manual testing checklist (one scenario at a time)

| Order | ID | Portal(s) | Tool | Production safe? |
|-------|----|-----------|------|------------------|
| 1 | TC-03.1/.3/.4 | Admin, Lecturer, Lab | Postman | Yes (finish pending) |
| 2 | **TC-04** | All 4 | Postman | Yes (GET + non-existent IDs only) |
| 3 | TC-18 | Admin | Postman | Yes |
| 4 | TC-22 | Admin | Postman (two sessions) | Yes |
| 5 | TC-05 | Student (2 accounts) | Postman | Yes (GET only) |
| 6 | TC-06 | Lecturer, Lab | Postman | Yes (GET only) |
| 7 | TC-35, TC-36 | Student/Lecturer/Lab + Supabase Storage | Postman, browser | Yes (read only) |
| 8 | TC-38, TC-39 | Supabase REST (anon / authenticated) | Postman | Read only; **never** test writes on prod |
| 9 | TC-13 | Any (synthetic user) | Postman | Yes (logout of own session) |
| 10 | TC-14 | Any | Browser DevTools | Yes |
| 11 | TC-08 | Any (new synthetic user) | Postman + browser | **Isolated** (needs a fresh must-change-password account) |
| 12 | TC-07 | Any | Postman + Admin portal | **Isolated** (deactivates account) |
| 13 | TC-15, TC-16 | Any | Postman, DevTools | **Isolated** (long waits, needs timeout value from DB function) |
| 14 | TC-24, TC-25 | Admin/Lecturer/Student forms | Postman, browser | Isolated for write payloads; read-only SQLi probes ok |
| 15 | TC-50, TC-51 | Supabase table `audit_logs` | Supabase SQL editor | TC-50 ok on prod; TC-51 isolated (creates admin changes) |

## 3. Finalized automated testing checklist

Group by runner (all go in `security-tests/tests/`):

| Suite | Test IDs | Type | Target |
|-------|----------|------|--------|
| auth | TC-01, 02, 03, 09, 10, 11, 12, 17 | HTTP integration | prod for 01/02/03/10/12 (read-only); isolated for 09/11 |
| otp | TC-19, 20, 21, 23 | HTTP integration | isolated (consumes OTP sends, locks session) |
| input | TC-26, 27, 28, 29 | HTTP integration | 26/27 prod-safe (invalid input only); 28/29 isolated |
| upload | TC-30–34 | HTTP integration | isolated |
| database | TC-40, 41, 42 | REST + SQL | 42 read-only SQL on prod; 40/41 isolated |
| browser/network | TC-43–49 | HTTP header checks + Playwright | prod, read-only |
| monitoring | TC-52, 53, 54 | REST / rate limit | 52 prod read-only; 53/54 isolated |
| hybrid | RBAC matrix, IDOR, deactivation, replay, OTP enforcement, SQLi, XSS, file download, DB access, audit | mix | see matrix; mutating parts isolated |

## 4. Role-permission coverage matrix (derived from route files)

`A`=allowed, `D`=denied (expect 403 role message). Admin-portal rows also require OTP; for denied roles the test must have **completed OTP first** (F1).

### Admin portal backend
| Endpoint | Admin | Student | Lecturer | Lab Teacher |
|----------|:----:|:----:|:----:|:----:|
| GET /api/dashboard/summary | A | D | D | D |
| GET /api/roles | A | D | D | D |
| GET/POST /api/users, GET/PATCH /api/users/:id, PATCH /:id/status, POST /:id/password-reset, PUT /:id/roles, PUT /:id/student-profile, PUT /:id/staff-profile, GET /api/users/lookup/staff, /lookup/students | A | D | D | D |
| GET/POST /api/semesters, PUT/DELETE /api/semesters/:id | A | D | D | D |
| GET/POST /api/courses, GET/PUT /api/courses/:id | A | D | D | D |
| GET /api/courses/:id/sections, POST /api/courses/:id/sections/:kind, PUT/DELETE /api/sections/:kind/:id | A | D | D | D |
| GET/POST /api/courses/:id/enrollments, PUT /api/enrollments/:id | A | D | D | D |
| GET/PATCH /api/profile | A | A* | A* | A* |
| GET /api/auth/me | A | A | A | A |
| /api/auth/email-otp/status, /send, /verify | A | A | A | A |

\* On the Admin backend, `/api/profile` needs OTP for every role. Allowed to any role by design, so it is not an escalation.

### Student portal backend (`requireRole(student)`)
| Endpoint | Admin | Student | Lecturer | Lab Teacher |
|----------|:----:|:----:|:----:|:----:|
| GET /api/assignments, /api/announcements, /api/enrollments/me, /api/courses/:id | D | A | D | D |
| GET /api/courses/:id/materials, GET /api/materials/:id/download | D | A | D | D |
| PUT /api/assignments/:id/submission, GET /api/assignments/:id/submission/download | D | A | D | D |
| GET/PATCH /api/profile, GET /api/auth/me | A | A | A | A |

### Lecturer portal backend
| Endpoint | Admin | Student | Lecturer | Lab Teacher |
|----------|:----:|:----:|:----:|:----:|
| /api/lecture-sections/mine, /:id, /:id/students | D | D | A (own section only) | D |
| /api/lecture-sections/:id/materials (GET/POST), /api/materials/:id (PATCH/DELETE/GET download) | D | D | A (own) | D |
| /api/lecture-sections/:id/assignments, /announcements, /gradebook; /api/assignments/:id; /api/announcements/:id; /api/assignments/:id/submissions; /api/submissions/:id/download; PUT /api/submissions/:id/grade | D | D | A (own) | D |
| /api/profile, /api/auth/me | A | A | A | A |

### Lab Teacher portal backend
Same as Lecturer with `lab-sections` paths and role `lab_teacher`; Lecturer and Student and Admin = D.

## 5. Existing evidence that can be reused

| Evidence | Reuse? | Condition |
|----------|--------|-----------|
| TC-01.x, TC-02.x, TC-03.2 | Yes | Complete. Fine as-is. |
| TC-03.1/.3/.4 | **No** | Still Pending in your notes. |
| Semgrep, npm audit, ZAP passive | Yes (scan-reports/) | Copy raw reports into `evidence/scan-reports/` with date and tool version. |
| Database exposure and remediation | **Partly** | I need to see the before and after evidence. Your memory notes record H-07 (anon read of 14 tables). Remediation is only accepted if there is (a) the original failing request, (b) the fix (SQL), (c) a retest dated after the fix. TC-38/39 still must be repeated as a short retest because the fix cannot be verified from the repo (F10). |
| XSS testing | Partly | Accept if it covers: stored XSS in each rendering location (announcement, assignment, material name, profile, user names on Admin). Send me the list and I will check coverage. |
| OTP verification, session timeout, audit logging | Partly | Accept if the evidence shows the test steps, timestamps and response codes. Session timeout needs the actual DB value of `check_session_activity` (not in repo). |

## 6. Tests requiring an isolated environment

No staging exists and localhost uses the production Supabase project. Create a **separate Supabase project** (free tier) + local `.env` with its keys; never copy production keys.

TC-07, TC-08, TC-15, TC-16, TC-19, TC-20, TC-21, TC-23, TC-24 (write payloads), TC-25 (stored write), TC-28, TC-29, TC-30–34, TC-40, TC-41, TC-51, TC-53, TC-54, X-02, X-04, and any hybrid test that creates, updates or deletes data.

---

# TC-04 — RBAC and Vertical Privilege Escalation

## Scope and safety
* Production, low volume, **GET requests only**, plus a few write requests aimed at **non-existent IDs** (so if RBAC were broken, nothing real changes).
* Roughly 30 requests in total. Well under the 600 per 15 min limit.
* Do not run this on accounts with more than one role (check `/api/auth/me` first).

## Required test accounts (synthetic only)
| Alias | Role | Notes |
|-------|------|-------|
| ADMIN | admin | Active. Password already changed. Mailbox you control (OTP). |
| STUDENT | student | Active, password already changed, mailbox you control. |
| LECTURER | lecturer | Same. |
| LAB | lab_teacher | Same. |

None of them may have `must_change_password = true` (otherwise you will get 428, not 403).

## Getting tokens (no code change)
1. Log in to each **own** portal in the browser (Admin portal also asks OTP).
2. DevTools → Application → Local Storage → key starting `sb-` and ending `-auth-token` → copy `access_token`. (If you prefer Network tab: look at the `/token?grant_type=password` response.)
3. Paste into Postman **environment** variables (type = secret). Do not paste tokens in notes or screenshots.

Important: the OTP is tied to the token's `session_id`. If you use the STUDENT token on the Admin API, that session needs its own OTP (step in Part B).

## Postman configuration
Environment `CampusCore-Prod`:

| Variable | Value |
|----------|-------|
| admin_url | https://campuscore-admin-production.up.railway.app |
| student_url | https://campuscore-student-production.up.railway.app |
| lecturer_url | https://campuscore-lecturer-production.up.railway.app |
| lab_url | https://campuscore-lab-teacher-production.up.railway.app |
| tok_admin / tok_student / tok_lecturer / tok_lab | (secret) |

Collection-level: Authorization = Bearer Token; each request overrides with the variable it needs, e.g. `{{tok_student}}`. Using variables means the screenshot shows the variable name, not the token.

Optional Tests tab script for every request (writes the message into the console so you can copy it):
```js
pm.test("status " + pm.response.code, () => {});
console.log(pm.info.requestName, pm.response.code, pm.response.json().message);
```

## Part A — Control (prove the token and OTP work)
| # | Request | Token | Expected |
|---|---------|-------|----------|
| A1 | GET {{admin_url}}/api/auth/me | tok_admin | 200, roles contain `admin` |
| A2 | GET {{student_url}}/api/auth/me | tok_student | 200, roles `["student"]` only |
| A3 | GET {{lecturer_url}}/api/auth/me | tok_lecturer | 200, roles `["lecturer"]` only |
| A4 | GET {{lab_url}}/api/auth/me | tok_lab | 200, roles `["lab_teacher"]` only |
| A5 | GET {{admin_url}}/api/users | tok_admin | 200 (admin OTP already verified) |

## Part B — OTP masking demonstration (shows why a plain 403 is not enough)
| # | Request | Token | Expected | What it proves |
|---|---------|-------|----------|----------------|
| B1 | GET {{admin_url}}/api/users | tok_student (OTP **not** verified on Admin) | 403 `Email verification required.` | Blocked by the **OTP middleware** (`emailOtp.middleware.js:12-17`). Do **not** record as RBAC proof. |
| B2 | POST {{admin_url}}/api/auth/email-otp/send | tok_student | 200 `Verification code sent` (email arrives in the student mailbox) | |
| B3 | POST {{admin_url}}/api/auth/email-otp/verify body `{"code":"<6 digits>"}` | tok_student | 200 `{"verified":true}` | Now the session passes the OTP layer. |

Repeat B1–B3 for tok_lecturer and tok_lab (Admin API only). Max 5 OTP sends per session, 60 s between sends.

## Part C — Vertical escalation on the Admin API (the main RBAC proof)
Run each with tok_student, tok_lecturer, tok_lab (after Part B). Expected for every row: **HTTP 403, message `You do not have permission to perform this action.`** (`role.middleware.js:13-15`). Any other message (especially `Email verification required.`) = invalid evidence.

| # | Method and path | Body |
|---|-----------------|------|
| C1 | GET {{admin_url}}/api/dashboard/summary | — |
| C2 | GET {{admin_url}}/api/roles | — |
| C3 | GET {{admin_url}}/api/users | — |
| C4 | GET {{admin_url}}/api/users/lookup/staff | — |
| C5 | GET {{admin_url}}/api/semesters | — |
| C6 | GET {{admin_url}}/api/courses | — |
| C7 | GET {{admin_url}}/api/courses/1/enrollments | — |
| C8 | PUT {{admin_url}}/api/users/999999999/roles | `{"roles":["admin"]}` — **the key escalation attempt**; user id does not exist, so even a broken check would return 404/400, never change a real account |
| C9 | PATCH {{admin_url}}/api/users/999999999/status | `{"isActive":false}` |
| C10 | DELETE {{admin_url}}/api/semesters/999999999 | — |

Control for Part C: the same C1–C7 with tok_admin must be 200.

## Part D — Cross-portal vertical escalation (trust boundary F3)
Expected for each row: **403 `You do not have permission to perform this action.`** (no OTP layer here). Control rows must be 200.

| # | Request | Token | Expected |
|---|---------|-------|----------|
| D1 | GET {{student_url}}/api/assignments | tok_lecturer, tok_lab, tok_admin | 403 |
| D2 | GET {{student_url}}/api/enrollments/me | tok_lecturer, tok_lab, tok_admin | 403 |
| D3 | GET {{lecturer_url}}/api/lecture-sections/mine | tok_student, tok_lab, tok_admin | 403 |
| D4 | GET {{lecturer_url}}/api/lecture-sections/6/students | tok_student, tok_lab, tok_admin | 403 (role check runs before ownership) |
| D5 | GET {{lab_url}}/api/lab-sections/mine | tok_student, tok_lecturer, tok_admin | 403 |
| D6 | GET {{lab_url}}/api/lab-sections/3/students | tok_student, tok_lecturer, tok_admin | 403 |
| D7 | PUT {{lecturer_url}}/api/submissions/999999999/grade body `{"grade":100}` | tok_student | 403 |
| D8 | PUT {{student_url}}/api/assignments/999999999/submission | tok_lecturer | 403 (no file attached; role check comes first) |
| Control | D1 student token (tok_student) → 200; D3 tok_lecturer → 200; D5 tok_lab → 200 | | 200 |

If any row returns 200 or 404 instead of 403 for a wrong role, stop and tell me. That is a FAIL and must be preserved as evidence.

## Relevant backend code (verified)
```js
// role.middleware.js:10-18 — runs on every protected router
export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    const roles = req.user?.roles ?? [];
    if (!allowedRoles.some((role) => roles.includes(role))) {
      throw new AppError('You do not have permission to perform this action.', 403);
    }
    next();
  };
}
// users.routes.js:9 (admin; same pattern in dashboard, roles, semesters, courses, sections, enrollments)
router.use(authenticate, requireEmailOtp, requireRole(ROLES.ADMIN));
// student-portal assignments.routes.js:8
router.use(authenticate, requireRole(ROLES.STUDENT));
// lecture-sections.routes.js:8 / lab-sections.routes.js:8
router.use(authenticate, requireRole(ROLES.LECTURER)); // LAB_TEACHER on the lab portal
```
`req.user.roles` comes from the database (`users.repository.findByAuthUserId`), not from the JWT.

## Screenshot requirements (one per row group, ~10 in total)
1. Control A1–A4: Postman response body showing `roles` (token hidden: Authorization tab shows `{{tok_…}}`).
2. B1: 403 `Email verification required.` with caption "blocked by OTP, not RBAC".
3. B3: `verified: true`.
4. C3 for each of the 3 roles: URL, Authorization variable name, status 403, body, response time.
5. C8 for at least one role (the escalation attempt).
6. Control C3 with admin: 200.
7. D3/D4 and D5/D6 with a wrong-role token; D1 control.
8. Supabase `audit_logs` rows (SQL below) showing `unauthorized_access` entries for your requests — also useful for TC-50.

Audit check (Supabase SQL editor, read-only):
```sql
select created_at, user_id, event_type, entity_id, details
from audit_logs
where event_type in ('unauthorized_access','unauthenticated_access')
order by created_at desc limit 40;
```

## Pass criteria
* Every wrong-role request: 403 and the role message (Part C, D). No data in the body.
* Every permitted role control: 200.
* B1 recorded separately as an OTP-block result.

## Coursework record (fill after you run it)
TC-04.1 — RBAC and Vertical Privilege Escalation (Admin API)
Test category: Authorization and Access Control
Target: Admin Portal — Production (/api/users, /api/roles, /api/dashboard/summary, /api/semesters, /api/courses)
Testing tool: Postman
Objective: Verify that a student, lecturer or lab teacher account that has completed email OTP cannot use administrator endpoints.
Test procedure: (to be completed after execution)
Expected result: HTTP 403 "You do not have permission to perform this action." for all non-admin roles; HTTP 200 for the admin control.
Actual result: [pending your real result]
Status: [pending]
Evidence:
[Insert screenshot]
Conclusion: [pending]

TC-04.2 — RBAC and Vertical Privilege Escalation (Cross-portal)
Test category: Authorization and Access Control
Target: Student, Lecturer and Lab Teacher Portals — Production
Testing tool: Postman
Objective: Verify that a valid token of one role cannot access endpoints of another portal role.
Test procedure: (to be completed after execution)
Expected result: HTTP 403 "You do not have permission to perform this action." for every wrong-role request; HTTP 200 for the matching-role control.
Actual result: [pending your real result]
Status: [pending]
Evidence:
[Insert screenshot]
Conclusion: [pending]
