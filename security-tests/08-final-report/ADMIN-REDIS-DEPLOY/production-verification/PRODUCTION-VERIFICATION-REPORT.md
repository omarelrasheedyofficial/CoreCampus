# Admin production Redis verification (2026-12-05, 11:56 UTC)

Scope: Admin production only. Exactly three sequential `GET https://campuscore-admin-production.up.railway.app/api/health` requests (read-only; no credentials, no restart, no variable change, no login or OTP attempts, no other portal). Sanitized raw output: `production-health-3-requests.txt`. I have no Railway access from this machine, so everything that needs the Railway dashboard, logs or Redis is BLOCKED or NOT VERIFIED.

| Verification | Result | Evidence |
|---|---|---|
| Correct deployment (branch `admin-redis-rate-limiting`, root directory, successful) | NOT VERIFIED | Needs the Railway Deployments and Settings pages. Not visible from outside. |
| `RATE_LIMIT_REQUIRE_REDIS=true` and `REDIS_URL` resolves privately | NOT VERIFIED | Railway variables are not readable from here (and the password must stay hidden). |
| Redis connection (`[rate-limit] Redis connected` in logs, no Redis errors, no credentials in logs) | BLOCKED | Needs Railway deployment logs. |
| No in-memory fallback | NOT VERIFIED | Cannot be told from outside. The start-up guard would have stopped the deploy if `REDIS_URL` were missing, but I cannot see that the deployment applied it. The HTTP result below does not confirm Redis. |
| Rate-limit headers | PASS | 3 x HTTP 200, `ratelimit: limit=600, remaining=..., reset=...`, `ratelimit-policy: 600;w=900`, `Cache-Control: no-store`, body `{"success":true,"message":"CampusCore Administrator Portal API is running."}`. |
| Redis counter creation (`cc:rl:admin:` keys) | BLOCKED | Needs Redis access (Railway Redis Data tab / read-only commands). |
| Counter decrement | **FAIL (unexpected)** | `remaining` was 599, 599, 598 (reset 900, 900, 898). A single shared counter must give 599, 598, 597. Request 1 and request 2 behaved as if they hit two different counters; requests 2 and 3 share one (reset 900 then 898). |
| Redis TTL | NOT VERIFIED | Only the client-visible `reset` values (900, 900, 898 s, consistent with a 900 s window). Server-side TTL needs Redis access. |
| Threshold configuration | PARTIAL: API PASS | API: `limit=600`, policy `600;w=900` seen in production. Authentication (10) and Admin OTP (15) were NOT exercised in production (forbidden here); they match the committed source (`security.js`, `emailOtp.routes.js`) and were verified in the isolated test project earlier. |

## The anomaly (stop and investigate)
`remaining` did not decrease between request 1 and request 2. Possible explanations, in order of how well the evidence fits:
1. **Deployment cut-over:** request 1 was answered by the previous container (or an instance that restarted) while the new deployment was taking traffic. Plausible because the deployment had only just been triggered. This does not tell whether the new one uses Redis.
2. **More than one replica with the in-memory store:** each replica counts separately. This would mean Redis is not in use (the new code, when `REDIS_URL` is set, shares one counter).
3. A client-key difference between requests (not expected: the key is the client address, `trust proxy` is 1).
I cannot tell these apart without Railway logs, the deployment history and the Redis keys. No further production requests were sent.

## Conclusion
It is **not yet established** that Admin production uses Railway Redis for rate limiting, and the one production observation (the counter did not decrease between the first two requests) is unexplained. It is **not** yet safe to treat the rollout as verified or to move to the other portals.

## What I need to resolve it (no secrets)
1. Railway, Admin service, Deployments: the deployment list with times, which is active, and its commit hash (expected `19343f0` on branch `admin-redis-rate-limiting`), plus the replica count (Settings, Scale).
2. The Admin deploy logs from the start of the active deployment (look for `Connected to PostgreSQL database` then `[rate-limit] Redis connected: shared rate-limit store active.`, and any `[rate-limit]` or Redis error lines). Remove nothing except any password-like text; none should be there.
3. Redis service, Data tab: the key names starting `cc:rl:admin:` and their TTLs (read only).
After that, with your approval, I can send three more `/api/health` requests once the deployment has been stable for several minutes.
