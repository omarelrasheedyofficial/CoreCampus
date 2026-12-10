# F-G07-03 production diagnostic: results so far (Admin only, probes P1 and P3)

Date 2026-12-05. Build: `diagnostic-client-ip-logging` (`f3b9e4f`, log-only, `CLIENT_IP_DIAGNOSTICS=true`). No application code, `trust proxy`, key generator, threshold or other service was changed. Probes P2 (second network) and P4 (forged `X-Real-IP`) are **not yet run**. The original FAIL records TC-53-PROD-ALL-02 and -04 are unchanged. Screenshots: `ADMIN-REDIS-DEPLOY/f-g07-03-diagnostic/` (client network blacked out; unredacted copies in `07-monitoring-rate-limiting/evidence/persistence/private-unredacted/`, not for submission). Records: `TC-53-PROD-DIAG-P1` PASS, `TC-53-PROD-DIAG-P3` BLOCKED.

## 1. Observed (in the screenshots)
| Log line | Request | Socket peer | `X-Forwarded-For` (one header line) | `X-Real-IP` | `req.ip` | Key fingerprint |
|---|---|---|---|---|---|---|
| n=1, 17:45:51.984Z | no request ID, no edge (start-up check) | `100.64.0.x` | absent | absent | `100.64.0.x` (= peer) | 3745fe18bbdf |
| n=2, 17:48:24.989Z, `YFsjGRitQlSeNLPng4a9AQ`, edge `cdg1` (P1) | normal | `100.64.0.x` | [client (fp 8d4d037fece6), edge `79.127.178.x` (fp d8f193db53fd)] | = client (entry 0) | `79.127.178.x` (= entry 1, fp d8f193db53fd) | d8f193db53fd |
| n=3, 17:54:55.696Z, `k5f7xKBRQnCkxTrKqmzx2A`, edge `cdg1` (P3) | forged `X-Forwarded-For: 192.0.2.10` (owner statement) | `100.64.0.x` | [client (fp 8d4d037fece6), edge `79.127.178.x` (fp a23b758f4691)] | = client (entry 0) | `79.127.178.x` (= entry 1, fp a23b758f4691) | a23b758f4691 |

`trustProxySetting: 1`, `rateLimitKeyEqualsRealIpFp: false`, no `Forwarded` and no `CF-Connecting-IP` header in all lines. Postman for P3: HTTP 200, `RateLimit limit=600, remaining=599, reset=900`.

## 2. Same execution?
- **P1:** yes, shown. The log line `YFsjGRitQlSeNLPng4a9AQ` equals the `X-Railway-Request-Id` in the Postman response-headers screenshot.
- **P3 response / log correlation: confirmed (update).** The Postman response-header screenshot `FG0703_P3_postman_response-header_request-id-k5f7.png` shows `X-Railway-Request-Id: k5f7xKBRQnCkxTrKqmzx2A`, identical to `requestId` of log line n=3 (17:54:55.696Z). **Still missing:** the Postman request Headers tab showing `X-Forwarded-For: 192.0.2.10` enabled (only the response row was received; the request page screenshot with 6 default headers belongs to P1). Without it the log does not show that the forged header was sent, so P3 stays BLOCKED.

## 3. Was the forged value overwritten? (inference, conditional)
Observed: `192.0.2.10` appears nowhere (no entry of class "documentation", only two public entries and `X-Real-IP` = the client). If the header was sent, the edge **discarded** it and rebuilt the chain as [client, edge]; it was neither kept nor appended. The log cannot tell "overwritten" from "never sent", which is why P3 is BLOCKED and not PASS. P4 (forged `X-Real-IP`) is still needed before `X-Real-IP` can be trusted: P3 says nothing about it.

## 4. What this shows about `trust proxy 1` and the key
- **Observed, direct:** the rate-limit key fingerprint equals the fingerprint of the **second** `X-Forwarded-For` entry (the edge address), not of the client, and `req.ip` is that same entry. This confirms the root cause of F-G07-03 on Admin: `trust proxy 1` trusts only the socket peer (`100.64.0.x`), so `proxy-addr` takes the right-most `X-Forwarded-For` entry, which is Railway's own `79.127.178.x` address, as the "client".
- **Observed:** the same client (fp `8d4d037fece6`) got two different keys 6.5 minutes apart because the edge address differed (`d8f193db53fd`, then `a23b758f4691`). So the key follows the edge address, not the user; one user can be split over two buckets.
- **Inferred (high confidence, not yet observed with a second client):** two different users that pass the same edge address get the same key and share one bucket (600 API, 10 auth per 15 minutes). The P2 probe (second network) and any second-client reading would show it directly.
- **Observed, start-up line n=1:** a request without forwarding headers is keyed by the peer `100.64.0.x`. That is the likely origin of the three `100.64.0.1` keys (a Railway start-up/health check); the three keys' names and TTL were never supplied, so this is consistent, not proven.
- **Both the client address and the edge address are in the chain:** the client is entry 0 and equals `X-Real-IP`. A hop count of 2 (peer + edge) would make `req.ip` the client **if** every request has this two-entry shape.

## 5. What this means for the fix (nothing implemented)
| Option | Fit with the observations | Remaining risk / what must be verified |
|---|---|---|
| `trust proxy 2` | picks entry 0 = client in both observed requests | depends on a fixed chain of exactly [client, edge]; with a shorter chain (private-network caller, health check) it can return a forgeable value (a caller on the project's private network); needs P3 header proof and a second network |
| key from `X-Real-IP` (single valid address, fall back to `req.ip`) | `X-Real-IP` equals the client in both requests | safe only if the edge overwrites it: P4 required |
| keep `trust proxy 1` and key by user on authenticated routes | independent of the chain | unauthenticated routes still need an address |
Recommendation unchanged: wait for P3 proof, P4 and P2; then choose one change, test it in the isolated environment (extend the 13 simulated tests to the observed [client, edge] chain), roll out Admin first, and retest TC-53-PROD-ALL-02/-04 as new records.

## 6. Still needed
P2 (second network) and P4 (forged `X-Real-IP`) with Postman and log screenshots; P3 header and request-ID proof; Admin deployed SHA (`f3b9e4f8…`) confirmation; after the evidence, rollback (branch back to `admin-redis-rate-limiting`, remove `CLIENT_IP_DIAGNOSTICS`).


## 7. Update 2026-12-05 evening: P4, P2, P3 header proof and Admin deployment facts (owner-supplied Railway and Postman screenshots; images not stored in the workspace, values transcribed; the owner should save the originals as `FG0703_P4_*.png`, `FG0703_P2_*.png`, `FG0703_P3_request-header.png`, `ADM02_*.png` in `ADMIN-REDIS-DEPLOY/f-g07-03-diagnostic/`)
| Probe | Log line | Request | Client (fp) | XFF entries | X-Real-IP | `req.ip` / key fp | Reading |
|---|---|---|---|---|---|---|---|
| P4 forged `X-Real-IP: 192.0.2.20` | n=4, 18:17:54.317Z | `W2fSiV-tTn-TWRsjBhdwDg`, edge cdg1 | 197.134.192.0/24 (8d4d037fece6) | [client, edge 79.127.178.0/24 (d8f193db53fd)] | = client (entry 0); `192.0.2.20` appears nowhere | d8f193db53fd / d8f193db53fd | the edge replaced `X-Real-IP` with the client (one probe); key still the edge address |
| P2 second network (mobile) | n=5, 20:06:44.084Z | `Z1BgEMSyREOTaSSac9o55Q`, edge cdg1 | 196.154.52.0/24 (bd7e6538e6b8) | [client, edge 79.127.178.0/24 (a23b758f4691)] | = client (entry 0) | a23b758f4691 / a23b758f4691 | **a different client got the same key fingerprint a23b758f4691 that the first-network client (8d4d037fece6) got in n=3 (17:54:55Z)**: two distinct client addresses mapped to one Redis key |
| P3 header proof | n=3 | Postman Headers tab: `X-Forwarded-For` enabled, value `192.0.2.10` | | | | | forged value sent; edge discarded it (closed, TC-53-PROD-DIAG-P3 PASS; limitation: the image carries no URL/time) |

**What this adds.** Sharing of one key by two different client addresses is now **observed** (equal key fingerprint = equal key string), not inferred. It does not show two users decrementing one counter at the same moment (the Redis value was not read), but one key means one counter by construction. Also observed: the edge sets `X-Real-IP` itself, the peer is `::ffff:100.64.0.x` (IPv4-mapped, CGNAT range; the fix and its tests cover the mapped form), and the first-network edge address changed between n=2 and n=3 while the mobile request n=5 used the same edge fingerprint as n=3. TC-53-PROD-ALL-02 and -04 stay **FAIL** (they test the production behaviour; they change only after the fix is verified in production).

**Admin deployment (TC-53-PROD-ADM-02, partial).** Deployment `2c7feb12`, Active, production, branch `diagnostic-client-ip-logging`, root `/admin-portal`, 1 replica, region iad, healthcheck path `/api/health`, restart on failure (10 retries), log "Redis connected" at 19:45:51 GMT+2 (17:45:51Z) followed by diagnostic line n=1 (no request ID, no edge, no forwarding headers, peer and `req.ip` `::ffff:100.64.0.x`): a request without edge headers right after start, consistent with the Railway healthcheck on `/api/health`, and the likely origin of the `100.64.0.1` keys (TC-53-PROD-ALL-03 stays BLOCKED: the three keys themselves were never shown). Not displayed: the full commit SHA (the deployment message equals commit `f3b9e4f`'s first line, consistent not proven). Healthcheck interval: not a requirement (Railway healthchecks are deployment-time checks, one attempt). TC-53-PROD-ADM-02 stays BLOCKED for those two items. Because Admin has one replica, a production multi-replica test is not possible without adding one.
