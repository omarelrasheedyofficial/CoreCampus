// Group 07 F-G07-03 candidate fix: integration tests of the four real backends (NODE_ENV=production) from the candidate branch worktree (G07_PROJECT_ROOT),
// behind a SIMULATED two-hop edge ([client, edge], X-Real-IP overwritten) and the Redis TEST DOUBLE (not real Redis). Nothing is sent to production.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { PROJECT_ROOT } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { CODES, start, startEdge2, raw, rl, sleep, loadVerifiedTestConfig, testContext, recordEvidence, TEST_REDIS_URL, PORTAL_DEFS } from '../lib/g07.mjs';

const S = buildScenarios(); const T = (id) => `${id} ${S[id].title}`;
const SOURCE = 'x-real-ip'; // CLIENT_IP_SOURCE: the simulated edge overwrites X-Real-IP with the client (probe P4); the loopback peer stands for the private ingress hop
const PROBE = '/api/ratelimit-probe'; // unknown /api route: the limiter runs, the handler is cheap
let cfg; let ctx; let pool;
const portalDir = (c) => PORTAL_DEFS[c].folder;
const backendDir = (c) => path.join(PROJECT_ROOT, portalDir(c), 'backend');
const prefix = (c) => `cc:rl:${PORTAL_DEFS[c].redisName ?? { ADM: 'admin', STU: 'student', LEC: 'lecturer', LAB: 'lab-teacher' }[c]}:`;
beforeAll(() => { if (!TEST_REDIS_URL) throw new Error('G07_TEST_REDIS_URL is required (loopback test double)'); cfg = loadVerifiedTestConfig(); ctx = testContext(); pool = ctx.pool(); });
afterAll(async () => { await pool?.end(); });

const isHarness = (k) => /^(127\.0\.0\.1|::ffff:127\.)/.test(k); // the harness's own start-up health probe goes straight to the backend
async function redisKeys(c, pattern) {
  const require = createRequire(path.join(backendDir(c), 'package.json')); const IORedis = require('ioredis'); const r = new IORedis(TEST_REDIS_URL, { lazyConnect: false });
  try { return (await r.keys(pattern)).filter((k) => !isHarness(k.split(':').slice(4).join(':'))).sort(); } finally { r.disconnect(); }
}
const via = (edge, client, headers = {}, p = PROBE, method = 'GET', body) => raw(`${edge.url}${p}`, { method, headers: { 'x-sim-client-ip': client, ...headers }, ...(body ? { body } : {}) });

describe('TC-53-FIX-ALL-01 unit tests of the candidate branch', () => {
  test(T('TC-53-FIX-ALL-01'), () => {
    const res = {};
    for (const c of CODES) {
      const out = execFileSync(process.execPath, ['--test', '--test-timeout=30000', 'test/client-ip.test.js'], { cwd: backendDir(c), encoding: 'utf8', timeout: 120000, windowsHide: true });
      res[c] = { tests: Number(/# tests (\d+)/.exec(out)?.[1]), pass: Number(/# pass (\d+)/.exec(out)?.[1]), fail: Number(/# fail (\d+)/.exec(out)?.[1]) };
    }
    recordEvidence('TC-53-FIX-ALL-01', { evidence_class: 'isolated unit tests (node --test in each candidate backend, simulated headers)', request: { branch: 'fix/client-ip-trusted-proxies', worktree: 'G07_PROJECT_ROOT' }, response: res, checks: ['6 tests per backend: mode parsing, X-Real-IP parsing (single valid address only), private-peer gate, middleware, real HTTP extraction with forged forwarded headers, buckets per client incl. IPv6 /56, default unchanged'], observations: 'Simulated headers on loopback; not an observation of Railway. No Redis involved.' });
    for (const c of CODES) { expect(res[c].fail).toBe(0); expect(res[c].tests).toBeGreaterThanOrEqual(6); expect(res[c].pass).toBe(res[c].tests); }
  }, 300000);
});

for (const c of CODES) {
  describe(`portal ${c} (candidate)`, () => {
    test(T(`TC-53-FIX-${c}-01`), async () => {
      const A = '203.0.113.9'; const B = '203.0.113.10'; const V6 = '2001:db8:1::5';
      // ---- default configuration: unchanged behaviour (defect reproduced) ----
      let p = await start(c, { cfg, label: 'fix-default' }); let edge = await startEdge2(p); const base = {};
      try {
        const a1 = rl((await via(edge, A)).headers); const b1 = rl((await via(edge, B)).headers); // edge alternates .81/.82
        const a2 = rl((await via(edge, A)).headers);
        const d1 = rl((await via(edge, B, { 'x-sim-edge-ip': '198.51.100.81' })).headers); // a different client through A's edge address
        base.remaining = { A1: a1.remaining, B1: b1.remaining, A2: a2.remaining, B_via_A_edge: d1.remaining }; base.keys = (await redisKeys(c, `${prefix(c)}api:*`)).map((k) => k.split(':').slice(4).join(':'));
      } finally { await edge.stop(); await p.stop(); }
      // ---- trusted ranges configured ----
      p = await start(c, { cfg, label: 'fix-trusted', extraEnv: { CLIENT_IP_SOURCE: SOURCE } }); edge = await startEdge2(p); const fixed = {};
      try {
        const r = async (client, headers, label) => { const x = await via(edge, client, headers); const h = rl(x.headers); fixed[label] = { status: x.status, remaining: h.remaining }; return h.remaining; };
        const a1 = await r(A, {}, 'A first (edge .81)'); const b1 = await r(B, {}, 'B first (edge .82)'); const a2 = await r(A, {}, 'A second (edge .81)'); const a3 = await r(A, { 'x-sim-edge-ip': '198.51.100.99' }, 'A third (edge .99)');
        const f1 = await r(A, { 'x-forwarded-for': '192.0.2.10' }, 'A + forged X-Forwarded-For 192.0.2.10'); const f2 = await r(A, { 'x-real-ip': '192.0.2.20' }, 'A + forged X-Real-IP 192.0.2.20');
        const f3 = await r(A, { forwarded: 'for=192.0.2.30' }, 'A + forged Forwarded for=192.0.2.30'); const f4 = await r(A, { 'x-forwarded-for': '198.51.100.5, 10.0.0.1' }, 'A + forged XFF inside the edge range');
        const m1 = await r(A, { 'x-forwarded-for': 'not-an-ip,,' }, 'A + malformed X-Forwarded-For'); const m2 = await r(A, { 'x-forwarded-for': '' }, 'A + empty X-Forwarded-For');
        const v1 = await r(V6, {}, 'IPv6 client first'); const v2 = await r(V6, { 'x-forwarded-for': '192.0.2.10' }, 'IPv6 client + forged XFF');
        const keys = (await redisKeys(c, `${prefix(c)}api:*`)).map((k) => k.split(':').slice(4).join(':'));
        fixed.keys = keys;
        recordEvidence(`TC-53-FIX-${c}-01`, { evidence_class: 'isolated integration: candidate branch, real backend + real ioredis/rate-limit-redis, Redis TEST DOUBLE (not real Redis), simulated two-hop edge', request: { branch: 'fix/client-ip-trusted-proxies', default: base, clientIpSource: SOURCE, edgeShape: 'X-Forwarded-For = [forged..., client, edge]; X-Real-IP overwritten with the client' }, response: fixed,
          checks: ['default: unchanged, keys are edge addresses and clients share a bucket', 'trusted ranges: per-client buckets, same client through three edge addresses keeps one bucket, forged/malformed headers never create or hijack a bucket, Redis holds only client keys'], observations: 'Simulation of the production chain observed on Admin (F-G07-03 diagnostic). Real Redis behaviour is not covered by this test.' });
        // default configuration behaves as before: the keys are the edge addresses
        expect(base.keys.every((k) => k.startsWith('198.51.100.'))).toBe(true); expect([...base.keys].sort()).toEqual(['198.51.100.81', '198.51.100.82']);
        expect(base.remaining.A2).toBe(base.remaining.A1 - 1); expect(base.remaining.B_via_A_edge).toBe(base.remaining.A2 - 1); // defect reproduced: another client behind the same edge address shares the bucket
        // fixed: A counts down in one bucket across every edge address and every forged variant
        const seq = [a1, a2, a3, f1, f2, f3, f4, m1]; for (let i = 1; i < seq.length; i++) expect(seq[i]).toBe(seq[i - 1] - 1);
        expect(b1).toBe(a1); // B has its own full bucket
        expect(m2).toBe(m1 - 1); // empty header: still A's bucket (peer is the edge emulator's client header)
        expect(v1).toBe(a1); expect(v2).toBe(v1 - 1);
        expect(keys).toEqual([A, B, '2001:db8:1::/56'].sort());
      } finally { await edge.stop(); await p.stop(); }
    }, 300000);

    test(T(`TC-53-FIX-${c}-02`), async () => {
      const o = 100 + Math.floor(Math.random() * 100); const D = `203.0.113.${o}`; const C1 = `203.0.113.${o + 1}`; const C2 = `203.0.113.${(o + 2) % 256}`; // random per run: no clash with rows left by earlier runs or the other portals' tests
      const emailFor = (n) => `fix-audit-${n}-${Date.now()}@example.invalid`;
      const mark = async () => { await sleep(2500); return (await pool.query("select coalesce(max(created_at), '-infinity'::timestamptz) as m from audit_logs")).rows[0].m; }; // DB clock, not the test machine's
      const rows = async (since) => { await sleep(2500); return (await pool.query("select event_type, details->>'ip' as ip, details->>'portal' as portal from audit_logs where created_at > $1 and event_type in ('login_failed','unauthenticated_access') order by created_at", [since])).rows.filter((r) => /^(198\.51\.100\.|203\.0\.113\.|192\.0\.2\.)/.test(r.ip ?? '')); }; // writes of the unauthenticated-access row are fire-and-forget; only this test's addresses
      const res = {};
      // default configuration
      let p = await start(c, { cfg, label: 'fix-audit-default' }); let edge = await startEdge2(p);
      try { const t0 = await mark(); await via(edge, D, { 'content-type': 'application/json' }, '/api/auth/login-failed', 'POST', JSON.stringify({ email: emailFor('d') })); await via(edge, D, {}, '/api/auth/password', 'POST'); res.defaultRows = (await rows(t0)); } finally { await edge.stop(); await p.stop(); }
      // trusted ranges
      p = await start(c, { cfg, label: 'fix-audit-trusted', extraEnv: { CLIENT_IP_SOURCE: SOURCE } }); edge = await startEdge2(p);
      try {
        const t1 = await mark(); const j = { 'content-type': 'application/json' };
        await via(edge, C1, j, '/api/auth/login-failed', 'POST', JSON.stringify({ email: emailFor('a') }));
        await via(edge, C2, { ...j, 'x-forwarded-for': '192.0.2.10', 'x-real-ip': '192.0.2.20' }, '/api/auth/login-failed', 'POST', JSON.stringify({ email: emailFor('b') }));
        await via(edge, C1, { 'x-forwarded-for': '192.0.2.10' }, '/api/auth/password', 'POST');
        res.trustedRows = await rows(t1);
      } finally { await edge.stop(); await p.stop(); }
      recordEvidence(`TC-53-FIX-${c}-02`, { evidence_class: 'isolated integration: candidate branch, real backend, test Supabase project, simulated two-hop edge', request: { sent: ['POST /api/auth/login-failed (client C1; default phase uses client D)', 'POST /api/auth/login-failed (client C2 with forged X-Forwarded-For and X-Real-IP)', 'POST /api/auth/password without token (client C1, forged X-Forwarded-For)'] }, response: res,
        checks: ['default configuration: the audit address is an edge address (defect reproduced)', 'trusted ranges: audit address equals the client, forged values never appear'], observations: 'Audit rows written during the run are removed by the Group 07 cleanup.' });
      const dRows = res.defaultRows; // default configuration: the audit address is an edge address, never the client D
      expect(dRows.some((r) => r.event_type === 'login_failed' && r.ip.startsWith('198.51.100.'))).toBe(true); expect(dRows.some((r) => r.event_type === 'unauthenticated_access' && r.ip.startsWith('198.51.100.'))).toBe(true); expect(dRows.some((r) => r.ip === D)).toBe(false);
      const t = res.trustedRows.map((r) => `${r.event_type}:${r.ip}`); // trusted ranges: exactly one row per request with the client address, forged values absent
      for (const want of [`login_failed:${C1}`, `login_failed:${C2}`, `unauthenticated_access:${C1}`]) expect(t.filter((x) => x === want).length).toBe(1);
      expect(res.trustedRows.some((r) => /^192\.0\.2\./.test(r.ip))).toBe(false);
    }, 300000);
  });
}
