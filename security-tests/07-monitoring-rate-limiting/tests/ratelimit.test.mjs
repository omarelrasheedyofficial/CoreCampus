// Group 07 TC-53 (API/upload rate limiting) and TC-54 (authentication route limiter, Admin OTP route limiter) against the REAL backends
// (NODE_ENV=production, isolated test project). Each scenario uses fresh processes so the limiter counters are known exactly (the first response's RateLimit header
// reveals how much of the budget the start-up health check used). Clients are distinguished with the edge emulator (appends the connecting address like a platform edge).
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { CODES, ACCT, LIMITS, WINDOW_S, start, signIn, raw, bearer, json, sleep, rid, loadVerifiedTestConfig, testContext, recordEvidence, startEdge, probeLimit, rl, rlHeaders, restart, cleanHeaders } from '../lib/g07.mjs';

const S = buildScenarios(); const T = (id) => `${id} ${S[id].title}`;
let cfg; let ctx; const tok = {};
const CLIENT_A = '198.51.100.7'; const CLIENT_B = '198.51.100.8'; // documentation-range addresses stand for "the address the edge saw"
const PROBE = '/api/ratelimit-probe'; // unknown API route: passes the limiter, answered 404 without touching the database
const STORE_OBS = 'Counters are kept in the shared Redis store (REDIS_URL = loopback TEST Redis, key prefix cc:rl:<portal>:<limiter>:), so an exhausted limit survives a process restart and applies to every instance of the same portal. Original failing evidence (in-memory store): RUN-20261204T211301Z-G07.';
const JSON_H = { 'content-type': 'application/json' };

async function token(code) { const a = ctx.account(ACCT[code]); let r = await ctx.signIn(a.email, a.password); for (let i = 0; i < 3 && r.status === 429; i++) { await sleep(65000); r = await ctx.signIn(a.email, a.password); } if (r.status !== 200) throw new Error(`sign-in failed (${r.status})`); return r.body.access_token; }
beforeAll(async () => { cfg = loadVerifiedTestConfig(); ctx = testContext(); for (const c of ['STU', 'LEC', 'LAB']) tok[c] = await token(c); }, 300000);
afterAll(async () => { for (const c of Object.keys(tok)) await ctx?.signOut(tok[c]).catch(() => {}); });
async function withPortal(code, fn, opts = {}) { const p = await start(code, { cfg, label: opts.label ?? 'rl' }); try { return await fn(p); } finally { await p.stop(); } }
const edgeGet = (edge, client, path = PROBE, o = {}) => raw(edge.url + path, { ...o, headers: { 'x-sim-client-ip': client, ...(o.headers ?? {}) } });
async function exhaust(url, o) { const r = await probeLimit(url, o); return r; }
const boundaryOk = (pr) => pr.refused?.status === 429 && pr.acceptedBeforeLimit === 1 + (pr.remainingAfterFirst ?? -999);

for (const c of CODES) {
  describe(`portal ${c}`, () => {
    // ---------------- TC-53-01 ----------------
    test(T(`TC-53-${c}-01`), async () => {
      await withPortal(c, async (p) => {
        const below = await raw(`${p.url}${PROBE}`); const pr = await probeLimit(`${p.url}${PROBE}`);
        const r429 = pr.refused; const rlh = rl(r429?.headers ?? {});
        // after exhaustion: every method and equivalent path form is refused (same bucket); the SPA is not an API route
        const variants = {}; for (const [label, method, path] of [['GET', 'GET', PROBE], ['POST', 'POST', PROBE], ['PUT', 'PUT', PROBE], ['PATCH', 'PATCH', PROBE], ['DELETE', 'DELETE', PROBE], ['upper-case /API', 'GET', '/API/ratelimit-probe'], ['double slash', 'GET', '/api//ratelimit-probe'], ['trailing slash', 'GET', '/api/ratelimit-probe/'], ['real route /api/health', 'GET', '/api/health'], ['real route /api/auth/me (no token)', 'GET', '/api/auth/me'], ['OPTIONS', 'OPTIONS', PROBE], ['HEAD', 'HEAD', PROBE]]) { const r = await raw(p.url + path, { method, headers: JSON_H }); variants[label] = r.status; }
        const spa = await raw(`${p.url}/`); const login = await raw(`${p.url}/login`);
        const refusedAll = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'upper-case /API', 'double slash', 'trailing slash', 'real route /api/health', 'real route /api/auth/me (no token)'].filter((k) => variants[k] !== 429);
        recordEvidence(`TC-53-${c}-01`, { evidence_class: 'isolated integration (raw HTTP, real backend NODE_ENV=production, fresh process)', request: { route: `${PROBE} (unknown /api route: limiter runs, handler is cheap)`, requestsSent: pr.sent + 1 + Object.keys(variants).length + 2 }, response: { configuredLimit: pr.limitHeader, windowPolicy: pr.first.rl.policy, firstRemainingAfterFirstRequest: pr.remainingAfterFirst, acceptedBeforeFirst429: pr.acceptedBeforeLimit, statusesBelowLimit: pr.statuses, belowLimitFirstStatus: below.status, the429: { status: r429?.status, body: r429?.json ?? r429?.body, headers: r429?.headers, retryAfterSeconds: rlh.retryAfter }, afterExhaustionByVariant: variants, notBypassedBy: Object.keys(variants).filter((k) => variants[k] === 429), spaStatus: { '/': spa.status, '/login': login.status }, legacyHeaders: rl(r429?.headers ?? {}).legacy },
          checks: ['requests below the limit are accepted (404 from the unknown route) and RateLimit headers count down', 'the request after the 600th is refused with HTTP 429, JSON body {success:false,message}, RateLimit and RateLimit-Policy (600;w=900) headers and Retry-After', 'the boundary is exact: accepted requests = remaining announced by the first response + 1, so total = 600', 'GET/POST/PUT/PATCH/DELETE, upper-case /API, double slash and trailing slash all hit the same bucket; real /api routes are refused too', 'the SPA/static files are not an API route and stay available'], observations: 'Key = client IP (express-rate-limit default). OPTIONS/HEAD results are recorded, not asserted (CORS middleware answers preflights before the limiter). Static files are not limited (not an API).' });
        expect(pr.limitHeader).toBe(LIMITS.api); expect(boundaryOk(pr)).toBe(true); expect(r429.status).toBe(429); expect(r429.json?.success).toBe(false); expect(typeof r429.json?.message).toBe('string');
        expect(rlh.retryAfter).toBeGreaterThan(0); expect(rlh.retryAfter).toBeLessThanOrEqual(WINDOW_S); expect(pr.first.rl.policy).toMatch(/600;\s*w=900/);
        expect(refusedAll).toEqual([]); expect(spa.status).toBe(200);
      });
    }, 240000);

    // ---------------- TC-53-02 ----------------
    test(T(`TC-53-${c}-02`), async () => {
      await withPortal(c, async (p) => {
        const edge = await startEdge(p);
        try {
          const prA = await probeLimit(`${edge.url}${PROBE}`, { headers: { 'x-sim-client-ip': CLIENT_A } });
          const sameClientSpoof = await edgeGet(edge, CLIENT_A, PROBE, { headers: { 'x-forwarded-for': '203.0.113.99' } });
          const sameClientSpoof2 = await edgeGet(edge, CLIENT_A, PROBE, { headers: { 'x-forwarded-for': '203.0.113.5, 203.0.113.6', 'x-real-ip': '203.0.113.7', forwarded: 'for=203.0.113.8' } });
          const otherClient = await edgeGet(edge, CLIENT_B); const otherClientMore = await edgeGet(edge, CLIENT_B);
          // direct exposure (no edge): the portal trusts the last X-Forwarded-For entry in production mode, so a client talking to the process directly could choose its own bucket
          const prDirect = await probeLimit(`${p.url}${PROBE}`, { max: 700 });
          const directSpoof = await raw(`${p.url}${PROBE}`, { headers: { 'x-forwarded-for': '203.0.113.50' } });
          recordEvidence(`TC-53-${c}-02`, { evidence_class: 'isolated integration (raw HTTP through an edge emulator that appends the connecting address to X-Forwarded-For)', request: { clientsSeenByEdge: ['198.51.100.7 (attacker)', '198.51.100.8 (other user)'], spoofHeaders: ['X-Forwarded-For (one and two entries)', 'X-Real-IP', 'Forwarded'], trustProxy: 'production mode: trust proxy = 1 (one hop)' },
            response: { attackerExhaustedBucket: { accepted: prA.acceptedBeforeLimit, refused: prA.refused?.status }, attackerWithSpoofedXForwardedFor: sameClientSpoof.status, attackerWithSpoofedXForwardedForAndOtherHeaders: sameClientSpoof2.status, otherClientAfterAttackerExhausted: [otherClient.status, otherClientMore.status], otherClientRemaining: rl(otherClient.headers).remaining, directExposureWithoutEdge: { exhaustedByLoopbackClient: prDirect.refused?.status, spoofedXForwardedForGetsFreshBucket: directSpoof.status !== 429, status: directSpoof.status } },
            checks: ['behind an edge that appends the real address, a client-supplied X-Forwarded-For / X-Real-IP / Forwarded does not change the limiter key: the attacker stays limited', 'a different client address has its own bucket: one client exhausting the limit does not block another', 'RECORDED, not asserted: a process reached directly (no edge) trusts X-Forwarded-For, so the Railway edge must overwrite/append the header; whether Railway does so cannot be established without probing production thresholds (not done)'], observations: 'Key is the IP only (no user, token or route key): all users behind one NAT address share one bucket.' });
          expect(prA.refused?.status).toBe(429); expect(sameClientSpoof.status).toBe(429); expect(sameClientSpoof2.status).toBe(429); expect(otherClient.status).not.toBe(429); expect(otherClientMore.status).not.toBe(429);
        } finally { await edge.stop(); }
      });
    }, 300000);

    // ---------------- TC-53-03 ----------------
    test(T(`TC-53-${c}-03`), async () => {
      let p = await start(c, { cfg, label: 'rl-restart' }); let p2;
      try {
        const pr = await probeLimit(`${p.url}${PROBE}`); const stillBlocked = (await raw(`${p.url}${PROBE}`)).status;
        p2 = await restart(p, { cfg, label: 'rl-restart2' }); p = null;
        const after = await raw(`${p2.url}${PROBE}`); const a = rl(after.headers);
        recordEvidence(`TC-53-${c}-03`, { evidence_class: 'isolated integration (real process restart)', request: { steps: ['exhaust the API limit', 'confirm 429', 'stop the process and start a new one', 'repeat a request'] }, response: { exhaustedBeforeRestart: pr.refused?.status, blockedImmediatelyBefore: stillBlocked, firstRequestAfterRestart: { status: after.status, remaining: a.remaining, limit: a.limit } },
          checks: ['expected property: an exhausted limit must survive a process restart'], observations: STORE_OBS });
        expect(pr.refused?.status).toBe(429); expect(after.status).toBe(429);
      } finally { await p?.stop(); await p2?.stop(); }
    }, 240000);

    // ---------------- TC-53-04 ----------------
    test(T(`TC-53-${c}-04`), async () => {
      const a = await start(c, { cfg, label: 'rl-inst-a' }); const b = await start(c, { cfg, label: 'rl-inst-b' });
      try {
        const pr = await probeLimit(`${a.url}${PROBE}`); const onA = (await raw(`${a.url}${PROBE}`)).status; const onB = await raw(`${b.url}${PROBE}`); const rb = rl(onB.headers);
        recordEvidence(`TC-53-${c}-04`, { evidence_class: 'isolated integration (two real processes of the same portal)', request: { steps: ['start two instances of the portal', 'exhaust the API limit on instance A', 'send the same client\'s request to instance B'] }, response: { instanceA: { exhausted: pr.refused?.status, next: onA }, instanceB: { status: onB.status, remaining: rb.remaining, limit: rb.limit } },
          checks: ['expected property: when the portal runs more than one instance the limit is shared'], observations: STORE_OBS });
        expect(pr.refused?.status).toBe(429); expect(onB.status).toBe(429);
      } finally { await a.stop(); await b.stop(); }
    }, 300000);

    // ---------------- TC-53-06 ----------------
    if (c === 'ADM') test.skip(`TC-53-ADM-06 [NOT APPLICABLE] ${S['TC-53-ADM-06'].title}`, () => {});
    else test(T(`TC-53-${c}-06`), async () => {
      await withPortal(c, async (p) => {
        const path = c === 'STU' ? '/api/assignments/1/submission' : `/api/${c === 'LEC' ? 'lecture' : 'lab'}-sections/1/materials`; const method = c === 'STU' ? 'PUT' : 'POST';
        const edge = await startEdge(p);
        try {
          const prA = await probeLimit(`${edge.url}${path}`, { method, headers: { ...bearer(tok[c]), 'x-sim-client-ip': CLIENT_A }, max: 60 });
          const other = await edgeGet(edge, CLIENT_B, path, { method, headers: bearer(tok[c]) }); const readOk = await edgeGet(edge, CLIENT_A, '/api/auth/me', { headers: bearer(tok[c]) });
          recordEvidence(`TC-53-${c}-06`, { evidence_class: 'isolated integration (real backend; requests carry no file and are rejected as invalid input, they still count)', request: { route: `${method} ${path}`, authenticated: 'synthetic account', requests: prA.sent + 2 }, response: { configuredLimit: prA.limitHeader, firstStatuses: prA.statuses, accepted: prA.acceptedBeforeLimit, the429: prA.refused, otherClientStatus: other.status, otherRouteForSameClient: readOk.status },
            checks: ['the 41st upload request of one client is refused with 429 (limit 40 / 15 min) and a JSON message', 'a different client is not affected, and non-upload routes still work for the limited client (separate bucket from the upload limiter)'], observations: 'Key = client IP; the limiter runs after authentication and role checks.' });
          expect(prA.limitHeader).toBe(LIMITS.upload); expect(boundaryOk(prA)).toBe(true); expect(prA.refused.json?.success).toBe(false); expect(other.status).not.toBe(429); expect(readOk.status).toBe(200);
        } finally { await edge.stop(); }
      });
    }, 240000);

    // ---------------- TC-54-01 ----------------
    test(T(`TC-54-${c}-01`), async () => {
      await withPortal(c, async (p) => {
        const a = ctx.account(ACCT[c]); const edge = await startEdge(p);
        const post = (client, path, body, h = {}) => edgeRaw(edge, client, path, body, h);
        try {
          const unknownEmail = `no-such-${rid().toLowerCase()}@campuscore.test`; const answers = []; const seq = [];
          let first = await post(CLIENT_A, '/api/auth/login-failed', { email: a.email }); answers.push(first); const f = rl(first.headers);
          for (let i = 1; i < 12; i++) { const email = i % 2 ? unknownEmail : a.email; const r = await post(CLIENT_A, '/api/auth/login-failed', { email }); answers.push(r); if (r.status === 429) break; }
          const accepted = answers.filter((r) => r.status === 204); const refused = answers.find((r) => r.status === 429);
          const sig = (r) => `${r.status}|${r.text.length}|${r.headers['content-type'] ?? ''}`;
          const existing = accepted.filter((_, i) => i % 2 === 0).map(sig); const unknown = accepted.filter((_, i) => i % 2 === 1).map(sig);
          const sibling = await post(CLIENT_A, '/api/auth/password', { currentPassword: 'x', newPassword: 'y' }); // unauthenticated: limiter runs before authentication
          const variants = {}; for (const [l, path] of [['trailing slash', '/api/auth/login-failed/'], ['upper case', '/API/AUTH/LOGIN-FAILED'], ['double slash', '/api//auth/login-failed']]) variants[l] = (await post(CLIENT_A, path, { email: a.email })).status;
          const spoof = await post(CLIENT_A, '/api/auth/login-failed', { email: a.email }, { 'x-forwarded-for': '203.0.113.77' });
          const sessTok = c === 'ADM' ? (await signIn(ctx, p, 'ADM')).token : tok[c];
          const sessionRoute = await edgeRaw(edge, CLIENT_A, '/api/auth/me', undefined, bearer(sessTok), 'GET');
          const victimClient = await post(CLIENT_B, '/api/auth/login-failed', { email: a.email }); const victimPassword = await post(CLIENT_B, '/api/auth/password', { currentPassword: 'x', newPassword: 'y' });
          recordEvidence(`TC-54-${c}-01`, { evidence_class: 'isolated integration (raw HTTP through the edge emulator; synthetic e-mail only)', request: { routes: ['POST /api/auth/login-failed', 'POST /api/auth/password'], clients: ['attacker 198.51.100.7', 'victim 198.51.100.8'], emails: ['existing synthetic account', 'unknown synthetic address'] },
            response: { configuredLimit: f.limit, policy: f.policy, accepted: accepted.length, firstRemaining: f.remaining, the429: refused ? { status: refused.status, body: json(refused) ?? refused.text.slice(0, 120), headers: rlHeaders(refused.headers) } : null, answersExistingEmail: [...new Set(existing)], answersUnknownEmail: [...new Set(unknown)], siblingRoutePasswordAfterExhaustion: sibling.status, variantsAfterExhaustion: variants, spoofedForwardedForAfterExhaustion: spoof.status, unrelatedRouteForLimitedClient: sessionRoute.status, otherClient: { loginFailed: victimClient.status, password: victimPassword.status } },
            checks: ['10 requests per 15 minutes per client are accepted (204), the 11th is refused with 429, a JSON message, RateLimit/Retry-After', 'no account enumeration: an existing and an unknown e-mail get the same status, body length and content type (204, empty)', 'the sibling route POST /api/auth/password shares the bucket and is refused before authentication; path variants and a spoofed X-Forwarded-For do not bypass it', 'the limit is keyed by client address, not by e-mail: another client is not affected, so an attacker cannot lock a victim out with only the victim\'s e-mail address; the limited client can still use other routes (positive control: authenticated GET works)'], observations: 'Consequences of an IP-only key: users behind one shared address share the 10-request budget of the authentication routes (including the password-change route, which counts unauthenticated attempts). The route does not throttle per e-mail, so one client may flood audit records for any e-mail up to 10 per 15 minutes (see TC-52-*-02).' });
          expect(f.limit).toBe(LIMITS.auth); expect(accepted.length).toBe(1 + f.remaining); expect(refused?.status).toBe(429); expect(json(refused)?.success).toBe(false); expect(rl(refused.headers).retryAfter).toBeGreaterThan(0);
          expect(new Set([...existing, ...unknown]).size).toBe(1); expect(sibling.status).toBe(429); expect(variants['trailing slash']).toBe(429); expect(variants['upper case']).toBe(429); expect([429, 404]).toContain(variants['double slash']); /* test-side correction: an unrouted path (404) never reaches a handler, so it is not a bypass; accepted (2xx) would fail */ expect(spoof.status).toBe(429); expect(sessionRoute.status).toBe(200); expect(victimClient.status).toBe(204); expect(victimPassword.status).not.toBe(429);
        } finally { await edge.stop(); }
      });
    }, 240000);

    // ---------------- TC-54-03 ----------------
    test(T(`TC-54-${c}-03`), async () => {
      const a = await start(c, { cfg, label: 'auth-inst-a' }); const b = await start(c, { cfg, label: 'auth-inst-b' }); let a2;
      try {
        const email = ctx.account(ACCT[c]).email; const lf = (p) => raw(`${p.url}/api/auth/login-failed`, { method: 'POST', headers: JSON_H, body: JSON.stringify({ email }) });
        let last; let n = 0; for (; n < 14; n++) { last = await lf(a); if (last.status === 429) break; }
        const onB = await lf(b); a2 = await restart(a, { cfg, label: 'auth-inst-a2' }); const afterRestart = await lf(a2);
        recordEvidence(`TC-54-${c}-03`, { evidence_class: 'isolated integration (two real processes + a restart)', request: { steps: ['exhaust the authentication limiter on instance A', 'same client on instance B', 'restart instance A, same client'] }, response: { instanceAExhaustedAfterRequests: n + 1, instanceA429: last.status, instanceBStatus: onB.status, afterRestartOfA: afterRestart.status },
          checks: ['expected properties: the exhausted limit applies to a second instance and survives a restart'], observations: STORE_OBS });
        expect(last.status).toBe(429); expect([onB.status, afterRestart.status]).toEqual([429, 429]);
      } finally { await a?.stop(); await b?.stop(); await a2?.stop(); }
    }, 300000);
  });
}

async function edgeRaw(edge, client, path, body, headers = {}, method = 'POST') {
  return raw(edge.url + path, { method, headers: { ...(body !== undefined ? JSON_H : {}), 'x-sim-client-ip': client, ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
}

// ---------------- TC-54-ADM-OTP-01 ----------------
describe('Admin e-mail-OTP route limiter', () => {
  test(T('TC-54-ADM-OTP-01'), async () => {
    await withPortal('ADM', async (p) => {
      const edge = await startEdge(p);
      try {
        const sess = await signIn(ctx, p, 'ADM'); // send + verify = 2 limiter hits (this is the user's legitimate flow)
        const H = (client) => ({ ...JSON_H, ...bearer(sess.token), 'x-sim-client-ip': client });
        const rows = []; let limiter429 = null;
        for (let i = 3; i <= 20; i++) { const r = await raw(`${edge.url}/api/auth/email-otp/send`, { method: 'POST', headers: H(CLIENT_A), body: '{}' }); const body = json(r); rows.push({ n: i, status: r.status, source: r.status === 429 ? (body?.message ? 'service (database rule, JSON)' : 'route limiter (plain text)') : 'accepted', ...(r.status === 429 && !body ? { text: r.text.slice(0, 60), headers: cleanHeaders(r.headers, ['ratelimit', 'ratelimit-policy', 'retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'content-type']) } : {}) }); if (r.status === 429 && !body && limiter429 === null) { limiter429 = rows.at(-1); break; } }
        const fromOtherClient = await raw(`${edge.url}/api/auth/email-otp/send`, { method: 'POST', headers: H(CLIENT_B), body: '{}' }); const statusRoute = await raw(`${edge.url}/api/auth/email-otp/status`, { headers: H(CLIENT_B) });
        const verifyBlocked = await raw(`${edge.url}/api/auth/email-otp/verify`, { method: 'POST', headers: H(CLIENT_B), body: JSON.stringify({ code: '000000' }) });
        recordEvidence('TC-54-ADM-OTP-01', { evidence_class: 'isolated integration (real Admin backend + loopback mail sink; no real e-mail)', request: { route: 'POST /api/auth/email-otp/send (and verify)', authenticated: 'synthetic Admin', hitsBeforeLoop: 2, clients: ['198.51.100.7', '198.51.100.8'] },
          response: { limiterRefusedAtRequestNumber: limiter429?.n ?? null, limiter429, firstRows: rows.slice(0, 4), serviceDatabaseRuleResponses: rows.filter((r) => r.source.startsWith('service')).length, sameUserOtherClient: { send: fromOtherClient.status, verify: verifyBlocked.status }, statusRoute: statusRoute.status },
          checks: ['the route limiter (15 / 15 min) is keyed by the authenticated user: it refuses the 16th request overall and keeps refusing from another client address (so changing IP does not reset it, and one user cannot exhaust another user\'s budget)', 'the 429 of the limiter is distinguishable from the database rules of Group 02 (JSON message) and uses the express-rate-limit default text', 'the unlimited GET /status still works; correctness, expiry, reuse and the 5-attempt / 5-send database limits are Group 02 evidence and are not repeated'], observations: 'This limiter has no custom message or standardHeaders: its 429 is plain text, unlike the JSON contract of the other limiters. In-memory per instance as above (TC-54-ADM-03).' });
        expect(limiter429?.n).toBe(LIMITS.otp + 1); expect(fromOtherClient.status).toBe(429); expect(verifyBlocked.status).toBe(429); expect(statusRoute.status).toBe(200);
      } finally { await edge.stop(); }
    }, 300000);
  });
});
