# Admin deployment and verification of commit 959f573 (approved: Admin only, `CLIENT_IP_SOURCE` unset first)

I have no Railway access (no CLI, no dashboard session), so the Railway clicks below are the owner's. Everything else (regression, evidence recording, retest records) is mine.

## Step A. Trust boundary (read-only, before activation; 3 screenshots, 2 minutes)
1. Admin service > Settings > **Networking**: public domain(s) only; **no TCP Proxy** listed. Screenshot.
2. Project canvas (Production environment): the list of services in that environment (expected: the four portals and Redis). Any other service in that environment must be trusted; otherwise move it to another environment. Screenshot.
3. Confirm Edge Rules/other ingress paths: none configured (or screenshot if any).
Source side (done by me): the backend listens on one HTTP port, serves only the API and the built SPA, and has no other listener.

## Step A results (owner screenshots, 2026-12-05, nothing changed; images not stored here, values transcribed; please save them as `ADMIN-BOUNDARY_*.png`)
| Check | Observed | Status |
|---|---|---|
| Public ingress | Admin > Networking > Public networking: one HTTP domain `campuscore-admin-production.up.railway.app`; the "Generate Domain / Custom Domain / **TCP Proxy**" buttons are offered, no TCP proxy entry is listed | verified for what the screenshot shows (the page below the Private Networking box was not captured) |
| Private networking | enabled: `campuscore-admin.railway.internal` (IPv4 and IPv6), "Ready to talk privately" | observed (this is the path that skips the edge) |
| Environment contents | Production canvas: `campuscore-lecturer`, `campuscore-student`, `campuscore-lab-teacher`, `campuscore-admin`, `Redis` (with `redis-volume`); all five Online; dashed lines show service references/connections | verified: no other service in the environment |
| Edge Rules / other ingress | not shown | **not verified** (low impact: Edge Rules only restrict access) |
**Remaining private-network trust assumption (accepted, documented):** the four other services can reach `campuscore-admin.railway.internal` and, because that path skips the edge, could send their own `X-Real-IP` and choose the Admin rate-limit bucket and audit address. Mitigating facts: all four are CampusCore's own services (three portals and a Redis); no backend source calls another portal or any `railway.internal` host (grep of `*/backend/src`: the only outbound `fetch` calls are the e-mail providers in `email.service.js`); Redis does not issue HTTP requests. The residual risk therefore requires a compromised sibling service, which already has far more power. The same exposure exists today with hop count 1. Review again if any service is ever added to this environment.
Result: the trust boundary is **acceptable for activation on Admin**, with that assumption and the unverified Edge Rules item recorded.

## Step B. Deploy 959f573 with the variable unset (essential owner action)
Admin service > Settings > Source: branch **`fix/client-ip-trusted-proxies`** (root `/admin-portal` unchanged) > deploy. Do not add `CLIENT_IP_SOURCE` yet. (This ends the diagnostic build `2c7feb12`.)
Expected deploy log: `[rate-limit] Redis connected ...` and **`[client-ip] source: default, trust proxy hop count 1`**. Send me the log lines and the new deployment ID. Behaviour must be unchanged (the key is still an edge address): I can confirm with one `GET /api/health` (no write).

## Step B result (owner screenshot and statement, 2026-12-05; nothing else changed)
Admin deployment **22ac7951**, branch `fix/client-ip-trusted-proxies` (owner statement; the screenshot shows the log only), healthcheck succeeded, `CLIENT_IP_SOURCE` unset. Deploy log, 22:50:42 GMT+2 (20:50:42Z): `Starting Container`, `> node src/server.js`, **`[client-ip] source: default, trust proxy hop count 1`**, `[rate-limit] Redis not ready at start; scripts will load on first use.` immediately followed by `[rate-limit] Redis connected: shared rate-limit store active.`, `Connected to PostgreSQL database`, `Administrator Portal API running on http://localhost:3000`, `Environment: production`. The `[client-ip]` line exists only in the candidate code (`959f573`), so the running code is the candidate; the full commit SHA is still not displayed (TC-53-PROD-ADM-02 keeps its limitation). Default mode = behaviour unchanged, as expected. The diagnostic build `2c7feb12` is replaced.
**Readiness for activation: yes** (Step A done, Step B shows the expected default line, Redis and database connected). Not verified and carried forward: Edge Rules; the full commit SHA.

## Step C. Activate (only after Step A is clean and B shows the default line)
Add variable **`CLIENT_IP_SOURCE=x-real-ip`** on the Admin service (Railway restarts it). Expected log: **`[client-ip] source: X-Real-IP (CLIENT_IP_SOURCE=x-real-ip)`**.

## Step D. Production check (two requests, one Redis read)
1. Network 1 (your PC) and network 2 (mobile): one `GET https://campuscore-admin-production.up.railway.app/api/health` each (Postman). I can send network 1 only if my egress differs from yours; it does not, so both are yours.
2. Within 1 minute, read-only: `redis-cli --scan --pattern 'cc:rl:admin:api:*'`, then `GET` and `TTL` of each key.
**Pass:** two keys ending in the two client addresses; none ending in an edge address (`79.127.178.x`); values 1; TTL <= 900. The key `...:100.64.0.x` from the deployment healthcheck may exist. Send me the output; I record the retest of TC-53-PROD-ALL-02/-04 (the two FAIL records stay in their runs; the latest status changes only if this passes).
**Fail:** a key still ends in an edge address: send it, do nothing else.

## Rollback
Delete `CLIENT_IP_SOURCE` (restart) restores the default; or redeploy the previous deployment (branch `diagnostic-client-ip-logging`).

## After Admin passes
Student, Lecturer, Lab Teacher the same way (A for each, B, C, D), one at a time, each on your approval.

## Step C result: activation of CLIENT_IP_SOURCE=x-real-ip (owner evidence, 2026-12-05)
- Deployment `9d6520d5` (Active), startup 22:53:38 GMT+2, replaces `22ac7951`. Owner states `CLIENT_IP_SOURCE=x-real-ip` was added on the Admin service only.
- Deploy log: `[client-ip] source: X-Real-IP (CLIENT_IP_SOURCE=x-real-ip)`, then `[rate-limit] Redis not ready at start; scripts will load on first use.` followed at once by `Redis connected: shared rate-limit store active.`, PostgreSQL connected, API running, production.
- Build log: healthcheck path `/api/health`, retry window 5m0s, `[1/1] Healthcheck succeeded!` (deployment-time check only).
- Not shown in the screenshots: branch and full commit SHA (carried forward as a limitation).
- Student, Lecturer and Lab Teacher untouched (variable unset, original behaviour).
- TC-53-PROD-ALL-02 / -04 remain FAIL until the two-network Redis check (Step D) passes. Nothing recorded as PASS yet.

## Step D result: two-network production check (owner Redis output, 2026-12-05)
Deployment 9d6520d5, one `GET /api/health` per network, read-only `SCAN`, `GET`, `TTL` by the owner (client addresses masked to /24 here; the unmasked screenshots are not stored in the workspace).
| Key | Network | Value | TTL |
|---|---|---|---|
| `cc:rl:admin:api:197.134.192.x` | PC / Wi-Fi | 1 | 847 |
| `cc:rl:admin:api:196.154.52.x` | mobile data | 2 | 682 |
| `cc:rl:admin:api:100.64.0.1` | Railway deployment healthcheck | 3 | 27 |

- **Key identity (the F-G07-03 criterion): met.** Two distinct keys, each ending in the caller address; no key ends in an edge address (`79.127.178.x`); both client TTLs are at most 900.
- **Open: mobile value 2, expected 1.** From the TTLs, the mobile key is about 165 s older than the PC key, so the mobile request came first (an earlier scan with only the mobile and healthcheck keys fits that). Redis does not record who incremented, the Admin logs show only startup lines, and `/api/health` writes no audit row, so existing evidence cannot say why. Candidates, all unverified: a second or retried request from the mobile client; another `/api` call from that address (for example an open Admin page). A second hit does not change the key identity.
- **Healthcheck key = 3:** fallback to the socket peer (no X-Real-IP on the internal healthcheck), accumulating deployment healthchecks within one 900 s window; expected, not a client key.
- **To close:** owner states how many requests the mobile sent and sends Railway HTTP/Network logs for 9d6520d5 around that time (no new request needed).
- **Recording:** new records `RUN-20261205T210405Z-G07` for TC-53-PROD-ALL-02 and -04 with status BLOCKED (not PASS) until the counter is explained. Original FAIL records are untouched. Student, Lecturer and Lab Teacher remain on the old behaviour.

### Step D addendum: counter explained (owner statement)
The owner sent the mobile health request twice because the first Redis scan showed no public mobile key, which accounts for the value 2 (not independently confirmed by server logs). Assessed against the original objectives (client-based key, separate buckets per network, no edge address as client key, TTL at most 900), all four are met on Admin; the extra request is a test-procedure effect, not a security failure. New record `RUN-20261205T210555Z-G07`. TC-53-PROD-ALL-02/-04 stay BLOCKED (Admin PASS, other three portals not yet activated). Rollout: `ROLLOUT-STUDENT-LECTURER-LAB-959f573.md`.
