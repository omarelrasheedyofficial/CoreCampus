# F-G07-03 diagnostic package: what does Railway really send to Express?

Date: 2026-12-05. Status: **prepared and tested locally; not pushed, not deployed.** Nothing was changed in production, Railway, Redis, `main`, `trust proxy`, the rate-limit key generator or any limiter. Group 08 not started.
Branch (local only): `diagnostic-client-ip-logging` in `D:\CoreCampus-Redis-Release`, commit `f3b9e4f8101c83f07cb99a55afefae22963670cf`, parent `ddc3c9d` (the commit the four services run). `origin/main` is still `b15a8e4`.
Related: `F-G07-03-INVESTIGATION.md` (root cause analysis and the network-change sequence).

## 1. Root cause analysis from the installed code (not assumptions)

Installed in all four backends (checked in each `node_modules`): Express **5.3.0**, express-rate-limit **8.7.4**, proxy-addr **2.0.8**.

1. `app.js` (all four): `if (env.isProduction) app.set('trust proxy', 1);`
2. Express `utils.compileTrust(1)` returns `function (a, i) { return i < 1; }`: only the address at position 0 is trusted, and position 0 is the **TCP peer** (the socket address).
3. `req.ip` is `proxyaddr(req, trust)`. `proxy-addr` builds the list `[socket peer, then X-Forwarded-For entries from right to left]`, walks it and **stops at the first address that is not trusted**. With one trusted hop that is: the peer is trusted, the next address (the **right-most `X-Forwarded-For` entry**) is the first untrusted one and becomes `req.ip`. If there is no `X-Forwarded-For`, `req.ip` is the peer. If it has exactly one entry, `req.ip` is that entry.
4. `req.ips` (for one trusted hop) is that single address; the socket peer is removed from it.
5. `config/security.js` (identical in the four portals): the API, upload and auth limiters pass no `keyGenerator`, so express-rate-limit uses its default: `ipKeyGenerator(request.ip)` (IPv6 grouped by /56, IPv4-mapped IPv6 reduced to IPv4). Nothing reads `X-Real-IP`, `Forwarded` or `X-Railway-Request-Id`. Only the Admin OTP limiter uses a custom key (`authUserId`).
6. The failed-login audit record and the error log store `req.ip` as the client address.

Consequence: the limiter key is **whatever address the platform places last in `X-Forwarded-For` (or the peer if the header is absent)**. Observed key parts `79.127.178.81` and `.82` are therefore either the last `X-Forwarded-For` entry or, if the header is absent, the peer. The `100.64.0.1` keys (value 1) fit "no header, key = peer". Which of these is true for real users is exactly what the diagnostic measures.

What the code can and cannot tell: it proves **how** the key is derived. It cannot tell **which header Railway fills with the real client** or whether Railway overwrites caller-supplied values. Those two facts are the open questions.

## 2. The diagnostic (log-only)

New module `admin-portal/backend/src/config/clientIpDiagnostics.js` (SHA-256 `b35d530044271b23a258554ffd7fab48cbb199cb3bfa25faf82988eeffc27994`) and two added lines in `admin-portal/backend/src/app.js`. **Admin backend only.** The other three portals are untouched and can receive the identical module later, after your approval.

Behaviour:
- Inactive unless the environment variable `CLIENT_IP_DIAGNOSTICS=true` is set. Without it the middleware only calls `next()`.
- Observes only `GET /api/health`, at most `CLIENT_IP_DIAGNOSTICS_MAX` lines per process (default 50, hard limit 500), then writes one "stopped" line.
- Placed right after `trust proxy`, before the limiter, so it also sees requests that are later rejected with 429.
- It **only reads** the request. It never changes `req`, `res`, headers, `trust proxy`, the key generator or any limiter, never blocks, and swallows its own errors.
- One JSON line per request with: time; Railway request id (`X-Railway-Request-Id`, for correlation); edge region; the trust-proxy setting; `req.ip`; `req.ips`; the socket peer; every `X-Forwarded-For` entry in order with the count of header lines; `X-Real-IP` with flags "equals req.ip" and "equals which X-Forwarded-For entry"; presence of `Forwarded` and `CF-Connecting-IP`; `X-Forwarded-Proto`; and a **fingerprint of the exact rate-limit key** the default key generator derives (plus whether it equals the key `X-Real-IP` would give).
- **Privacy:** each address is written only as **masked** (IPv4 /24, IPv6 /48) plus a 12-hex **HMAC fingerprint** made with a random key that exists only in the running process (never logged, lost at restart). Fingerprints let you see "same or different" without exposing an address. It never reads or logs cookies, `Authorization`, tokens, OTP codes, request bodies, the query string or any header not listed above. It does not touch Redis and no Redis credential is involved.

## 3. Exact change (git diff `ddc3c9d..HEAD`)

Files modified: **2** (1 new, 1 edited). `git diff --stat`: `app.js` +2, `clientIpDiagnostics.js` +94 (new). Review it yourself with:

```powershell
git -C D:\CoreCampus-Redis-Release diff ddc3c9d..diagnostic-client-ip-logging
```

```diff
diff --git a/admin-portal/backend/src/app.js b/admin-portal/backend/src/app.js
index ec33fa5..6ab568e 100644
--- a/admin-portal/backend/src/app.js
+++ b/admin-portal/backend/src/app.js
@@ -6,6 +6,7 @@ import cors from 'cors';
 import { env } from './config/env.js';
 import { testConnection } from './config/db.js';
 import { apiLimiter, securityHeaders } from './config/security.js';
+import { clientIpDiagnostics } from './config/clientIpDiagnostics.js';
 import { errorHandler, notFound } from './middleware/error.middleware.js';
 import { authenticate } from './middleware/auth.middleware.js';
 import authRoutes from './modules/auth/auth.routes.js';
@@ -23,6 +24,7 @@ const app = express();
 
 app.disable('x-powered-by');
 if (env.isProduction) app.set('trust proxy', 1);
+app.use(clientIpDiagnostics); // TEMPORARY log-only diagnostic (F-G07-03); inactive unless CLIENT_IP_DIAGNOSTICS=true
 app.use(securityHeaders());
 app.use(cors({ origin: env.clientUrl || false }));
 app.use(express.json({ limit: '100kb' }));
diff --git a/admin-portal/backend/src/config/clientIpDiagnostics.js b/admin-portal/backend/src/config/clientIpDiagnostics.js
new file mode 100644
index 0000000..5da189b
--- /dev/null
+++ b/admin-portal/backend/src/config/clientIpDiagnostics.js
@@ -0,0 +1,94 @@
+// TEMPORARY, LOG-ONLY diagnostic for F-G07-03: which client address does the platform really give to Express?
+// It only READS the request. It never changes req, res, headers, trust proxy or the rate-limit key, and it never blocks a request.
+// Disabled unless CLIENT_IP_DIAGNOSTICS=true. Only GET /api/health is observed, at most CLIENT_IP_DIAGNOSTICS_MAX lines per process (default 50).
+// Privacy: no address is written in full. Each address is written masked (IPv4 /24, IPv6 /48) plus a short HMAC fingerprint made with a random key that
+// exists only in this process (it is never logged or stored), so two lines can be compared for equality but an address cannot be recovered.
+// Only the headers named below are read. Cookies, Authorization, request bodies, tokens and the query string are never read or logged.
+import crypto from 'node:crypto';
+import net from 'node:net';
+import { ipKeyGenerator } from 'express-rate-limit';
+
+const ENABLED = process.env.CLIENT_IP_DIAGNOSTICS === 'true';
+const parsedMax = Number.parseInt(process.env.CLIENT_IP_DIAGNOSTICS_MAX ?? '50', 10);
+const MAX = Number.isInteger(parsedMax) && parsedMax > 0 && parsedMax <= 500 ? parsedMax : 50;
+const KEY = crypto.randomBytes(32); // per-process, never logged
+let logged = 0;
+let announcedStop = false;
+
+const fp = (value) => (value == null || value === '' ? null : crypto.createHmac('sha256', KEY).update(String(value)).digest('hex').slice(0, 12));
+
+function classify(ip) {
+  const v = net.isIP(ip);
+  if (!v) return 'invalid';
+  if (v === 6) {
+    const lower = ip.toLowerCase();
+    if (lower === '::1') return 'loopback';
+    if (lower.startsWith('::ffff:')) return `mapped-v4:${classify(lower.slice(7))}`;
+    if (lower.startsWith('fe80')) return 'link-local';
+    if (/^f[cd]/.test(lower)) return 'private';
+    if (lower.startsWith('2001:db8')) return 'documentation';
+    return 'public';
+  }
+  const [a, b, c] = ip.split('.').map(Number);
+  if (a === 127) return 'loopback';
+  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
+  if (a === 100 && b >= 64 && b <= 127) return 'cgnat-100.64/10';
+  if (a === 169 && b === 254) return 'link-local';
+  if ((a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return 'documentation';
+  return 'public';
+}
+
+function mask(ip) {
+  const v = net.isIP(ip);
+  if (v === 4) return `${ip.split('.').slice(0, 3).join('.')}.0/24`;
+  if (v === 6) {
+    if (ip.toLowerCase().startsWith('::ffff:') && net.isIP(ip.slice(7)) === 4) return `::ffff:${mask(ip.slice(7))}`;
+    const groups = ip.split('::')[0].split(':').filter(Boolean);
+    return `${groups.slice(0, 3).join(':') || '0'}::/48`;
+  }
+  return 'invalid';
+}
+
+const describe = (ip) => (ip == null || ip === '' ? null : { masked: mask(ip), class: classify(ip), fp: fp(ip) });
+const headerLines = (req, name) => { const raw = req.rawHeaders || []; let n = 0; for (let i = 0; i < raw.length; i += 2) if (String(raw[i]).toLowerCase() === name) n += 1; return n; };
+const single = (req, name) => { const v = req.headers[name]; return typeof v === 'string' ? v : null; };
+
+export function clientIpDiagnostics(req, res, next) {
+  try {
+    if (ENABLED && req.method === 'GET' && req.path === '/api/health') {
+      if (logged < MAX) {
+        logged += 1;
+        const xffRaw = single(req, 'x-forwarded-for');
+        const xff = xffRaw ? xffRaw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10) : [];
+        const realIp = single(req, 'x-real-ip');
+        const limiterKey = ipKeyGenerator(req.ip); // exactly what the default express-rate-limit key generator derives from req.ip (read only)
+        const line = {
+          event: 'client-ip-diagnostic', n: logged, at: new Date().toISOString(),
+          requestId: (single(req, 'x-railway-request-id') || '').slice(0, 64) || null,
+          edge: (single(req, 'x-railway-edge') || '').slice(0, 16) || null,
+          trustProxySetting: req.app.get('trust proxy'),
+          reqIp: describe(req.ip),
+          reqIps: (req.ips || []).slice(0, 10).map(describe),
+          socketPeer: describe(req.socket?.remoteAddress),
+          xForwardedFor: { headerLines: headerLines(req, 'x-forwarded-for'), entries: xff.map(describe) },
+          xRealIp: { headerLines: headerLines(req, 'x-real-ip'), value: describe(realIp), equalsReqIp: realIp != null && realIp.trim() === req.ip, equalsXffEntry: realIp == null ? null : xff.map((e) => e === realIp.trim()) },
+          forwardedHeaderPresent: headerLines(req, 'forwarded') > 0,
+          cfConnectingIpPresent: headerLines(req, 'cf-connecting-ip') > 0,
+          xForwardedProto: (single(req, 'x-forwarded-proto') || '').slice(0, 8) || null,
+          rateLimitKeyFp: fp(limiterKey),
+          rateLimitKeyEqualsRealIpFp: realIp != null && net.isIP(realIp.trim()) ? fp(ipKeyGenerator(realIp.trim())) === fp(limiterKey) : null,
+        };
+        console.log(JSON.stringify(line));
+      } else if (!announcedStop) {
+        announcedStop = true;
+        console.log(JSON.stringify({ event: 'client-ip-diagnostic-stopped', reason: `limit of ${MAX} lines reached; restart or raise CLIENT_IP_DIAGNOSTICS_MAX` }));
+      }
+    }
+  } catch (err) {
+    // a diagnostic must never affect a request
+    try { console.log(JSON.stringify({ event: 'client-ip-diagnostic-error', error: String(err?.message ?? err).slice(0, 120) })); } catch { /* ignore */ }
+  }
+  next();
+}
+
+if (ENABLED) console.log(JSON.stringify({ event: 'client-ip-diagnostic-enabled', max: MAX, note: 'log-only, GET /api/health only, addresses masked, no behaviour change' }));
```

## 4. Automated tests (simulated; not Railway evidence)

Run: `node 07-monitoring-rate-limiting/client-ip-f-g07-03/diagnostic-tests.mjs` (security-tests). They load the **branch file itself** (byte-identical copy, hash checked) into a local Express 5 + express-rate-limit 8 app with `trust proxy 1`, mounted in the same order as `app.js`, and send header sets chosen by the test over loopback with documentation addresses. This shows the diagnostic reports correctly what Express computes. It does **not** show what Railway sends. Run `RUN-20261205T134842Z-G07`: **13 PASS, 0 FAIL**. (An earlier run `RUN-20261205T134834Z-G07` had one FAIL, TC-53-DIAG-08, caused by my own wrong expectation of the number of distinct IPv6 keys; corrected and kept in history.)

| Scenario | Result | What it checks |
|---|---|---|
| TC-53-DIAG-01 | PASS | Client address extraction: with a single X-Forwarded-For entry (edge overwrote with the client) the diagnostic reports req.ip equal to that entry, masked to /24 and with |
| TC-53-DIAG-02 | PASS | Header configurations: no forwarded header (req.ip = socket peer), single entry, client+edge (req.ip = the right-most entry), and two separate X-Forwarded-For header line |
| TC-53-DIAG-03 | PASS | Forged X-Forwarded-For: a caller-supplied first entry followed by the genuine entry is reported at its position and never becomes req.ip; a lone forged entry (edge adds n |
| TC-53-DIAG-04 | PASS | Forged X-Real-IP: the diagnostic reports it (masked, fingerprint, equal-to-req.ip flag false) and the rate-limit key is unchanged because nothing reads X-Real-IP |
| TC-53-DIAG-05 | PASS | Multiple proxy hops: client, hop1, hop2 gives req.ip = hop2 and a req.ips list consistent with trust proxy 1 |
| TC-53-DIAG-06 | PASS | Missing headers: no X-Forwarded-For and no X-Real-IP is reported as absent (null), no exception, req.ip = socket peer |
| TC-53-DIAG-07 | PASS | IPv4 and IPv6: IPv4 masked to /24, IPv6 to /48, IPv4-mapped IPv6 handled, classes correct (public, private, 100.64/10, loopback, documentation), and addresses in the same |
| TC-53-DIAG-08 | PASS | Consistent rate-limit key: the key fingerprint in the log is a one-to-one image of the key that the real express-rate-limit instance actually stored (same key, same finge |
| TC-53-DIAG-09 | PASS | No behaviour change: identical request sequences with the diagnostic disabled, enabled and capped give identical status codes, RateLimit headers, 429 timing and stored ke |
| TC-53-DIAG-10 | PASS | Privacy: Authorization, Cookie, API-key headers, query-string secrets and every full IP address that was sent are absent from the output; only the documented fields are w |
| TC-53-DIAG-11 | PASS | Gating: disabled by default (no output, no start-up line); when enabled only GET /api/health is observed (other paths, methods and the query string are not); the per-proc |
| TC-53-DIAG-12 | PASS | Robustness: malformed, oversized and empty X-Forwarded-For and X-Real-IP values never throw, never change the response, and are reported as invalid |
| TC-53-DIAG-13 | PASS | Branch scope: the branch differs from ddc3c9d only by the new diagnostic module and two added lines in the Admin app.js; trust proxy, the key generator, the limiters and |

Requested areas covered: client-address extraction (01), different header configurations (02), forged `X-Forwarded-For` (03), forged `X-Real-IP` (04), multiple hops (05), missing headers (06), IPv4 and IPv6 (07), consistent key (08), no behaviour change (09, identical status codes, RateLimit headers, 429 timing and stored keys with the diagnostic off, on and capped), privacy (10), gating (11), robustness (12), branch scope (13).

Observation made by test 03 and important for the probe: in Express, a **lone** caller-supplied `X-Forwarded-For` entry becomes `req.ip`. That is harmless if Railway overwrites or appends its own entry, and a bypass if Railway passes a caller's value through untouched.

## 5. Controlled production test with Postman (NOT executed: needs your approval)

Preconditions (all yours, after you approve): the branch is pushed under its own name (not `main`), the Admin service is pointed at it, and `CLIENT_IP_DIAGNOSTICS=true` is set on the **Admin service only**. See section 7 for the exact deployment and rollback.

Three requests, all `GET https://campuscore-admin-production.up.railway.app/api/health`, no body, no token, no cookie, sent one after the other from **one network** (say Wi-Fi):

| # | Name | Added header | Purpose |
|---|---|---|---|
| R1 | normal | none | what Railway sends for a normal request |
| R2 | forged forwarded-for | `X-Forwarded-For: 192.0.2.10` | does Railway overwrite, append or preserve it |
| R3 | forged real-ip | `X-Real-IP: 192.0.2.20` | does Railway overwrite or preserve it |

`192.0.2.x` is the reserved documentation range (TEST-NET-1): it cannot be a real client, so it is easy to recognise in the log (masked as `192.0.2.0/24`). In Postman, add the header in the *Headers* tab, untick *Postman-Token* if you like, and note the **`x-railway-request-id` response header** of each response: it is the same value as `requestId` in the log line. Then repeat **R1 only** once from a **second network** (mobile data) so the two networks can be compared. Total: 4 requests (about +4 on the Admin counter of 600).

Side effect to expect and why it is safe: if Railway passes the forged `X-Forwarded-For` through, the application will count R2 under the forged address and Redis will gain a key `cc:rl:admin:api:192.0.2.10` (value 1, expires after 900 s). You do not need to touch it. Seeing that key is itself the proof of a bypass.

## 6. How to read the result

For every request find the log line with the same `requestId`.

**R1 (normal), from each network:**

| Log shows | Meaning |
|---|---|
| `xForwardedFor.entries` has 1 entry and `reqIp.fp` = that entry's `fp` | Railway writes one address; it is what the limiter counts |
| `entries` has 2 or more and `reqIp` = the last one | an extra hop is appended; the limiter counts the last hop (not the client) |
| `entries` is empty and `reqIp.fp` = `socketPeer.fp` | no header: the limiter counts the TCP peer (probably a `100.64.x.x` platform address) |
| `reqIp.masked` / `xRealIp.value.masked` equals your own public /24 (look yours up on any "what is my IP" page) | that header carries your real address |
| `rateLimitKeyFp` the same on both networks | one shared counter for both networks (confirms F-G07-03) |
| `xRealIp.value.fp` **different** between the two networks and masked = each network's /24 | `X-Real-IP` carries the real client and would be a correct key |
| `xRealIp.value.fp` the same on both networks | `X-Real-IP` is also an infrastructure address: do not use it |
| `forwardedHeaderPresent` or `cfConnectingIpPresent` true | an additional header exists; report it to me |

**R2 (forged `X-Forwarded-For: 192.0.2.10`):**

| Log shows | Meaning | Consequence |
|---|---|---|
| no entry masked `192.0.2.0/24` | Railway **overwrote** the header | the forged value cannot reach the key; safe |
| `192.0.2.0/24` present at position 0 and **another entry after it**; `reqIp` is the other entry | Railway **appended**; Express reads the right-most (Railway's) value | safe with one trusted hop; **unsafe** for any "leftmost" or "trust all hops" setting |
| `192.0.2.0/24` is the **only** entry and `reqIp.masked` is `192.0.2.0/24`, and Redis has `cc:rl:admin:api:192.0.2.10` | Railway **preserved** the caller's header and added nothing | **the limit can be bypassed today** by rotating forged values: urgent fix |

**R3 (forged `X-Real-IP: 192.0.2.20`):**

| Log shows | Meaning |
|---|---|
| `xRealIp.value` is not `192.0.2.0/24` (it differs, or equals the real client) | Railway **overwrote** `X-Real-IP`: it can be trusted as a source |
| `xRealIp.value.masked` = `192.0.2.0/24` | Railway **preserved** it: never use `X-Real-IP` as a key |

The decision table for the fix is in section 8 of `F-G07-03-INVESTIGATION.md`. In short: use `X-Real-IP` only if R1 shows it equals the real client **and** R3 shows it is overwritten; otherwise keep `req.ip` and add per-user keys for authenticated routes.

## 7. Deployment and rollback (all manual, only after your approval)

Deployment (proposal):
1. I push **only** the branch `diagnostic-client-ip-logging` (never `main`).
2. In Railway, for the **Admin service only**: switch its branch to `diagnostic-client-ip-logging` and add the variable `CLIENT_IP_DIAGNOSTICS=true` (optional `CLIENT_IP_DIAGNOSTICS_MAX=50`). The existing `REDIS_URL` and `RATE_LIMIT_REQUIRE_REDIS` stay as they are. After the deployment, the log shows `client-ip-diagnostic-enabled` and `Redis connected`.
3. You run R1, R2, R3 (and R1 from the second network) and send me the matching log lines (they contain only masked addresses and fingerprints; no secrets).

Rollback (either one is enough, and neither touches Redis):
- Fastest: **delete** `CLIENT_IP_DIAGNOSTICS` (or set it to anything other than `true`) and redeploy; the middleware becomes a no-op.
- Full: switch the Admin service's branch back to `admin-redis-rate-limiting` (commit `19343f0`, the previous working deployment) or redeploy the previous deployment from Railway's history; then delete the branch `diagnostic-client-ip-logging` on GitHub if you like.
- Because the diagnostic does not change counters, keys or limits, rollback needs no Redis action. Any `192.0.2.10` key from the probe expires by itself in 15 minutes.

## 8. What this package does and does not answer

- Answered now (from code and tests): how `req.ip` is derived, that the limiter key is `req.ip`, that the diagnostic does not change behaviour, that it logs no secrets or full addresses.
- **Not answered until the production probe is run:** which address Railway actually gives Express, whether `X-Real-IP` carries the real client, and whether forwarded headers are trustworthy (overwritten, appended or preserved). I will not guess these.
