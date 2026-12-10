# Group 06 report: Browser and network security (TC-43 CORS, TC-44 HTTPS/HSTS, TC-45 CSP, TC-46 Clickjacking, TC-47 CSRF, TC-48 Sensitive caching, TC-49 Error disclosure)

Two environments are reported separately. **Isolated test environment** (real backends of all four portals in `NODE_ENV=production` against the `campuscore-test` project, plus Chromium): **62 PASS** (5 preflight, 57 security scenarios), **0 FAIL, 0 BLOCKED, 0 SKIPPED** and **1 NOT APPLICABLE** (TC-47-ALL-NA, no cookies exist). **PRODUCTION, read-only** (GET/OPTIONS only, 64 requests, no token, no credentials): **6 PASS, 1 FAIL** (TC-49-PROD-ALL-01, cause: Railway edge, finding F-G06-02).
Categories: TC-43 PASS, TC-44 PASS, TC-45 PASS, TC-46 PASS, TC-47 PASS, TC-48 PASS, **TC-49 PASS in test / FAIL in production (platform edge)**.
One real application defect was found and fixed in source (F-G06-01, all four portals, **not deployed**). Production, Railway and the production database were not modified. Groups 01-05 were not rerun.

## 1. Runs (IDs and dates preserved)
| Run ID | UTC | Scope | Result |
|---|---|---|---|
| `RUN-20261204T201832Z-G06` | 20:18 | first full run | 35 PASS, 13 FAIL, 15 SKIPPED, 6 BLOCKED. **All failures were test-side** (see below). Kept as history. |
| `RUN-20261204T202612Z-G06` | 20:26 | targeted retest `--only` (failed + never executed) | 11 PASS, 8 FAIL (harness, below) |
| `RUN-20261204T202906Z-G06` | 20:29 | targeted retest | 8 PASS, 5 FAIL (harness) |
| `RUN-20261204T203040Z-G06` | 20:30 | targeted retest | 9 PASS, 1 FAIL (harness) |
| `RUN-20261204T203143Z-G06` | 20:31 | targeted retest | 9 PASS, 1 FAIL (harness) |
| `RUN-20261204T203255Z-G06` | 20:32 | targeted retest (11 browser scenarios) | **16 PASS, 0 FAIL** |
| `RUN-20261204T203551Z-G06` | 20:35 | **PRODUCTION read-only** (`production-verify.mjs`) | 6 PASS, 1 FAIL (F-G06-02) |
| `RUN-20261204T203738Z-G06` | 20:37 | TC-49 retest after the first fix attempt | 5 PASS, 8 FAIL: the fix condition (`err.expose`) did not match the router's error. **Kept as evidence.** |
| `RUN-20261204T203942Z-G06` | 20:39 | TC-49 retest after correcting the fix | 13 PASS, 0 FAIL |
| `RUN-20261204T204134Z-G06` | 20:41 | TC-49 retest after reordering the handler and adding regression assertions | **13 PASS, 0 FAIL** |
| `RUN-20261204T204333Z-G06` | 20:43 | TC-47-ALL-NA recorded as NOT APPLICABLE | 1 N/A |

**Test-side errors (no product defect, assertions not weakened, each documented in the run evidence):**
1. *Supabase session pooler exhausted* (`EMAXCONNSESSION`, pool of 15): four backends alive at once, each with its own pool, produced 500s and failed backend starts (TC-47-STU/LEC/LAB-01, TC-49-*). The HTTP tests now run one real backend at a time. The cascade of 15 SKIPPED browser scenarios was serial-mode fallout from a single failure.
2. *Wrong student endpoints* in my route list (`/api/enrollments`, `/api/courses` do not exist; the real ones are `/api/enrollments/me`, `/api/courses/:id`). Corrected from the route files.
3. *Static asset check was a false positive*: the JS bundle contains library words (`access_token`) and the public Supabase anon key (a JWT with role `anon`, public by design). The check now fails on the signed-in user's own e-mail/token/password and on any JWT-shaped string whose decoded role is not `anon`.
4. *Leak scanner applied to successful responses*: legitimate course descriptions matched the SQL regex. Successful (2xx) bodies are now checked for the configured secrets only; every error response is scanned in full.
5. *Browser probes*: `eval` inside `page.evaluate` bypasses the page policy, so the eval/`Function` check now runs inside a same-origin script the policy allows; the HTTP cache probe cannot run under Playwright request interception (it disables the cache), so it runs in a context with no routes and a control (cacheable vs no-store) proves the technique; resource-timing assertion counts only the first entry per path.

## 2. Architecture (from source, `evidence/source-map.json`, preflight PF-02)
- One Express service per portal serves the API **and** the built SPA from the same origin (`express.static(dist)` + SPA fallback). `security.js` (helmet) is byte-identical in all four portals.
- `cors({ origin: CLIENT_URL || false })`, no `credentials`. `/api` carries `Cache-Control: no-store`. `x-powered-by` disabled. `trust proxy 1` only in production. Generic 500 handler, controlled 4xx messages.
- Authentication: `Authorization: Bearer` (Supabase JWT, session activity check, Admin e-mail OTP). **No cookie is set or read anywhere** (backend and frontend source scan with a positive control, plus runtime Set-Cookie checks). The session is stored by supabase-js in `localStorage`.
- No HTTP-to-HTTPS redirect or TLS code exists in the app: this is the Railway edge's job and was verified in production (TC-44-PROD).
- Test frontends were built with the test Supabase endpoint into `.runtime/dist-g06-*` (the repository `dist` folders are stale, bake the production endpoint and were not touched, PF-03). Chromium loads the test build on the real backend's origin with the **real response headers**, so the real CSP/framing policy is enforced. The "attacker" is a harmless loopback origin.

## 3. Results
### 3.1 Isolated test environment (real backends in production mode)
| Category | Scenarios (per portal Admin / Student / Lecturer / Lab Teacher) | Result |
|---|---|---|
| TC-43 CORS | -01 CLIENT_URL set: intended origin only, no credentials header, no wildcard, preflight not approved for untrusted/null/lookalike origins, CORS is not authorization (401 without token); -02 CLIENT_URL unset: no `Access-Control-*` header to any origin | 8/8 PASS |
| TC-44 HTTPS/HSTS | -01 HSTS `max-age>=180d` on shell and API, `upgrade-insecure-requests`, no redirect whatever `X-Forwarded-Proto`, no `x-powered-by`; TC-44-ALL-01 source: app does no redirect/TLS (edge duty) | 5/5 PASS |
| TC-45 CSP | -01 enforcing policy (no report-only, no meta): `default/script/style-src 'self'`, no unsafe-inline/eval, `object-src 'none'`, `base-uri/form-action 'self'`, `frame-ancestors 'none'`, `connect-src` self + Supabase; -UI-01 in Chromium: UI loads and signs in with **zero violations**; injected inline script, inline handler, eval, `Function()`, inline style, `<style>`, external script/frame/image/fetch all blocked and reported; the attacker server received **0 requests** | 8/8 PASS |
| TC-46 Clickjacking | -01 `frame-ancestors 'none'` + `X-Frame-Options: SAMEORIGIN` on shell, `/login`, API; -UI-01 an untrusted origin cannot render the login page in an iframe (control: the same page frames a neutral page), the portal cannot frame itself | 8/8 PASS |
| TC-47 CSRF | -01 no Set-Cookie on any response; a valid token as Cookie (common names), query string, custom header or non-Bearer scheme is rejected 401, also on the state-changing route with hostile Origin/Referer; -02 in Chromium from an attacker origin: non-simple fetch with credentials (blocked by CORS preflight), simple no-cors POST, auto-submitted form POST, **even with decoy cookies holding the victim's valid token**: requests that reach the server carry no Authorization and get 401/404, database state identical before/after; positive control (same mutation with bearer from the real page) succeeds; TC-47-ALL-NA cookie attributes / CSRF tokens | 8/8 PASS + 1 **N/A** (no cookies) |
| TC-48 Caching | -01 `Cache-Control: no-store` on every API response class reachable by each role (profile, personal data, academic/admin lists, id-based endpoints, 401/403/404/400, unknown download, token of another portal); -02 shell/assets: `max-age=0` + ETag, no user data/token; -UI-01 Chromium cache probe finds no stored copy after authenticated reads and after logout (control proves the probe works) | 12/12 PASS |
| TC-49 Error disclosure | -01 production-mode backend and -02 development-mode backend: about 40 invalid/hostile inputs per backend (no/garbage/unsigned token, malformed JSON, array/null bodies, wrong content type, 200 KB body, type confusion, SQL-like text, oversize text, invalid ids, malformed percent-encoding in API and static paths, unknown route, wrong method, traversal, 9 KB URL, HEAD, duplicate-semester DB constraint): controlled statuses, generic messages, no stack/SQL/path/secret/network/implementation text in bodies or headers; 413 and invalid-JSON messages unchanged (regression guard) | 8/8 PASS |
| Preflight | PF-01 isolation, PF-02 source map, PF-03 four test builds, PF-04 four backends, PF-05 gate | 5/5 PASS |

### 3.2 PRODUCTION (read-only: GET/OPTIONS, 64 requests total, no token, no credentials, no state change)
Origins (supplied by the project owner): `https://campuscore-{admin,student,lecturer,lab-teacher}-production.up.railway.app`. Evidence: `06-browser-network-security/evidence/execution-logs/RUN-20261204T203551Z-G06/`, `production-requests.json` (every request logged).
| Scenario | Result | Observed (all four portals identical) |
|---|---|---|
| TC-43-PROD-ALL-01 | PASS | No `Access-Control-*` header to `evil.example`, `null` or the own origin (CORS disabled, same-origin deployment); preflight not approved (OPTIONS answered 401 by authentication) |
| TC-44-PROD-ALL-01 | PASS | HTTPS with a valid certificate (TLS verification on); `Strict-Transport-Security: max-age=31536000; includeSubDomains`; plain `http://` answered `301` to `https://`; `upgrade-insecure-requests`; no `x-powered-by`; server header `railway-hikari` |
| TC-45-PROD-ALL-01 | PASS | Enforcing CSP on shell, `/login`, API, 401, 404 identical to the tested policy (`script-src 'self'`, `style-src 'self'`, `script-src-attr 'none'`, `object-src 'none'`, `frame-ancestors 'none'`, `connect-src 'self'` + the production Supabase origin); no report-only header |
| TC-46-PROD-ALL-01 | PASS | `frame-ancestors 'none'` + `X-Frame-Options: SAMEORIGIN` on shell, login, API, 401 |
| TC-47-PROD-ALL-01 | PASS | No `Set-Cookie` on any of the ~9 response classes checked; no token / bogus bearer / bogus cookie-only credential all answer 401. **No state-changing CSRF request was sent to production** |
| TC-48-PROD-ALL-01 | PASS | Health, 401, 404 are `no-store`; shell is `public, max-age=0` + ETag (revalidated). Authenticated sensitive responses were intentionally not requested (no token) and are covered in test |
| TC-49-PROD-ALL-01 | **FAIL** | No disclosure anywhere (401/404 messages are generic). **Malformed percent-encoding in the URL (e.g. `/api/%zz`) is answered `502 upstream error` (text/plain) by the Railway edge** on all four portals: F-G06-02 |

## 4. Findings
| ID | Severity | Where | Status |
|---|---|---|---|
| **F-G06-01** | Low (robustness) | all four portals, `backend/src/middleware/error.middleware.js` | **Fixed in source, tested, NOT deployed** |
| **F-G06-02** | Low / informational (platform) | Railway edge in front of production | Open, not fixable in application code |

**F-G06-01 Malformed percent-encoding in a URL produced HTTP 500.** `GET /%E0%A4%A` and `/assets/%E0%A4%A` (non-API paths handled by the SPA/static router) raised a `URIError` with `status: 400` inside the router; the error handler had no branch for framework 4xx errors and answered `500 An unexpected error occurred.` Root cause: the handler only mapped `AppError`, body-parser, Multer and Postgres errors. Impact: no information disclosure (message generic), but a client error was reported as a server error, which pollutes monitoring and could be used to generate 5xx noise. Not discovered by the first TC-49 battery (it only used `/api` paths); added after the production check hinted at URL decoding behaviour; reproduced locally (`evidence/diag-local-malformed-url.mjs`: `/%E0%A4%A` -> 500, `/api/%zz` -> 404).
Fix (identical in the four portals): in `errorHandler`, after the existing specific handlers and before the Postgres mapping, any error with an integer `status` 400-499 is answered with that status and the fixed message `The request could not be processed.` (the error text is never reflected). The first attempt (`err.expose === true`) did not match because the router's `URIError` has no `expose`: that run (`...203738Z-G06`, 8 FAIL) is preserved. After the correction a second slip (the new branch was ahead of the `entity.too.large` handler, which would have altered the 413 message) was caught during review before any run relied on it, the branch was moved behind the specific handlers and the test now asserts the unchanged `The request is too large.`, `Invalid JSON body.` messages and the 400 for the malformed static path. Retest: TC-49-{ADM,STU,LEC,LAB}-{01,02} 8/8 PASS (`...204134Z-G06`). **The Group 06 change is the same 4-line block in four files (`student-portal`, `lecturer-portal`, `lab-teacher-portal`, `admin-portal` `backend/src/middleware/error.middleware.js`); no other application file changed.** **To take effect in production the four portals must be redeployed (not done: no Railway deployment was made).**
**F-G06-02 Railway edge returns 502 "upstream error" for URLs with invalid percent-encoding.** `server: railway-hikari` / `x-railway-edge`, `content-type: text/plain`, body `upstream error` (14 bytes) for `/api/%E0%A4%A`, `/api/%zz`, `/%E0%A4%A`; well-formed encodings (`/api/ok%20x`, `/api/%C0%AF`) reach the application and get the normal 404 JSON (`evidence/diag-production-malformed-url.mjs`). Impact: none on confidentiality; the response is generic and comes from the platform, not from the code. The TC-49 production scenario is kept as **FAIL** because its criterion (no 5xx for client-error input) is not met; it is not fixable in this repository. Recommended: accept as platform behaviour (or raise with Railway); no code change.

**Observations (no finding, no assertion weakened):**
- `PATCH /api/profile` with an empty body, a non-JSON content type or a JSON array answers 200 and **clears** the phone number (missing `phoneNumber` is treated as null). Owner-only, authenticated, not a browser/network issue; a validation/business-logic point for Group 03's area (a missing field could be rejected with 400 instead). The synthetic phone numbers were all `NULL` before and after.
- The production JS bundle contains the Supabase anon key (role `anon`): public by design, protected by RLS (Groups 05).
- The HSTS header has no `preload` (not required; registration is deliberate and hard to undo).
- Authenticated sensitive caching and the state-changing CSRF scenarios were verified only in the isolated environment, as agreed.

## 5. Not covered / limitations
- Production checks use unauthenticated GET/OPTIONS only (no token): authenticated response headers, real CORS between a distinct frontend origin and the API (the deployment is single-origin) and real-user flows are not exercised in production.
- Local `http` cannot prove the edge's TLS/redirect: covered by TC-44-PROD-ALL-01 (verified).
- A browser test against the production site (real CSP in Chromium, framing) was not performed to avoid production sign-in; header-level checks match the policy proven in Chromium on the test build.
- Cookie-attribute (SameSite/Secure/HttpOnly) and CSRF-token scenarios are N/A: no cookies.
- Open items carried over: F-G05-01 (test DB REVOKE awaiting approval), S4, real expired JWT / reset e-mail / real OTP delivery blockers, FIX-08 deferred to Group 07, consolidated regression in Group 08.

## 6. Cleanup, redaction, commands
- Cleanup (`cleanup.mjs`) removed `G06-%` semesters, restored phone numbers from the backup, deleted audit rows since each run start and verified the seeded fixtures (11 users, 5 courses, 14 enrollments); the test project was left in its baseline state.
- Evidence redaction scan (`04-file-security/scan-evidence.mjs`, 2493 files incl. this report): 0 findings.
- Commands: `node shared/reporting/run.mjs --group 06 [--only IDS]`; production: `node 06-browser-network-security/production-verify.mjs` (GET/OPTIONS only, refuses any other method).
- Evidence: `06-browser-network-security/evidence/` (`source-map.json`, `execution-logs/RUN-*/scenarios/*.json`, `screenshots/`, `production-requests.json`, `diag-*.mjs`), reports `08-final-report/results.json`, `results.csv`, `report.html`, `coverage-matrix.csv`.

## 7. Confirmation
Production, Railway and the production database were **not modified and nothing was deployed**. Production received 64 read-only GET/OPTIONS requests without credentials. The only application change is F-G06-01 (four `error.middleware.js` files in the repository).
