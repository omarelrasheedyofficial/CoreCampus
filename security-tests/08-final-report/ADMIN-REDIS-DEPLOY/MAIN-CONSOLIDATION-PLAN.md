# Final plan: consolidating the four portals into GitHub `main`

Status: **prepared, not executed.** Nothing was pushed to GitHub or changed in Railway or Redis. Date: 2026-12-05.
Repository: `https://github.com/omarelrasheedyofficial/CoreCampus` (local clone `D:\CoreCampus-Redis-Release`).

## 1. What I verified before writing this plan
| Item | State |
|---|---|
| `origin/main` | `b15a8e46da56fba4f6ca74cf2f91b4da85aba3f4` (unchanged, no Redis) |
| `origin/admin-redis-rate-limiting` | `19343f0` (main + Admin Redis, 7 files) |
| `origin/redis-rate-limiting-all-portals` | `ddc3c9df7019a0b3f98444411387f252cf80dd60` (`19343f0` + three portals; 25 files differ from `main`) |
| History shape | straight line `b15a8e4` then `19343f0` then `ddc3c9d`, so `main` can **fast-forward** |
| Code running in production | Admin on `19343f0`, the other three on `ddc3c9d` (owner statement; the SHAs are still to be confirmed from Railway: TC-53-PROD-*-02) |
| Production evidence | Redis keys, counters and TTLs correct on all four portals (owner-supplied console output); see `PRODUCTION-VERIFICATION-ALL-PORTALS.md` |
| Not verified | restart persistence, multi-instance sharing, replica count, per-limiter key separation, origin of the `100.64.0.1` keys |
| Open defect found by the evidence | F-G07-03: the limiter key is probably a Railway proxy address instead of the client address (pre-existing, not caused by Redis) |

## 2. Is it safe to move `main` now?
Yes for the content that is already running: `ddc3c9d` is exactly what the four services use, so moving `main` to it changes **nothing that runs today**. It makes GitHub's default branch match production and removes the dependence on two feature branches.

What it does **not** do, on purpose:
- It does not fix F-G07-03. That needs its own approved change (proxy hop count) tested first in the isolated environment. I recommend **not** mixing it into this move, so the production-verified commit hash stays `ddc3c9d`.
- It does not contain the earlier fixes (FIX-01 to FIX-07, F-G03-01/02, F-G04-01/02/03, F-G06-01), migration `005`, the `pdfjs-dist` dependency, or anything from `security-tests/`. Those need a separate reviewed change set (and the `pdfjs-dist` decision first).

## 3. Steps (you decide when; I will do 3 and 4 only on your word)
1. **Railway settings (you):** for each service, note the branch it tracks and whether auto-deploy is on. Tell me. If a service already tracks `main` with auto-deploy, a push to `main` redeploys it (same code, a restart only).
2. **Optional safety read (you, read-only):** in the Redis console note one key per portal (`GET`, `TTL`) just before step 4. After the redeploy, read the same keys again. If they are still there with a lower TTL and a counter that did not reset, that is evidence of restart persistence (TC-53-*-03). **This needs your explicit approval** because redeploying restarts a service; it is the natural moment for that check and costs nothing extra. Do it for one service first.
3. **Move `main` (me, after your approval), fast-forward only.** Either:
   - a pull request `redis-rate-limiting-all-portals` into `main`, merged with "rebase and merge" or fast-forward so the hash stays `ddc3c9d`; or
   - from the clone, a fast-forward push that Git itself refuses if it is not a fast-forward:
     ```powershell
     git -C D:\CoreCampus-Redis-Release fetch origin
     git -C D:\CoreCampus-Redis-Release merge-base --is-ancestor origin/main origin/redis-rate-limiting-all-portals
     git -C D:\CoreCampus-Redis-Release push origin ddc3c9df7019a0b3f98444411387f252cf80dd60:main
     ```
     The second command prints nothing and exits with 0 only if `main` is an ancestor (fast-forward possible). **I will not run the push without your word.** No force push, ever.
4. **Switch services to `main` one at a time (you in Railway), in this order:** Admin, Student, Lecturer, Lab Teacher. After each: deployment healthy, log line `[rate-limit] Redis connected: shared rate-limit store active.`, no in-memory or Redis error line. Then I send the same three `GET /api/health` and you read the key (value, TTL). Proceed to the next portal only if that portal is clean.
5. **Keep the feature branches** until all four run from `main` for a day without problems. Then archive (do not delete) them.
6. **Rollback for any service:** set its branch back to the feature branch it used, or redeploy its previous deployment from Railway's history. `main` can be reset only by an explicit, separate decision (never a force push).

## 4. Pre-merge checklist
- [ ] Railway branch and auto-deploy setting per service known (step 1).
- [ ] Railway log line, deployed SHA and replica count per service supplied (TC-53-PROD-*-02) so I can mark them PASS.
- [ ] Decision: move `main` now (recommended) or wait for F-G07-03 to be confirmed first.
- [ ] Redis password, `REDIS_URL` and any token are not in the diff (the 25-file diff contains only `.env.example` with an empty `REDIS_URL=`).
- [ ] No `security-tests/`, evidence, report or screenshot file in the commits.

## 5. What happens next to the open items
| Item | Next action | Who |
|---|---|---|
| F-G07-03 | confirm with 3 requests from another network and read the same key; if confirmed, approved fix + isolated two-hop test + one-portal-at-a-time deploy | you, then me |
| F-G07-01 | restart persistence (step 2), replica count, per-limiter keys | you (Railway, Redis) and me (records) |
| `100.64.0.1` keys | key names, TTL, Railway healthcheck path and interval | you |
| Earlier fixes, migration 005, `pdfjs-dist` | separate reviewed change set, after the `pdfjs-dist` decision | you decide, then me |
| Group 08 | not started; only after you say so | you |
