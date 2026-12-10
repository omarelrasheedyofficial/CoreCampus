// Group 07 window recovery (real time): TC-53-*-05 (API limiter) and TC-54-*-02 (authentication limiter). All four real backends are started, both limiters are exhausted,
// then the test waits for the Retry-After announced by the 429 responses (15 minutes minus the time already elapsed) and verifies that legitimate traffic is accepted again.
// Run this file on its own (it takes about 16 minutes): node shared/reporting/run.mjs --group 07 --only TC-53-ADM-05,...
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { CODES, ACCT, WINDOW_S, start, raw, json, sleep, loadVerifiedTestConfig, testContext, recordEvidence, probeLimit, rl } from '../lib/g07.mjs';

const S = buildScenarios(); const T = (id) => `${id} ${S[id].title}`;
let cfg; let ctx; const P = {}; const state = {}; let waited = false; let t0;
const PROBE = '/api/ratelimit-probe';

beforeAll(async () => {
  cfg = loadVerifiedTestConfig(); ctx = testContext(); t0 = Date.now();
  for (const c of CODES) {
    P[c] = await start(c, { cfg, label: 'recovery', keepState: c !== CODES[0] }); const email = ctx.account(ACCT[c]).email;
    const api = await probeLimit(`${P[c].url}${PROBE}`);
    let auth = null; let n = 0; for (; n < 14; n++) { auth = await raw(`${P[c].url}/api/auth/login-failed`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) }); if (auth.status === 429) break; }
    state[c] = { apiRefusedAt: Date.now(), apiRetryAfter: rl(api.refused?.headers ?? {}).retryAfter, authRefusedAt: Date.now(), authRetryAfter: rl(auth.headers).retryAfter, apiStatus: api.refused?.status, authStatus: auth.status, authAccepted: n };
  }
}, 600000);
afterAll(async () => { for (const c of CODES) await P[c]?.stop(); });

async function waitForWindow() {
  if (waited) return; waited = true;
  const until = Math.max(...CODES.flatMap((c) => [state[c].apiRefusedAt + state[c].apiRetryAfter * 1000, state[c].authRefusedAt + state[c].authRetryAfter * 1000])) + 5000;
  while (Date.now() < until) await sleep(Math.min(30000, until - Date.now()));
}

for (const c of CODES) {
  describe(`portal ${c}`, () => {
    test(T(`TC-53-${c}-05`), async () => {
      expect(state[c].apiStatus).toBe(429); await waitForWindow();
      const r = await raw(`${P[c].url}${PROBE}`); const a = rl(r.headers); const real = await raw(`${P[c].url}/api/health`);
      recordEvidence(`TC-53-${c}-05`, { evidence_class: 'isolated integration (real time wait)', request: { steps: ['exhaust the API limit', 'wait for Retry-After + 5 s', 'repeat requests'] }, response: { retryAfterAnnouncedSeconds: state[c].apiRetryAfter, windowSecondsConfigured: WINDOW_S, waitedSecondsSinceStart: Math.round((Date.now() - t0) / 1000), afterWindow: { status: r.status, remaining: a.remaining, limit: a.limit }, healthAfterWindow: real.status },
        checks: ['after the announced window the same client is accepted again and the counter is fresh (remaining close to the limit)', 'the announced Retry-After matches a 15-minute window (<= 900 s)'] });
      expect(state[c].apiRetryAfter).toBeLessThanOrEqual(WINDOW_S); expect(r.status).not.toBe(429); expect(a.remaining).toBeGreaterThan(590); expect(real.status).toBe(200);
    }, 1500000);
    test(T(`TC-54-${c}-02`), async () => {
      expect(state[c].authStatus).toBe(429); await waitForWindow();
      const email = ctx.account(ACCT[c]).email; const r = await raw(`${P[c].url}/api/auth/login-failed`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) }); const a = rl(r.headers);
      recordEvidence(`TC-54-${c}-02`, { evidence_class: 'isolated integration (real time wait)', request: { steps: ['exhaust the authentication limiter (10 / 15 min)', 'wait for Retry-After + 5 s', 'repeat the request'] }, response: { acceptedBeforeLimit: state[c].authAccepted, retryAfterAnnouncedSeconds: state[c].authRetryAfter, afterWindow: { status: r.status, remaining: a.remaining, limit: a.limit } },
        checks: ['after the window the authentication route accepts requests again (no permanent lockout) and the budget is fresh'], observations: 'The cooldown equals the window length; there is no escalating or per-account lockout in the application (Supabase Auth is the sign-in authority).' });
      expect(r.status).toBe(204); expect(a.remaining).toBe(LIMITS_AUTH_REMAINING);
    }, 1500000);
  });
}
const LIMITS_AUTH_REMAINING = 9;
