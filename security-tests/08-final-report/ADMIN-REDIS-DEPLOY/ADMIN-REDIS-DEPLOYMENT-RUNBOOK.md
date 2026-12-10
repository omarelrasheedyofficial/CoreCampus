# Admin backend: Redis rate limiting, production deployment runbook (FINAL, NOT EXECUTED)

Nothing here has been executed against GitHub, Railway or production. Prepared from local source and local tests only. Scope: **Admin Portal service only**.

## 1. The exact seven files (all under `admin-portal/backend/` of the application source `D:\LLMs_system`; SHA-256 values in `SHA256SUMS.txt`; no application code is stored in security-tests)
| # | File | Change |
|---|---|---|
| 1 | `package.json` | adds `ioredis`, `rate-limit-redis` |
| 2 | `package-lock.json` | lockfile for the two packages |
| 3 | `.env.example` | documents `REDIS_URL` (placeholder only) |
| 4 | `src/config/redis.js` | NEW: Redis store, key prefix `cc:rl:admin:<limiter>:`, start-up guard, connection log |
| 5 | `src/config/security.js` | limiters use Redis; failure policy below; thresholds and 15-min window unchanged |
| 6 | `src/modules/auth/emailOtp.routes.js` | OTP limiter uses Redis, fails closed |
| 7 | `src/modules/auth/auth.service.js` | F-G07-02: login-failed reports are stored unattributed (`user_id` null, `verified=false`) |

No SQL, migration, schema, seed or Supabase change. Admin unit tests: 8 of 8 pass locally.

## 2. Failure policy (implemented and verified locally with a dead Redis port)
| Situation | Behaviour | Local result |
|---|---|---|
| `REDIS_URL` missing and `RATE_LIMIT_REQUIRE_REDIS=true` | process refuses to start; Railway keeps the previous deployment | throws at start-up |
| General API (`apiLimiter`, 600) and Redis down | **fail open**: served, error logged, no RateLimit header | `/api/health` 200 x3 (about 90 ms), unknown route 404 |
| Authentication (`/api/auth/login-failed`, `/api/auth/password`, 10) and Redis down | **fail closed**: 503 JSON, `Retry-After: 30` | 503, 503 |
| Uploads (40) | **fail closed** (Admin has no upload route) | not applicable to Admin |
| Admin OTP (`/api/auth/email-otp/send` and `/verify`, 15) and Redis down | **fail closed**: 503 | `/send` 503; `/status` (no limiter) 200 |
Not tested against production, and not to be (no deliberate disconnect). Operational notes: in fail-open mode express-rate-limit prints one error line (with a stack) per request while Redis is down, and the 503 paths log at most one line per 30 s; no line contains the Redis URL or password. Fail closed means that during a Redis outage the "report failed login" call and the password-change call return 503, and Admin e-mail codes cannot be requested; sign-in through Supabase and the rest of the portal keep working. Not yet tested with a real Redis (the local Redis suite is outstanding).

## 3. The verification endpoint (no new endpoint is created)
`/api/ratelimit-probe` **does not exist in the application**. It was only an arbitrary unknown path used by my tests; it is answered by `notFound` after the limiter (`admin-portal/backend/src/app.js`, `app.use('/api', apiLimiter)` at the limiter line, `app.use('/api', notFound)` after all routers; `notFound` in `middleware/error.middleware.js` returns 404 `{"success":false,"message":"Endpoint not found."}`). Do not use it in production.

Use the existing **`GET /api/health`** (`app.js`, defined right after `apiLimiter`):
- Middleware before it: `securityHeaders` (helmet), `cors`, `express.json`, `Cache-Control: no-store`, **`apiLimiter`**. No authentication, no role check (it is the Railway health check path).
- Handler: `testConnection()` runs one read-only `SELECT current_database()`, then returns 200 `{"success":true,"message":"CampusCore Administrator Portal API is running."}`.
- Expected headers (confirmed locally on a 200): `RateLimit: limit=600, remaining=N, reset=S`, `RateLimit-Policy: 600;w=900`; `remaining` drops by one per request. A request that has been rate limited gets 429 with `Retry-After`. (With Redis down, no RateLimit header.)
- Railway's own health check also hits it, but from a different client address, so it uses a different counter than yours.

## 4. GitHub (exact steps)
1. Railway, Admin service, **Settings, Source**: write down repository, branch, Root Directory (expected `admin-portal`) and Watch Paths.
2. In a clone of that repository:
   ```powershell
   git checkout <deployed-branch>
   git pull
   git checkout -b admin-redis-rate-limiting
   # copy ONLY these seven files from the application source D:\LLMs_system\admin-portal\backend to the same relative paths in the clone
   $files = 'package.json','package-lock.json','.env.example','src\config\redis.js','src\config\security.js','src\modules\auth\emailOtp.routes.js','src\modules\auth\auth.service.js'
   foreach ($f in $files) { Copy-Item -Force "D:\LLMs_system\admin-portal\backend\$f" "<repo-root>\admin-portal\backend\$f" }
   git status
   git diff --stat
   ```
   `git diff --stat` must list exactly the seven files in section 1. Any other file, or unexpected lines in one of them (the repository copy had drifted), means stop and tell me.
3. Verify the hashes after copying (PowerShell, from the repo root): `Get-FileHash admin-portal\backend\src\config\security.js -Algorithm SHA256` against `SHA256SUMS.txt`.
4. Commit and push the **branch**:
   ```powershell
   git add admin-portal
   git commit -m "Admin: shared Redis rate limiting (API fail-open; auth, uploads, OTP fail-closed); unattributed client login-failed audit events"
   git push -u origin admin-redis-rate-limiting
   ```

## 5. Railway: only the Admin service deploys
- The branch contains only Admin files. The other three services build from the deployed branch and keep it, so a push to `admin-redis-rate-limiting` triggers nothing for them. Do not merge this branch into the shared branch until all portals are approved.
- Before the change, open each of the three other services, **Settings, Source**, and confirm their Branch is still the original one. I cannot see Railway; this is a check for you.
- Admin service, **Variables** (set these first):
  ```
  REDIS_URL=${{Redis.REDIS_URL}}
  RATE_LIMIT_REQUIRE_REDIS=true
  ```
  The Admin service must be in the same Railway project and environment as the `Redis` service. Use the reference, not the password, and not `REDIS_PUBLIC_URL`.
- **Private connection:** the resolved value must have the host `redis.railway.internal` (Redis service, Variables tab shows the value for `REDIS_URL`; you pasted that form earlier). The client (`ioredis` 6) connects dual-stack by default (`family: 0`), which also works on private networks that are IPv6-only. The code never logs the URL. Because the password appeared in chat, rotate it in the Redis service first if you want, then the reference follows.
- Then: Admin service, Settings, Source, **Branch** = `admin-redis-rate-limiting`. That starts one Admin deployment.
- Expected log: `Connected to PostgreSQL database`, then `[rate-limit] Redis connected: shared rate-limit store active.`, then the API running lines. Health check green. If it fails (for example `REDIS_URL is required because RATE_LIMIT_REQUIRE_REDIS=true`), Railway keeps the previous deployment; read the log, fix, and stop.

## 6. Rollback
1. Before switching the branch, note the currently active Admin deployment (Deployments tab).
2. To roll back: open that previous deployment, menu, **Redeploy/Rollback**; and/or set the Admin Source Branch back to the original branch. The old code ignores the new variables.
3. Leave or remove `REDIS_URL` and `RATE_LIMIT_REQUIRE_REDIS` (remove both together if you want the old state). Do not flush Redis; the counters expire after 15 minutes.
Rollback of data is not needed: no schema or academic data changes.

## 7. Low-volume production verification (about 15 requests, authentication limiter never touched)
`<admin-url>` = `https://campuscore-admin-production.up.railway.app`
1. **Logs:** `[rate-limit] Redis connected` present; no `[rate-limit] Redis error`; no Redis URL.
2. **Normal API access and counting:**
   ```powershell
   1..3 | ForEach-Object { (Invoke-WebRequest "<admin-url>/api/health" -SkipHttpErrorCheck).Headers["RateLimit"] }
   ```
   Status 200; `remaining` falls by one each time. Note the last value `R`.
3. **Counter in Redis:** Redis service, Data tab: keys starting `cc:rl:admin:api:` exist, TTL at most 900 s. Read only (no FLUSH). The key includes your client address: do not post it.
4. **Survives a restart:** Admin service, Deployments, **Restart**. After it is healthy repeat step 2: `remaining` continues below `R`, not back near 600.
5. **Expiry without lockout:** 15 minutes after the first request repeat step 2: `remaining` is back near 599. The limit (600) is never approached, so nobody is locked out. Do not call `/api/auth/login-failed` or `/api/auth/password`.
6. **Admin login:** sign in to the Admin portal with an Admin account you control (sign-in does not use the 10-per-15-min limiter), open the dashboard, request the e-mail code once (limit 15), sign out. No 503, no Redis errors in the logs. I cannot create a production account or handle passwords.
7. Report back (no secrets): the log lines, the `RateLimit` values, the restart result.

## 8. After your result
I add the Admin production evidence to the Group 07 report and wait for your separate approval before the other three portals (they would need the same fail-closed change, which exists only in the Admin source so far). The local Redis suite (restart, two instances, outage, recovery) still needs a local Redis (Memurai); F-G07-01 and F-G07-02 stay open until it passes.
