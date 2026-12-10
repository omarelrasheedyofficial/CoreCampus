# Rollout of `CLIENT_IP_SOURCE=x-real-ip` to Student, Lecturer and Lab Teacher (commit 959f573)

Group 07 only. Admin is verified in production (deployment 9d6520d5; see `ADMIN-DEPLOY-AND-VERIFY-959f573.md`). Do the portals one at a time, in this order: Student, Lecturer, Lab Teacher. Each needs your go. I send no request myself.

Source is identical in all four backends (`src/config/clientIp.js`, `app.js` block), so no new regression run is needed.

## Per portal (about 10 minutes)
**1. Boundary check (Railway, read-only).** On that service's Settings > Networking: public HTTP domain only, **no TCP Proxy**. The environment list is already verified (Admin, Student, Lecturer, Lab Teacher, Redis only); re-check it only if a service was added. Send one screenshot of the Networking panel.

**2. Deploy.** Set the service source branch to `fix/client-ip-trusted-proxies` (commit `959f573`) and add `CLIENT_IP_SOURCE=x-real-ip` in the same change, so there is one deployment. (Admin was done in two steps; the default-mode step is already proven by Admin's 22ac7951.)

**3. Startup log.** Send the deploy log. Required lines:
- `[client-ip] source: X-Real-IP (CLIENT_IP_SOURCE=x-real-ip)`
- `[rate-limit] Redis connected: shared rate-limit store active.`
- PostgreSQL connected, healthcheck `[1/1]` succeeded.
If the process exits with a message about `CLIENT_IP_SOURCE`, the value is misspelt: fix it, do not widen anything.

**4. Production check, one request per network.** `GET https://campuscore-<portal>-production.up.railway.app/api/health` once from the PC network and once from mobile. **Send each only once**; if the Redis scan shows no key yet, wait about 10 seconds and rescan before resending (Admin's mobile counter reached 2 because of a resend).

**5. Read-only Redis check** (prefix `student`, `lecturer` or `lab-teacher`):
```bash
export REDISCLI_AUTH="$REDIS_PASSWORD"
redis-cli --scan --pattern 'cc:rl:<portal>:api:*' | while read -r key; do
  echo "$key"; redis-cli GET "$key"; redis-cli TTL "$key"
done
```
Mask the client addresses to the last octet before sending any screenshot.

## Pass / fail
- **Pass:** two keys ending in your two client addresses; no key ending in an edge address (`79.127.178.x`); client values 1 (or a resend you state); TTL at most 900. A `...:100.64.0.1` healthcheck key may also exist.
- **Fail:** a key ends in an edge address, or both networks share one key. Send me the output and change nothing else.

## Rollback (per portal)
Delete the `CLIENT_IP_SOURCE` variable (service restarts with `trust proxy 1`, the previous behaviour). Redeploying the earlier branch is not needed for that.

## What I do after each portal
Record the result as a new retest record (originals untouched), regenerate reports, update the checklist counts. When all four portals pass, TC-53-PROD-ALL-02 and -04 are recorded PASS; until then they stay BLOCKED with Admin PASS noted.

## Residual assumptions (documented, accepted)
- Private-network trust: any service in the Railway environment could forge `X-Real-IP` over `*.railway.internal`. The environment holds only the five known services.
- Railway gives no contract for edge behaviour ("subject to change"); the middleware falls back to the socket peer when `X-Real-IP` is missing or invalid, which gives the old edge-address behaviour, never a forgeable value.
- Edge Rules and the full commit SHA are not verified.

## Student result (2026-12-05, owner evidence)
Deployment `821e7ace` (Active, 23:09 GMT+2): Networking shows the public domain and private networking only, no TCP Proxy; startup log `[client-ip] source: X-Real-IP (CLIENT_IP_SOURCE=x-real-ip)`, Redis connected, PostgreSQL connected, healthcheck `[1/1]` succeeded.
Redis, final scan: `cc:rl:student:api:197.134.192.x` value 1 TTL 772 (PC); `...196.154.52.x` value 1 TTL 853 (mobile); `...100.64.0.1` value 2 TTL 584 (healthcheck fallback). An earlier scan (PC key 1, TTL 875; healthcheck 2, TTL 688) preceded the mobile request. Two client keys, no edge-address key, TTL at most 900: **PASS**, recorded as TC-53-PROD-STU-08 (`RUN-20261205T211421Z-G07`). Full commit SHA not displayed (carried forward). Admin was recorded the same way as TC-53-PROD-ADM-08 (`RUN-20261205T211418Z-G07`). Next: Lecturer.

## Lecturer result (2026-12-05, owner evidence)
Deployment `385474aa` (Active, 23:16 GMT+2): no TCP Proxy in Networking; startup log `[client-ip] source: X-Real-IP (CLIENT_IP_SOURCE=x-real-ip)`, Redis and PostgreSQL connected, healthcheck `[1/1]` succeeded. Final scan: `cc:rl:lecturer:api:197.134.192.x` 1 TTL 870 (PC); `...196.154.52.x` 1 TTL 836 (mobile); `...100.64.0.1` 1 TTL 772 (healthcheck fallback). An earlier scan (mobile 1 TTL 892, healthcheck 1 TTL 828) preceded the PC request. No edge-address key, TTL at most 900: **PASS**, recorded as TC-53-PROD-LEC-08. Full commit SHA not displayed. Next: Lab Teacher.

## Lab Teacher result and rollout closed (2026-12-05, owner evidence)
Deployment `a341ea1b` (Active, 23:20 GMT+2): no TCP Proxy; `[client-ip] source: X-Real-IP (CLIENT_IP_SOURCE=x-real-ip)`; Redis and PostgreSQL connected; healthcheck `[1/1]` succeeded. Final scan: PC key 1 TTL 843, mobile key 1 TTL 882, `100.64.0.1` key 1 TTL 786; an earlier scan (healthcheck 1 TTL 837, PC 1 TTL 894) preceded the mobile request. **PASS**, TC-53-PROD-LAB-08 (`RUN-20261205T212410Z-G07`). All four portals PASS, so TC-53-PROD-ALL-02/-04 recorded PASS (`RUN-20261205T212413Z-G07`).
