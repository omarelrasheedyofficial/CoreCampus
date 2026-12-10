// Shared Group 07 harness (monitoring and abuse prevention). Reuses the Group 06 harness (real backends, raw HTTP, evidence recorder) and adds:
// an edge-proxy emulator (appends the connecting address to X-Forwarded-For like a platform edge), a limiter probe that reads the RateLimit headers,
// and helpers for restarting / duplicating a backend. Production is never contacted by this group.
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PROJECT_ROOT } from '../../shared/config/paths.mjs';
import { startBackend, stopAll } from '../../shared/launch/servers.mjs';
import { startMailSink } from '../../shared/helpers/mail-sink.mjs';
import { CODES, ACCT, signIn, raw, bearer, json, sleep, rid, summary, cleanHeaders, loadVerifiedTestConfig, testContext, recordEvidence, PORTAL_DEFS } from '../../06-browser-network-security/lib/g06.mjs';

export { CODES, ACCT, signIn, raw, bearer, json, sleep, rid, summary, cleanHeaders, loadVerifiedTestConfig, testContext, recordEvidence, PORTAL_DEFS };
export const WINDOW_S = 900; // 15 minutes (windowMs in every security.js)
export const LIMITS = { api: 600, upload: 40, auth: 10, otp: 15 };

/** Edge emulator: forwards to the backend and APPENDS the connecting socket address (or x-sim-client-ip, which stands for "the address the edge saw") to X-Forwarded-For. */
export async function startEdge(target) {
  const targetPort = typeof target === "object" ? Number(new URL(target.url).port) : target;
  const server = http.createServer((req, res) => {
    const headers = { ...req.headers }; const seen = headers['x-sim-client-ip'] ?? req.socket.remoteAddress; delete headers['x-sim-client-ip'];
    headers['x-forwarded-for'] = headers['x-forwarded-for'] ? `${headers['x-forwarded-for']}, ${seen}` : seen; headers['x-forwarded-proto'] = 'https'; headers.host = `127.0.0.1:${targetPort}`;
    const up = http.request({ host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end('edge error'); }); req.pipe(up);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
  return { url: `http://127.0.0.1:${port}`, port, stop: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

/** Two-hop edge emulator (F-G07-03): the shape observed in production, X-Forwarded-For = [client, edge address]. It keeps what the caller sent, appends the client address
 *  (x-sim-client-ip or the socket peer) and then an edge address (alternating, like .81/.82 in production), and overwrites X-Real-IP with the client (probe P4 observation). SIMULATED. */
export async function startEdge2(target, edgeAddrs = ['198.51.100.81', '198.51.100.82']) {
  const targetPort = typeof target === 'object' ? Number(new URL(target.url).port) : target; let n = 0;
  const server = http.createServer((req, res) => {
    const headers = { ...req.headers }; const seen = headers['x-sim-client-ip'] ?? req.socket.remoteAddress; delete headers['x-sim-client-ip'];
    const edge = headers['x-sim-edge-ip'] ?? edgeAddrs[n++ % edgeAddrs.length]; delete headers['x-sim-edge-ip'];
    const prior = headers['x-forwarded-for']; headers['x-forwarded-for'] = `${prior ? `${prior}, ` : ''}${seen}, ${edge}`; headers['x-real-ip'] = seen; headers['x-forwarded-proto'] = 'https'; headers.host = `127.0.0.1:${targetPort}`;
    const up = http.request({ host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end('edge error'); }); req.pipe(up);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
  return { url: `http://127.0.0.1:${port}`, port, stop: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

/** Parses the RateLimit headers (draft-7 single header or draft-6 separate headers). */
export function rl(h) {
  const out = { limit: null, remaining: null, reset: null, policy: h['ratelimit-policy'] ?? null, retryAfter: h['retry-after'] != null ? Number(h['retry-after']) : null, legacy: Object.keys(h).filter((k) => k.startsWith('x-ratelimit')).length > 0 };
  const v = h.ratelimit; if (v) { const m = /limit=(\d+)/.exec(v); if (m) out.limit = Number(m[1]); const r = /remaining=(\d+)/.exec(v); if (r) out.remaining = Number(r[1]); const t = /reset=(\d+)/.exec(v); if (t) out.reset = Number(t[1]); }
  return out;
}
export const rlHeaders = (h) => cleanHeaders(h, ['ratelimit', 'ratelimit-policy', 'retry-after', 'ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'content-type']);

/**
 * Sends requests until the first 429 (at most `max`). The first response's `remaining` tells how much budget was already used (startup health checks etc.),
 * so the boundary is verified exactly: the number of accepted requests after the first one must equal that first `remaining`.
 */
export async function probeLimit(url, { method = 'GET', headers = {}, body, max = 700, expectLimit } = {}) {
  const first = await raw(url, { method, headers, body }); const f = rl(first.headers);
  let accepted = first.status === 429 ? 0 : 1; let sent = 1; let last = first; let firstStatuses = { [first.status]: 1 };
  while (last.status !== 429 && sent < max) { last = await raw(url, { method, headers, body }); sent++; firstStatuses[last.status] = (firstStatuses[last.status] ?? 0) + 1; if (last.status !== 429) accepted++; }
  return { first: { status: first.status, rl: f }, sent, acceptedBeforeLimit: accepted, statuses: firstStatuses, refused: last.status === 429 ? { status: 429, headers: rlHeaders(last.headers), body: last.text.slice(0, 160), json: json(last) } : null, limitHeader: f.limit, remainingAfterFirst: f.remaining, expectLimit };
}

/** Restarts a started portal (same code, new process) and returns the new handle; the old one is stopped first. */
export async function restart(portal, opts) { const code = portal.code; await portal.stop(); await sleep(500); return start(code, { ...opts, keepState: true }); }

// ---- Shared rate-limit store (F-G07-01 remediation): a LOCAL TEST Redis only. The production Redis is never used: the URL must be loopback and a dedicated database index.
export const TEST_REDIS_URL = process.env.G07_TEST_REDIS_URL || null; // no real Redis is available in the isolated environment (decision of the owner): null = backends start without REDIS_URL
export function assertTestRedis(url = TEST_REDIS_URL) {
  if (!url) throw new Error('no test Redis configured');
  const u = new URL(url);
  if (u.protocol !== 'redis:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Error('TEST Redis must be a loopback redis:// URL (production Redis is never used by tests)');
  if (u.username || u.password) throw new Error('TEST Redis URL must not carry credentials');
  if (!/^\/(1[0-5]|[1-9])$/.test(u.pathname)) throw new Error('TEST Redis must use a dedicated database index 1..15');
  return url;
}
const requireFromBackend = createRequire(path.join(PROJECT_ROOT, 'admin-portal', 'backend', 'package.json'));
export async function testRedis(url = TEST_REDIS_URL) {
  assertTestRedis(url); const { Redis } = requireFromBackend('ioredis');
  const r = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 3000, retryStrategy: () => null }); r.on('error', () => {}); await r.connect(); return r;
}
export async function flushTestRedis(url = TEST_REDIS_URL) { const r = await testRedis(url); try { await r.flushdb(); } finally { r.disconnect(); } }
export async function redisKeys(pattern = 'cc:rl:*', url = TEST_REDIS_URL) { const r = await testRedis(url); try { return await r.keys(pattern); } finally { r.disconnect(); } }

/** Starts one real backend of a portal pointing at the TEST Redis (counters are flushed first unless keepState: restart / second instance of the same scenario). */
export async function start(code, { cfg, nodeEnv = 'production', clientUrl, label = 'g07', keepState = false, redisUrl = TEST_REDIS_URL, extraEnv } = {}) {
  if (redisUrl) { assertTestRedis(redisUrl); if (!keepState) await flushTestRedis(redisUrl); }
  const sink = code === 'ADM' ? await startMailSink() : null;
  const be = await startBackend(code, { cfg, label: `${label}-${nodeEnv}`, nodeEnv, mailSinkUrl: sink?.url, redisUrl, extraEnv, readyOn429: keepState, ...(clientUrl !== undefined ? { clientUrl } : {}) });
  return { code, be, sink, url: be.url, async stop() { await stopAll([be]); await sink?.stop(); } };
}
