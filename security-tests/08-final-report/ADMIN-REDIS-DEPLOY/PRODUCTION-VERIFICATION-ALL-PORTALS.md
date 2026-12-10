# Production verification of the Redis rate-limit store: all four portals

Date: 2026-12-05, 12:52 to 12:53 UTC. Run: `RUN-20261205T125350Z-G07` (records TC-53-PROD-{ADM,STU,LEC,LAB}-01 and -02).
Script: `07-monitoring-rate-limiting/production-redis/production-verify-redis.mjs` (read-only). Raw data: `production-verification-all-portals/` (`summary.json` and one JSON file per portal).

## What I sent (12 requests in total)
Exactly three sequential `GET /api/health` per portal, 1.5 seconds apart, no token, no body, no retries. Nothing else: no logins, no failed attempts, no uploads, no restart, no Redis access, no Railway change, no academic data touched.

## Result per portal

| Portal | HTTP (3 requests) | `RateLimit` limit | `remaining` | `reset` (s) | Policy | Cache-Control | Result |
|---|---|---|---|---|---|---|---|
| Admin | 200, 200, 200 | 600 | 599, 598, 597 | 900, 899, 897 | `600;w=900` | no-store | **PASS** (TC-53-PROD-ADM-01) |
| Student | 200, 200, 200 | 600 | 599, 598, 597 | 900, 899, 897 | `600;w=900` | no-store | **PASS** (TC-53-PROD-STU-01) |
| Lecturer | 200, 200, 200 | 600 | 599, 598, 597 | 900, 899, 897 | `600;w=900` | no-store | **PASS** (TC-53-PROD-LEC-01) |
| Lab Teacher | 200, 200, 200 | 600 | 599, 598, 597 | 900, 899, 897 | `600;w=900` | no-store | **PASS** (TC-53-PROD-LAB-01) |

Criteria of the PASS: every request 200; limit 600; policy exactly `600;w=900`; `remaining` falls by exactly 1 per request; `reset` is above 0, never above 900 and never rises; `Cache-Control: no-store`. All four portals also sent `Strict-Transport-Security` and were served through the Railway edge.

## Answers to your seven points
1. **Health endpoint:** works on all four portals (HTTP 200 JSON message).
2. **Three sequential requests:** done, see the table.
3. **Status codes:** 12 of 12 were 200. No 429, 5xx or connection error.
4. **Headers and counters:** present on all four; counters decrease by one and are consistent within each portal.
5. **Window:** correct. The policy says 900 seconds, and `reset` counts down from 900 (900, 899, 897 over about 4 seconds). The `reset` value comes from the store's remaining lifetime, so the key lifetime is at most 900 s as designed. The earlier Admin TTL of about 2626 was **not reproduced** in the headers (maximum seen: 900).
6. **Unexpected behaviour:** none in this run. The earlier Admin pattern 599, 599, 598 did **not** repeat: now 599, 598, 597. Important: Admin's first request here started a fresh counter, so the counter from the 11:56 test had already expired (the window is 15 minutes). This run therefore neither explains nor disproves the earlier pattern.
7. **Evidence needed from you:** see below.

## What this result does NOT prove
- **These headers cannot tell Redis from the old in-memory store.** The previous code sent the same headers. A fresh counter (599) is also what a freshly deployed in-memory store would show. So the four PASS records show a correct rate-limit contract, **not** that Redis is the store. That is why the second record for each portal (TC-53-PROD-*-02, Redis store evidence) is **BLOCKED / NOT VERIFIED**, not PASS.
- What makes in-memory fallback unlikely: `RATE_LIMIT_REQUIRE_REDIS=true` makes the process refuse to start without `REDIS_URL`, and a Redis outage would remove the headers on the health route (fail open). This is an inference from the code and from the headers, not an observation of Redis.
- Not verified, and not tested because you excluded restarts and heavy tests: persistence after a restart, sharing between two replicas, and recovery after the 15-minute window in production.

## Evidence I need from you (all read-only; never paste the password)

**A. Railway deploy logs, one per service (Admin, Student, Lecturer, Lab Teacher).** Please paste, with any secret replaced by `***`:
1. The deployment's commit SHA shown in the Railway deployment details (expected: Admin `19343f0`, the other three `ddc3c9d`).
2. The start-up line `[rate-limit] Redis connected: shared rate-limit store active.` (with its time stamp), and any line that mentions an in-memory fallback, `Redis error`, `ECONN`, `ENOTFOUND` or `NOAUTH`. If there is none, say "none".
3. The number of replicas of the service (Settings, Deploy).

**B. Redis console (Railway, Redis service, Data tab or `redis-cli`).** Only these read-only commands:

```
DBSIZE
SCAN 0 MATCH cc:rl:* COUNT 200
```
Repeat `SCAN` with the returned cursor until it returns `0`. Then, for each key you see (at least one for each of `admin`, `student`, `lecturer`, `lab-teacher`):

```
GET <key>
TTL <key>
PTTL <key>
```
Do not run `DEL`, `FLUSHDB`, `FLUSHALL` or `KEYS *` on a large database. The client part of the key is my public IP address; you may replace it with `<client>` when you paste.

What I expect, if everything works: one key per portal with the prefix `cc:rl:<portal>:api:`, value `3` (my three requests), `TTL` at or below 900 and falling, `PTTL` equal to `TTL` times 1000 (plus a part of a second). **Timing:** my first counters were created at 12:52:29 to 12:52:49 UTC and expire 900 s later (about 13:07 to 13:08 UTC). If they have expired, tell me and I will send three more requests per portal (12 total) so you can read fresh keys.

C. Admin only: when you read the Admin key, please also paste its `TTL` and `PTTL` together, so we can finally settle the "2626" reading (it could have been a different command, a different key or milliseconds).

## Remaining failed or unverified scenarios (Group 07)
Group 07 now has 71 scenarios: 51 PASS, 12 FAIL, 7 BLOCKED, 1 N/A.

| Scenarios | State | Why |
|---|---|---|
| TC-53-{ADM,STU,LEC,LAB}-03 and -04, TC-54-{ADM,STU,LEC,LAB}-03 (12) | FAIL (original in-memory evidence) | Not rerun. They need a restart and a second instance with a real Redis; restart and replica changes are excluded for now. Can be closed in production only with your approval. |
| TC-53-PROD-{ADM,STU,LEC,LAB}-02 (4) | BLOCKED (NOT VERIFIED) | Railway log and Redis console evidence not yet supplied. |
| TC-53-ALL-08 | BLOCKED | Key isolation per portal. Can be satisfied by the console output in B (four prefixes, independent counters). |
| TC-54-ALL-SUP-02, TC-54-ALL-SUP-03 | BLOCKED | Supabase provider limits and a mailbox that can receive mail (unchanged). |

F-G07-01 stays **OPEN** until B shows the keys and, with your approval, persistence after one restart and sharing between instances are shown or the replica count is documented as 1.


---

# Update 2026-12-05 13:03 UTC: Redis console evidence supplied by the owner

The owner ran read-only commands in the production Redis console and reported seven keys. I did not access Redis; the output is owner-supplied (`production-verification-all-portals/redis-console-evidence.json`). Recorded in `RUN-20261205T130321Z-G07` and `RUN-20261205T130343Z-G07`.

## Per portal, recorded separately

| Portal | Redis connection and key creation (-03) | Counter value (-04) | TTL (-05) | Railway log, commit SHA, replicas (-02) |
|---|---|---|---|---|
| Admin | **PASS** key `cc:rl:admin:api:79.127.178.82` exists | **PASS** 3 (3 requests sent) | **PASS** 530 s (first request 12:52:29) | BLOCKED, not supplied |
| Student | **PASS** key `cc:rl:student:api:79.127.178.82` | **PASS** 3 | **PASS** 536 s (first request 12:52:36) | BLOCKED, not supplied |
| Lecturer | **PASS** key `cc:rl:lecturer:api:79.127.178.81` | **PASS** 3 | **PASS** 543 s (first request 12:52:42) | BLOCKED, not supplied |
| Lab Teacher | **PASS** key `cc:rl:lab-teacher:api:79.127.178.81` | **PASS** 3 | **PASS** 550 s (first request 12:52:49) | BLOCKED, not supplied |

What this proves: each backend connected to the production Redis and wrote its counter there (the key exists under its own prefix). The counter was created by the first request and incremented twice (value 3). The TTL is within the 900 s window. **The TTL values are exactly what the design predicts:** TTL = first request + 900 s minus the time of the reading. If I compute the reading time from each portal, I get 12:58:39.3, 12:58:40.0, 12:58:39.6 and 12:58:39.2, so all four agree within one second (integer TTL). That is one consistent snapshot, and it confirms the key lifetime is 900 s. The earlier "2626" reading was therefore not a property of these keys (most likely another command or unit; still unexplained, not reproduced).

The in-memory fallback is now ruled out for this test: process memory cannot create a Redis key.

## Portal namespaces (TC-53-PROD-ALL-01 PASS; TC-53-ALL-08 stays BLOCKED)
Four distinct prefixes, and each counter holds only its own portal's 3 requests (a shared counter would show 12). That proves the portal-level separation. It does **not** prove separation of the limiters inside one portal (auth, upload, OTP): no such key exists because those routes were not used. So TC-53-ALL-08 stays BLOCKED, with the reason updated to say what is and is not supported.

## New result that needs your attention: the key's client part is not my address (TC-53-PROD-ALL-02 FAIL)
- The key name is `cc:rl:<portal>:api:<client>`, and `<client>` should be the caller's address. My machine's public IPv4 is `197.134.*.*` (checked with an address-echo service from both curl and node; both agree). The keys show **79.127.178.82** (Admin, Student) and **79.127.178.81** (Lecturer, Lab Teacher).
- So the limiter was keyed by an address that is not mine. These are two neighbouring addresses; the most likely explanation is that they belong to the Railway edge or proxy layer. **This is a hypothesis, not confirmed.** I cannot see the raw `X-Forwarded-For` that the application receives.
- Why it matters if confirmed: the application uses `trust proxy 1` and takes the last `X-Forwarded-For` entry. If Railway adds one more hop than the code assumes, every user who arrives through the same edge address shares **one** bucket per portal: 600 requests for everybody per 15 minutes on the API, and only 10 per 15 minutes for the authentication routes. One heavy or hostile user could then exhaust the limit for all other users behind that address (collective throttling), and per-client limiting would not exist. This behaviour is **not caused by Redis**: the key function is the same as before Redis. My isolated test TC-53-*-02 passed because my edge emulator appends exactly one client address; production shows the real chain is different. I am recording that as a gap in my test model, not hiding it.
- Cheap confirmation without any code change: send three `GET /api/health` to one portal from **a different network** (for example a phone on mobile data) and read the same key again. If the key keeps the same name and its value rises (for example from 3 to 6), the bucket is shared across clients and the hypothesis is confirmed. If a new key with the phone's own address appears, the hypothesis is wrong.
- Not done: no application change (excluded). The fix, if confirmed, would be to count the correct number of proxy hops or to take the client address from the header the platform documents; it needs your approval and an isolated test with a two-hop edge emulator first.

## The three `100.64.0.1` keys (TC-53-PROD-ALL-03 BLOCKED)
Value 1 each. I did not send them: my requests carry my own address, and 12 requests account for the four 3-counters. `100.64.0.0/10` is shared address space used for provider-internal traffic, so a platform healthcheck or internal probe that reaches the app without a forwarded address is a likely source (value 1 would fit one probe each). **Hypothesis only.** To establish it I need: the full names of these three keys (which portal prefix), their TTL and PTTL, and the healthcheck path and interval configured on each Railway service. They also tell us something useful: if they are healthchecks to `/api/health`, those requests use the same 600/15 min counter, which is harmless at one request per window but would matter if the interval were short.

## Still open for F-G07-01
1. Restart persistence: **not tested** (excluded). The original FAIL records for TC-53/54 -03 stay.
2. Multi-instance sharing: **not tested**; the replica count is unknown (needs Railway).
3. Railway log line and deployed commit per service (TC-53-PROD-*-02).
4. Per-limiter key separation (TC-53-ALL-08).
5. New: F-G07-03 client identity key (below in the findings file).
