// Group 07 shared-store behaviour that can be proven WITHOUT a real Redis server (the owner decided not to run a local or test Redis):
//  - TC-53-*-07  Redis unreachable (REDIS_URL points at a closed loopback port): failure policy of the real backend of each portal
//  - TC-53-ALL-08 BLOCKED (needs a real Redis)
//  - TC-53-ALL-09 deployment safety: no REDIS_URL -> per-process limits + warning
//  - TC-53-ALL-10 start-up guard: RATE_LIMIT_REQUIRE_REDIS=true without REDIS_URL -> the process refuses to start
// Only loopback and the isolated test project are used. Production is never contacted.
import fs from 'node:fs';
import path from 'node:path';
import { describe, test, expect, beforeAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { CODES, ACCT, start, raw, sleep, loadVerifiedTestConfig, testContext, recordEvidence, rl, restart } from '../lib/g07.mjs';

const S = buildScenarios(); const T = (id) => `${id} ${S[id].title}`;
const JSON_H = { 'content-type': 'application/json' }; const DEAD_REDIS = 'redis://127.0.0.1:1/15';
let cfg; let ctx;
beforeAll(() => { cfg = loadVerifiedTestConfig(); ctx = testContext(); });
const logText = (code, label) => { const dir = process.env.SECURITY_EVIDENCE_DIR; const f = dir && path.join(dir, `backend-${code}-${label}-production.log`); return f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; };

for (const c of CODES) {
  describe(`portal ${c}`, () => {
    test(T(`TC-53-${c}-07`), async () => {
      const label = `redis-down-${c}`; const p = await start(c, { cfg, label, redisUrl: DEAD_REDIS, keepState: true });
      try {
        await sleep(1500);
        const api = []; for (let i = 0; i < 3; i++) { const t = Date.now(); const r = await raw(`${p.url}/api/health`); api.push({ status: r.status, ms: Date.now() - t, rateLimitHeader: Boolean(r.headers.ratelimit) }); }
        const email = ctx.account(ACCT[c]).email; const lf = await raw(`${p.url}/api/auth/login-failed`, { method: 'POST', headers: JSON_H, body: JSON.stringify({ email }) });
        const pw = await raw(`${p.url}/api/auth/password`, { method: 'POST', headers: JSON_H, body: '{}' });
        let otp = null;
        if (c === 'ADM') { const a = ctx.account(ACCT.ADM); const login = await ctx.signIn(a.email, a.password); const token = login.body?.access_token; const H = { Authorization: `Bearer ${token}`, ...JSON_H };
          const status = await raw(`${p.url}/api/auth/email-otp/status`, { headers: H }); const send = await raw(`${p.url}/api/auth/email-otp/send`, { method: 'POST', headers: H, body: '{}' }); otp = { statusRoute: status.status, sendStatus: send.status, sendBody: send.text.slice(0, 100) }; if (token) await ctx.signOut(token).catch(() => {}); }
        const log = logText(c, label);
        recordEvidence(`TC-53-${c}-07`, { evidence_class: 'isolated integration (real backend NODE_ENV=production, REDIS_URL = closed loopback port; no Redis server involved)', request: { steps: ['start the backend with an unreachable Redis', '3 x GET /api/health', 'POST /api/auth/login-failed and /api/auth/password', c === 'ADM' ? 'Admin OTP status and send' : 'no OTP route in this portal'] },
          response: { generalApi: api, loginFailed: { status: lf.status, retryAfter: lf.headers['retry-after'], body: lf.text.slice(0, 100) }, password: { status: pw.status, body: pw.text.slice(0, 100) }, adminOtp: otp, logHasFailClosedLine: /fail closed/.test(log), logContainsRedisUrl: /redis:\/\//.test(log) },
          checks: ['general API: HTTP 200 on every request, no hang (fail open), no RateLimit header', 'authentication routes: 503 with Retry-After (fail closed)', c === 'ADM' ? 'Admin OTP send: 503 (fail closed) while the status route (no limiter) stays 200' : 'portal has no OTP limiter', 'the log does not contain a Redis URL'], observations: 'Recovery after Redis returns, and the exact counter behaviour with a live Redis, are NOT tested here (no real Redis in the isolated environment).' });
        expect(api.every((a) => a.status === 200 && a.ms < 3000 && !a.rateLimitHeader)).toBe(true); expect(lf.status).toBe(503); expect(lf.headers['retry-after']).toBe('30'); expect(pw.status).toBe(503);
        if (c === 'ADM') { expect(otp.statusRoute).toBe(200); expect(otp.sendStatus).toBe(503); }
        expect(/redis:\/\//.test(log)).toBe(false);
      } finally { await p.stop(); }
    }, 300000);
  });
}

describe('shared Redis: configuration safety', () => {
  test.skip(`TC-53-ALL-08 [BLOCKED] ${S['TC-53-ALL-08'].title}`, () => {});

  test(T('TC-53-ALL-09'), async () => {
    const label = 'noredis'; const p = await start('STU', { cfg, label, redisUrl: null }); let p2;
    try {
      const first = await raw(`${p.url}/api/health`); const f = rl(first.headers); await raw(`${p.url}/api/health`); const second = rl((await raw(`${p.url}/api/health`)).headers);
      const log = logText('STU', label); p2 = await restart(p, { cfg, label: 'noredis2', redisUrl: null }); const after = rl((await raw(`${p2.url}/api/health`)).headers);
      recordEvidence('TC-53-ALL-09', { evidence_class: 'isolated integration (real backend NODE_ENV=production without REDIS_URL)', request: { steps: ['start the Student backend without REDIS_URL', 'send requests', 'restart', 'send a request'] }, response: { started: true, limit: f.limit, remainingDecreases: second.remaining < f.remaining, afterRestartRemaining: after.remaining, logWarnsMissingRedisUrl: /REDIS_URL is not set/.test(log) },
        checks: ['without REDIS_URL the backend starts and limits with the 600 threshold', 'the counter lives in the process and resets on restart: the behaviour before REDIS_URL is added', 'a production warning is logged'], observations: 'This is the state of a service that has the new code but not the Redis variable. With RATE_LIMIT_REQUIRE_REDIS=true this state is refused (TC-53-ALL-10).' });
      expect(first.status).toBe(200); expect(f.limit).toBe(600); expect(second.remaining).toBeLessThan(f.remaining); expect(after.remaining).toBeGreaterThan(second.remaining); expect(/REDIS_URL is not set/.test(log)).toBe(true);
    } finally { await p?.stop(); await p2?.stop(); }
  }, 240000);

  test(T('TC-53-ALL-10'), async () => {
    const results = {};
    for (const c of CODES) {
      const label = `guard-${c}`; let started = false;
      try { const p = await start(c, { cfg, label, redisUrl: null, extraEnv: { RATE_LIMIT_REQUIRE_REDIS: 'true' } }); started = true; await p.stop(); } catch { /* expected: the backend refuses to start */ }
      const log = logText(c, label); results[c] = { refusedToStart: !started, logMentionsRequirement: /REDIS_URL is required/.test(log), logContainsRedisUrlOrPassword: /redis:\/\/|default:[^@\s]+@/.test(log) };
    }
    recordEvidence('TC-53-ALL-10', { evidence_class: 'isolated integration (real backends, RATE_LIMIT_REQUIRE_REDIS=true, REDIS_URL unset)', request: { steps: ['start each of the four backends with RATE_LIMIT_REQUIRE_REDIS=true and no REDIS_URL'] }, response: results,
      checks: ['the process exits instead of serving with per-process limits (the platform then keeps the previous deployment)', 'the error names the missing variable and shows no credentials'], observations: 'Only the missing-variable case is covered. A wrong or unreachable REDIS_URL is not a start-up error by design (fail open for the API, fail closed for authentication).' });
    for (const c of CODES) { expect(results[c].refusedToStart).toBe(true); expect(results[c].logMentionsRequirement).toBe(true); expect(results[c].logContainsRedisUrlOrPassword).toBe(false); }
  }, 600000);
});
