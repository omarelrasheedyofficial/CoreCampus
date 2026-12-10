# Group 01: Authentication and password security

Categories TC-01, 02, 03, 09, 10, 11, 12, 17 across the Admin, Student, Lecturer and Lab Teacher portals. Group 02+ not started.

```powershell
cd D:\LLMs_system\security-tests
npm run security:setup                 # Group 00 smoke checks
npm run security:test -- --group 01    # preflight gate -> Vitest/Supertest -> Playwright -> cleanup -> report
npm run security:report
```

## How the live tests are isolated
* **Preflight gate** (`preflight.mjs`, PF-01..08): verifies one non-production project ID across DB, Auth and API, DB-to-Auth identity, schema, the egress guard, and that a spawned backend writes only to the test DB. PF-01..04 failing aborts every live test (fail closed).
* **Backends** are spawned with a clean environment and an empty working directory, so no portal `.env` is ever read. **Frontends** run Vite with a generated test-only `envDir`.
* **Egress guard** (`shared/launch/egress-guard.mjs`) is preloaded into every child process (backends, Vite, Vitest workers, Playwright runner) and refuses any TCP connection outside loopback + the test project. Browser traffic is guarded by a Playwright route handler. Blocked attempts are logged and fail PF-03.
* Two backend instances per portal: **REAL** (verifies against the test project's real JWKS) and **SYNTH** (same code, trusts a synthetic ES256 key via a harness-level fetch override of the JWKS URL) so signed/expired tokens can be minted. Application code is untouched.
* Test-created audit rows are deleted at the end of the run; the one mutated account (`student2@campuscore.test`) has its password restored and verified.

## Tests affected by the missing `check_session_activity` (all four portals)
`authenticate()` = verify JWT -> load user -> **`check_session_activity` RPC** -> must-change-password check. The function is absent, so any request with an otherwise valid token gets **503 "Unable to validate session."**.

| Affected (BLOCKED) | Why | Not affected (executed) |
|---|---|---|
| TC-09-*-03 weak password via `POST /api/auth/password` | needs authenticated success path | TC-01/02/03/12 rejections: rejected before the RPC |
| TC-09-*-04 change-password form | form only renders after `/api/auth/me` succeeds | TC-09-*-01/02 validators (unit/source) |
| TC-11-*-01 / C1 wrong vs right current password | endpoint is behind `authenticate` | TC-10 login (Supabase Auth + `login-failed` is public) |
| TC-17-*-02 backend session semantics | the function *is* the semantics | TC-17 session independence at Auth + browser level |
| TC-12-ALL-03 real expired Supabase token | cannot forge Supabase's key; unrelated to the function | |

Controls prove the executed rejections are real: valid-signature tokens pass the JWT layer and then hit the 503 (TC-02/03/12 `-C1`).

Needed to unblock: an approved SQL definition of `check_session_activity` applied to the **test project only** (not recreated from guesses).
