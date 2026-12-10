# Redis rollout: Student, then Lecturer, then Lab Teacher (PREPARED, NOT EXECUTED)

Nothing here has been executed in Railway or production. One portal at a time; do not start the next until the previous one is verified.

## 1. Code to deploy
- Repository: https://github.com/omarelrasheedyofficial/CoreCampus
- Deployment branch: **`redis-rate-limiting-all-portals`**, commit **`ddc3c9df7019a0b3f98444411387f252cf80dd60`** (contains the already deployed Admin commit `19343f0` plus the three portals). `main` is untouched (`b15a8e4`).
- Per portal the commit changes exactly 6 files under `<portal>/backend/`: `package.json`, `package-lock.json`, `.env.example`, `src/config/redis.js` (new), `src/config/security.js`, `src/modules/auth/auth.service.js`. No migrations, no schema change, no `security-tests`, no unrelated earlier fixes (those exist only in the local project, not on GitHub).
- Thresholds are unchanged (API 600, upload 40, authentication 10, window 15 min). Key prefixes (checked from source): `cc:rl:student:`, `cc:rl:lecturer:`, `cc:rl:lab-teacher:` followed by `api:`, `upload:` or `auth:` and the client address. Failure policy: API fails open; authentication and uploads fail closed (503). F-G07-02 is fixed in each `auth.service.js` (unattributed, unverified client reports).

## 2. Before you start (Railway checks I cannot do)
1. For each of the three services open **Settings, Source** and write down: repository, branch (expected `main`), Root Directory (`student-portal`, `lecturer-portal`, `lab-teacher-portal`), Watch Paths, and whether automatic deployments are on.
2. Pushing to `main` would deploy every service that tracks `main`. That is why `main` is not used yet: the services are switched to the deployment branch one at a time, and `main` is updated only at the end.
3. Check each service's replica count (Settings, Scale). Several replicas matter for the later multi-instance evidence.
4. Note the currently active deployment of each service (rollback target).

## 3. Procedure for ONE portal (repeat: Student, Lecturer, Lab Teacher)
1. Service **Variables**, add both (use the reference, never a pasted password, never `REDIS_PUBLIC_URL`):
   ```
   REDIS_URL=${{Redis.REDIS_URL}}
   RATE_LIMIT_REQUIRE_REDIS=true
   ```
   Adding a variable can itself trigger a redeploy of the old code: that is harmless (the old code ignores them).
2. **Settings, Source, Branch** = `redis-rate-limiting-all-portals`. This starts one deployment of this service only.
3. Wait for the deployment to be healthy. If it fails with `REDIS_URL is required because RATE_LIMIT_REQUIRE_REDIS=true`, the variable is missing or the reference is wrong; Railway keeps the previous deployment. Stop and tell me.
4. Paste me (no secrets) the deployment commit/branch shown by Railway and the first ~30 log lines. Expected: `Connected to PostgreSQL database`, then `[rate-limit] Redis connected: shared rate-limit store active.`, no `[rate-limit] Redis error`, no `redis://` text.
5. I send **three** sequential requests to `https://<portal-url>/api/health` (existing endpoint, no authentication, one read-only database query) and compare the `RateLimit` headers (`limit=600`, `remaining` should fall by one each time).
6. Redis, read only (Redis service, Data tab or console):
   ```
   SCAN 0 MATCH cc:rl:<portal>:* COUNT 200
   GET <key>
   TTL <key>
   PTTL <key>
   ```
   Expect keys `cc:rl:<portal>:api:<client>`, value equal to the number of requests counted, `TTL` at most 900 s (`PTTL` at most 900000 ms). Never run `FLUSHDB`, `FLUSHALL`, `DEL`, `EXPIRE` or `SET`. Do not post the client part of the key if it is your address.
7. Only after I confirm this portal, continue with the next one.

## 4. What this does and does not prove
- Proves: the deployment uses the intended code, connects to the production Redis, creates portal-specific keys, and the counter and TTL are stored in Redis.
- Does NOT prove (recorded separately as NOT VERIFIED until done with your approval): persistence across a restart, shared counters between two instances, Redis outage behaviour in production (never done on purpose), recovery after the window.
- Optional later, with your approval: one restart of one service, then three more `/api/health` requests; `remaining` must continue below the earlier value.

## 5. Admin open item (TTL and counter)
By the rate-limit script (`rate-limit-redis` 6.0.2), a key is created with `PX 900000` and only incremented afterwards, so its TTL cannot exceed 900 s. A reading of about 2626 therefore needs one of: a different unit (`PTTL` in ms), a different key, or a different window. Please run `TTL` and `PTTL` on the same Admin key and paste both numbers. Counts 599, 599, 598 mean the second request created a new key: run `SCAN` for `cc:rl:admin:api:*` and tell me how many keys exist and whether their client part is your public address or a Railway address.

## 6. Final step: `main`
After all four portals are verified on the deployment branch, `main` can be fast-forwarded to the branch (no merge conflicts expected, `main` has not moved). Because merging redeploys every service that tracks `main`, switch each service back to `main` one at a time, after the merge, with the same variables, and re-check `/api/health` and the logs. I do not push to `main` without your approval.

## 7. Rollback (per service)
Deployments tab, previous successful deployment, Redeploy; or set the Source branch back to `main`. Leave or remove the two variables. Do not flush Redis.
