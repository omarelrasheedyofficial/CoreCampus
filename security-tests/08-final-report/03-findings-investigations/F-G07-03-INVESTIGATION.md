# F-G07-03 investigation: which address does the rate limiter count?

Date: 2026-12-05. Scope: all four portals. Nothing was changed in application code, Railway, Redis or production. No production request was sent for this investigation (only the 12 `GET /api/health` requests of earlier today are used as evidence). Evidence: `07-monitoring-rate-limiting/evidence/f-g07-03/client-ip-experiment.json`, run `RUN-20261205T131555Z-G07`.

## 1. Conclusion in one place

| Question | Answer | How sure |
|---|---|---|
| Does the application count a proxy (infrastructure) address instead of the caller's address? | **Very probably yes.** The key's client part was never my address (`197.134.*.*`) and it changed (`.82` then `.81`) for the same caller. | Strongly indicated, not proven (see 5) |
| Do different networks share one counter? | **Observed once (owner):** mobile data to Wi-Fi kept the same Redis key (value 4 to 6, section 5). That is one person on two networks, not two different users, and the cause is not yet established. | Observation plus open cause |
| Can a user bypass the limit by forging `X-Forwarded-For` or `X-Real-IP` today? | **Not in three modelled edge behaviours; unknown for the real edge.** There is a fourth behaviour, in which the edge leaves a caller-supplied `X-Forwarded-For` untouched and adds its own value only when none exists. In that case a lone forged entry becomes `req.ip` (Express design) and the limit is bypassable. Real requests do get an infrastructure address, which suggests the edge writes the header, but only a spoof probe can show what it does with a forged one. | Open; the controlled probe decides |
| Which header carries the real client address on Railway? | **Unknown.** Railway documents `X-Real-IP`; forum answers say the edge overwrites it and `X-Forwarded-For`, but also say there is no fixed hop count; user reports say infrastructure addresses sometimes appear. | Documentation gap |
| Is a fix safe to apply now? | **Not blindly.** The two obvious fixes (more hops, trust `X-Forwarded-For`) are bypassable if the edge only appends. First measure what the application really receives (a log-only step), then choose. | Decision rule in section 8 |

## 2. What the code does (all four portals, identical)

Source inspection, record `TC-53-SRC-ALL-01` (PASS):
- `app.js` in each portal: `if (env.isProduction) app.set('trust proxy', 1);`
- `config/security.js` (byte-identical in the four portals): `apiLimiter` (600), `uploadLimiter` (40), `authLimiter` (10) all use the library's **default key**, which is `request.ip`. Only the Admin OTP limiter uses a custom key (`authUserId`, immune to this problem).
- No code reads `X-Real-IP` or `Forwarded`.
- `req.ip` is also what is stored as the client address in the failed-login audit record (`recordFailedLogin(body, req.ip)`) and in the error log. If `req.ip` is an infrastructure address, **the audit trail's address is wrong as well** (inference from the same cause; the audit table was not read).

## 3. How `req.ip` is computed (Express 5.3, `proxy-addr` 2.0.8, `express-rate-limit` 8.7.4)

`trust proxy 1` means "trust exactly one proxy: the machine that opened the TCP connection to the application". Express then takes the **right-most** entry of `X-Forwarded-For` as the client (the entry that this one trusted proxy wrote). With no `X-Forwarded-For`, `req.ip` is the TCP peer. The library then keys on that string (IPv6 addresses are grouped by /56).

Local experiment, section A of the result file (documentation addresses):

| Headers the app receives | `req.ip` | Real client? |
|---|---|---|
| none (healthcheck-like) | peer address | no |
| `XFF: client` (edge overwrote with one address) | client | **yes** |
| `XFF: client, edge` (one more hop appended its address) | edge | **no** |
| `XFF: forged, client` | client | yes |
| `XFF: forged, client, edge` | edge | no |

This reproduces both observations from production: keys with an infrastructure address, and the `100.64.0.1` keys (a request with no `X-Forwarded-For` falls back to the peer address, which is how a platform healthcheck would arrive; that origin remains a hypothesis).

Library safety checks (read in the installed code): it throws a validation error if `trust proxy` is `true` ("trivially bypass"), if `X-Forwarded-For` is present while `trust proxy` is `false`, and if a `Forwarded` header is present and ignored (`ERR_ERL_FORWARDED_HEADER`). These errors are written to the log (once). **A line containing `ERR_ERL_` in the Railway logs is direct evidence of what the edge sends.**

## 4. What Railway documents and what it does not

- Official page ([Public networking: specs and limits](https://docs.railway.com/networking/public-networking/specs-and-limits.md)): lists `X-Real-IP` as the client's remote IP, `X-Forwarded-Proto`, `X-Forwarded-Host` and others. It does **not** mention `X-Forwarded-For` and says the information may change at any time.
- Forum posts (staff-endorsed in places, unlabeled in others; not documentation): the edge **overwrites** `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host` for public traffic; use `X-Real-IP` for rate limiting; there is **no guaranteed hop count** and no published address ranges for the proxy peers (the `100.64.0.0/10` range seen is not stable); no signed forwarding header exists. See [Station thread on the client-address headers](https://station.railway.com/questions/which-client-address-headers-does-the-ra-fb9e36d7), [trust proxy 1 on Railway](https://station.railway.com/questions/express-trust-proxy-1-can-railway-in-66578809), [Edge layer showing its own IP in X-Forwarded-For](https://station.railway.com/questions/edge-cdn-layer-leaking-its-own-ip-as-cli-1ce29b05), [authoritative client-IP contract](https://station.railway.com/questions/need-authoritative-railway-client-ip-p-b7a7b4bd).
- Requests that arrive over the private network (`*.railway.internal`) skip the edge, so other services in the same project could send any forwarding header (forum statement). Our four backends and Redis are the only services I know of in that environment.
- The Express documentation on [proxies](https://expressjs.com/en/guide/behind-proxies) and the express-rate-limit page on [troubleshooting proxy issues](https://github.com/express-rate-limit/express-rate-limit/wiki/Troubleshooting-Proxy-Issues) both warn that a wrong hop count either makes the limit effectively global or lets clients forge their address.

Reading: Railway's own claim (edge overwrites) is plausible and repeatedly stated, but it is a forum guarantee, not a contract. This is why I do not recommend trusting any forwarded header before measuring. The measurement package is in `F-G07-03-DIAGNOSTIC-PACKAGE.md` (log-only diagnostic on a local branch, automated tests, and the exact Postman probe).

## 5. The evidence from production, and its limits

| Observation | Source | What it shows | What it does not show |
|---|---|---|---|
| Keys carry `79.127.178.82` (Admin, Student) and `79.127.178.81` (Lecturer, Lab Teacher); my public address is `197.134.*.*` (curl and node agree) | Redis console (owner) and my checks | The counted address is not the caller's address | Which header it came from |
| The same caller, seconds apart, produced two different key parts | same | The key is not a stable identity of the caller; consistent with a load-balanced infrastructure address | That other users get the same value |
| The Admin key later ended in `.81` and its value was 4 (previous key `.82`, since expired) | owner message | The infrastructure address changes over time; consistent with the above | Who sent the 4 requests; the requester is not identified, so this is **not** evidence about a second client |
| Three keys `100.64.0.1`, value 1 | owner | Requests with no forwarded address reached the app | Their source (healthcheck is a hypothesis) |

So the root cause chain is: (1) the app counts `req.ip`; (2) `req.ip` is not the caller's address in production; (3) therefore the key is probably an edge address. The network-change sequence below adds a direct observation for step 4.

### Network-change sequence (owner, exact)
1. Requests to the Admin production `/api/health` were made over **mobile data**; the Redis counter reached **4**.
2. Mobile data was switched off and the device connected to **Wi-Fi**.
3. The same endpoint was opened and refreshed twice.
4. The Redis key stayed `cc:rl:admin:api:79.127.178.81` and its value rose from **4 to 6**.

Observed: the **same key was used across a network change**. That is recorded as `TC-53-PROD-ALL-04` **FAIL** (a different network did not get a different counter). Not established: whether the two connections really had the same public outgoing address (judged very unlikely for a mobile carrier and a home Wi-Fi) or whether the key is an infrastructure address. Together with my own requests from a third network (never present in the key, key part `.82` and `.81`), the infrastructure explanation is by far the most likely, but it is still an inference until the diagnostic shows what the application receives. It is also one person on two networks, not two different users. The diagnostic below is built to decide it.

Two plausible header shapes give the same symptom with the current code, and I cannot tell them apart from outside: (H1) `X-Forwarded-For: client, edge`; (H2) `X-Forwarded-For: edge` only, with the client in `X-Real-IP`. The fix differs: H1 could be handled by counting hops, H2 only by reading `X-Real-IP`. Hop counting is fragile (no fixed count), so it is not my first choice.

## 6. Can a user bypass limits by forging headers? (TC-53-ALL-11, PASS)

Local model, limit 5, 20 requests with a **new forged address in both headers on every request**, three edge models. "Served" = answered 200. Full matrix in the result file.

| Key derivation | Edge overwrites | Edge adds a second hop | Edge only appends (worst case) | Per-client? |
|---|---|---|---|---|
| **Current: trust proxy 1, `req.ip`** | 5 of 20 served | 5 of 20 | 5 of 20 | yes, except when the edge adds a hop (then all users share) |
| `trust proxy true` | 5 | 5 | **20 of 20 (bypass)** | yes |
| `trust proxy 2` | 5 | 5 | **20 of 20 (bypass)** | yes |
| key = leftmost `X-Forwarded-For` | 5 | 5 | **20 of 20 (bypass)** | yes |
| key = `X-Real-IP` (valid single IP, else `req.ip`) | 5 | 5 | **20 of 20 (bypass)** | yes |

Meaning: **today nobody can bypass the limits with forged headers** (good), but the key may be coarse. Every alternative is per-client but becomes a trivial bypass if the edge does not overwrite the header it relies on. Railway says it does overwrite; it does not promise it in documentation. The safe path is therefore to **verify the overwrite on the real edge with a harmless probe** before relying on it (section 7, step 2). The library itself refuses `trust proxy true` for the same reason.

## 7. Practical impact today

- **Bypass:** none shown.
- **Availability (probable):** if the key is an infrastructure address, all users on the same address share, per portal, 600 API requests and 10 authentication-route requests per 15 minutes. A busy lecture start or one hostile user could cause 429 or (for authentication routes, fail-closed on Redis problems) refusals for everybody on that address. I have no production data on whether users already saw 429 responses: **please tell me if there were reports.**
- **Fairness:** one real client can be spread over two infrastructure addresses (`.81`, `.82`), so its effective budget could be doubled.
- **Audit and forensics:** the address stored in failed-login audit records and in error logs is probably the infrastructure address. Useful for nothing but "the request came through Railway".
- **Redis change:** none. The key function is the same as before Redis; Redis only made it visible.

## 8. Secure remediation plan (prepared, **nothing applied**)

Principles: never trust a forwarded value that a client could set; measure first; keep the current behaviour as the default and roll back with a single variable; one portal at a time; no `trust proxy true`.

**Step 0, no code (you, now):** (a) in the Railway log of any service search for `ERR_ERL_`; paste the lines; (b) open the service's HTTP logs for 2026-12-05 12:52:29 to 12:52:53 UTC and tell me whether a source-address field is shown and its value (I believe Railway shows one, but I have not seen it; it would be the edge's own view of the caller); (c) who sent the 4 requests behind the later Admin key (value 4)?

**Step 1, a log-only diagnostic (needs your approval to implement; no behaviour change):** a small middleware active only when `CLIENT_IP_DIAGNOSTICS=true`, which for the first 30 `GET /api/health` requests logs one JSON line with: number of `X-Forwarded-For` entries; for each entry its class (public, private, `100.64.0.0/10`, loopback) and the address **masked to /24**; whether `X-Real-IP` is present, its masked value and its position in the chain; whether `Forwarded` or `CF-Connecting-IP` is present; the class of the TCP peer. Then three requests from my machine, plus one **spoof probe**: `X-Forwarded-For: 192.0.2.1` and `X-Real-IP: 192.0.2.2` (documentation addresses) on `GET /api/health`. The log answers: which header carries the real caller (compare the masked value with my `197.134.*`), and whether a forged `X-Real-IP` or `X-Forwarded-For` survives. Then switch the variable off.

**Step 2, choose by the result:**

| Diagnostic shows | Action |
|---|---|
| `X-Real-IP` equals the real caller **and** the forged `X-Real-IP` was replaced | use `X-Real-IP` (single valid IP only, fall back to `req.ip` otherwise) |
| the real caller is the left-most `X-Forwarded-For` entry **and** a forged entry never appears at the position we read | acceptable only with an explicit position rule; otherwise prefer `X-Real-IP` |
| a forged value survives in the header we would use | **do not use it.** Keep `req.ip`; add defence in depth instead (below) |
| the header shows only infrastructure addresses | no header carries the caller: keep `req.ip`, use defence in depth, and ask Railway support for the contract |

**Proposed change (reference only, not applied; app code stays out of `security-tests`):** a new `config/clientIp.js` in each backend and a one-line change in the three limiters:
```js
// config/clientIp.js (proposal)
import net from 'node:net';
import { ipKeyGenerator } from 'express-rate-limit';
const HEADER = (process.env.RATE_LIMIT_CLIENT_IP_HEADER || '').trim().toLowerCase(); // empty = today's behaviour
export function clientAddress(req) {
  if (HEADER) { const v = req.get(HEADER); if (typeof v === 'string' && net.isIP(v.trim())) return v.trim(); }
  return req.ip;
}
export const clientKey = (req) => ipKeyGenerator(clientAddress(req));
// config/security.js: add  keyGenerator: clientKey  to rateLimit({...});  auth.controller / error.middleware: use clientAddress(req)
```
Default is unchanged. Enabling is `RATE_LIMIT_CLIENT_IP_HEADER=x-real-ip` per service; rollback is removing that variable. The single-IP check rejects lists and non-addresses; IPv6 is grouped by /56 as today.

**Defence in depth (valid whatever the diagnostic shows):**
1. Key authenticated API traffic by the signed-in user, not by address (the Admin OTP limiter already does). An address problem then cannot throttle other users on authenticated routes.
2. Keep an address-based limit only for unauthenticated routes, and size the shared limits for a university peak.
3. Do not expose a TCP proxy or public listener for the backends; keep the services' private-network exposure to the project's own services.

**Step 3, tests before production:** extend the isolated edge emulator to the three models above (overwrite, second hop, append), run the four real backends with the variable on and off: per-client counters, forged headers not served beyond the limit, fallback to `req.ip` when the header is missing or invalid. Then production, one portal at a time: three `GET /api/health` from my machine, owner reads the key: the client part must now equal my address; three more from a second network must create a **different** key (this also closes `TC-53-PROD-ALL-04`).

**Step 4, records:** `TC-53-PROD-ALL-02` changes from FAIL only after the production check above; `TC-53-PROD-ALL-04` likewise. F-G07-03 stays OPEN until then.

## 9. What I need from you
1. Step 0 (a), (b), (c) above, or tell me you prefer to go straight to step 1.
2. Approval to implement step 1 (log-only diagnostic) in the clone `D:\CoreCampus-Redis-Release` on a **new local branch** (not pushed, not main) so you can review the diff first.
3. Whether there were user reports of "Too many requests" in production.
