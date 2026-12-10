# TC-54: authentication limiter verification in production (procedure, awaiting approval)

Status: **prepared, nothing sent.** Date: 2026-12-05. Repository state inspected: commit `ddc3c9d` (Admin `19343f0`), local source unchanged.

## 1. What the code does (read-only inspection)
- `authLimiter` = 10 requests per 900 s, store `createRateLimitStore('auth')`, key `cc:rl:<portal>:auth:<client>`, **fails closed** (Redis error gives 503, `Retry-After: 30`). Same in all four backends.
- It is mounted on exactly two routes per portal: `POST /api/auth/password` (before `authenticate`) and `POST /api/auth/login-failed`. The Admin OTP limiter (`cc:rl:admin:otp:`) is a separate limiter and is not part of this procedure.
- Every `/api/*` request also passes `apiLimiter` first, so one request raises the `api` key by 1 as well as creating the `auth` key.
- Side effects of the two routes (checked in `auth.routes.js`, `auth.controller.js`, `auth.service.js`, `error.middleware.js`):
  - `POST /api/auth/login-failed` writes a `LOGIN_FAILED` audit row (unattributed, `verified:false`, hash of the e-mail in the body, client address).
  - `POST /api/auth/password` **without** an `Authorization` header: the limiter counts it, then `authenticate` throws 401 *before any token check or database lookup*. The error handler writes one unattributed `UNAUTHENTICATED_ACCESS` audit row (`entityId` `POST /api/auth/password`, reason, address). No account is touched, nothing can be changed, no e-mail or personal data is sent.
- **There is no route that touches the auth limiter without writing an audit row**, so one audit row per portal is the minimum cost. Audit rows are append-only and cannot be removed by me.

## 2. Three levels, kept separate
| Level | What it shows | Status |
|---|---|---|
| A. Source | all four `authLimiter` use the Redis store with prefix `cc:rl:<portal>:auth:` | done, PASS (repository) |
| B. Redis storage (this procedure) | one request creates `cc:rl:<portal>:auth:<client>`, value 1, TTL at most 900, separate from the `api` key | needs approval |
| C. Enforcement | the 11th request in a window gets 429 | **not proposed for production** |

Why C is not proposed: 10 requests = 10 audit rows, and the key's client part is probably a shared infrastructure address (F-G07-03). Exhausting it could return 429 to real users for 15 minutes, including a user changing a temporary password on `POST /api/auth/password`. There is no isolated Redis (the owner decided against one). C stays BLOCKED unless you accept that risk in a quiet window, one portal only, with the TTL watched.

## 3. Procedure per portal (Admin first, then Student, Lecturer, Lab Teacher; one at a time, each needs your go)
**Step 1, Redis before (you, read-only).** Expected: no output (no `auth` key yet). If a key exists, send it and I will account for it.
```bash
date -u
for key in $(REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --user default --scan --pattern 'cc:rl:admin:auth:*'); do
  echo "KEY: $key"
  REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --user default GET "$key"
  REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --user default TTL "$key"
done
```
**Step 2, one request (me, or you in Postman).**
`POST https://campuscore-admin-production.up.railway.app/api/auth/password`, no `Authorization` header, no body. Replace `admin` by `student`, `lecturer` or `lab-teacher` for the other portals (`https://campuscore-<portal>-production.up.railway.app`).
Expected: HTTP 401 `{"success":false,"message":"Authentication required."}`, `RateLimit` header of the auth limiter (`limit=10, remaining=9`, policy `10;w=900`; if the header still shows the API limiter, `limit=600`, the Redis key is the proof). Not a 429, not a 503 (a 503 would mean Redis is unreachable and the limiter failed closed: record it, do not retry).
**Step 3, Redis after (you, within about 1 minute).** Same command, plus the `api` key:
```bash
date -u
for p in 'cc:rl:admin:auth:*' 'cc:rl:admin:api:*'; do
  for key in $(REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --user default --scan --pattern "$p"); do
    echo "KEY: $key"
    REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --user default GET "$key"
    REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --user default TTL "$key"
  done
done
```
**Pass for level B:** a new key `cc:rl:<portal>:auth:<address>` exists, value 1, TTL between 800 and 900, the `api` counter rose by exactly 1 and holds its own prefix, no other portal's `auth` key appeared. Recorded as `TC-54-PROD-<c>-01` (storage only). `TC-54-*-03` (enforcement) stays BLOCKED.
**Do not** delete or edit any key; the key expires by itself after 900 s. No retries, no second request.

## 4. Cost and risk
- Per portal: 1 request, 1 audit row (`UNAUTHENTICATED_ACCESS`, unattributed), 1 of 10 tokens of the auth bucket used for 15 minutes (probably shared by all callers behind the same infrastructure address). A real user changing a password in those 15 minutes still has 9 tokens left.
- No lock-out, no account change, no credential used, no application change.
- Evidence reused: level A (repository), `TC-54-*-01/-02` contract tests (PASS), `TC-53-PROD-*-03/-04/-05` (Redis connection and prefixes).
- Alternative at zero audit cost: none exists. If you refuse the audit row, level B stays BLOCKED.
