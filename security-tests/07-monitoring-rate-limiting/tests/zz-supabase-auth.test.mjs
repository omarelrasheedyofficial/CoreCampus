// Group 07 TC-54 provider part: Supabase Auth password sign-in and recovery initiation of the TEST project (not CampusCore code: the browser talks to Supabase directly).
// Runs last on purpose: the provider throttle measurement can temporarily block sign-ins from this machine, so it polls until the valid sign-in works again.
import { describe, test, expect, beforeAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { ACCT, sleep, rid, loadVerifiedTestConfig, testContext, recordEvidence } from '../lib/g07.mjs';

const S = buildScenarios(); const T = (id) => `${id} ${S[id].title}`;
let cfg; let ctx; let api; let anon;
beforeAll(() => { cfg = loadVerifiedTestConfig(); ctx = testContext(); api = cfg.apiUrl; anon = cfg.env.TEST_SUPABASE_ANON_KEY; });
const signin = async (email, password) => { const r = await fetch(`${api}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(20000) }); const text = await r.text(); let b = null; try { b = JSON.parse(text); } catch { /* not json */ } return { status: r.status, code: b?.error_code ?? b?.code ?? null, message: b?.msg ?? b?.error_description ?? b?.message ?? null, ok: Boolean(b?.access_token), retryAfter: r.headers.get('retry-after'), access: b?.access_token, headers: { 'retry-after': r.headers.get('retry-after'), 'x-sb-error-code': r.headers.get('x-sb-error-code') } }; };
const shape = (r) => `${r.status}|${r.code}|${r.message}`;

describe('Supabase Auth (provider)', () => {
  test(T('TC-54-ALL-SUP-01'), async () => {
    const a = ctx.account(ACCT.STU); const unknown = `no-such-${rid().toLowerCase()}@campuscore.test`; const wrongPw = `Wrong-${rid()}-pw!`;
    const existing = []; const missing = [];
    for (let i = 0; i < 3; i++) { existing.push(await signin(a.email, wrongPw)); missing.push(await signin(unknown, wrongPw)); await sleep(500); }
    const valid = await signin(a.email, a.password); if (valid.access) await ctx.signOut(valid.access).catch(() => {});
    // provider throttle: wrong passwords for an UNKNOWN synthetic address only (no real account is touched), at most 40 attempts
    const burst = []; let firstThrottle = null; for (let i = 1; i <= 40; i++) { const r = await signin(unknown, wrongPw); burst.push(r.status); if (r.status === 429) { firstThrottle = { attempt: i, status: r.status, code: r.code, message: r.message, headers: r.headers }; break; } }
    let blockedValid = null; let recoveredAfterSeconds = null; const t0 = Date.now();
    if (firstThrottle) { blockedValid = (await signin(a.email, a.password)).status; for (let s = 0; s < 22; s++) { const r = await signin(a.email, a.password); if (r.ok) { recoveredAfterSeconds = Math.round((Date.now() - t0) / 1000); await ctx.signOut(r.access).catch(() => {}); break; } await sleep(20000); } }
    else { const r = await signin(a.email, a.password); if (r.ok) await ctx.signOut(r.access).catch(() => {}); }
    const same = new Set([...existing, ...missing].map(shape)).size === 1;
    recordEvidence('TC-54-ALL-SUP-01', { evidence_class: 'isolated integration against Supabase Auth of the test project (provider behaviour; the CampusCore backend is not in this path)', request: { endpoint: 'POST /auth/v1/token?grant_type=password', attempts: { wrongPasswordExistingSynthetic: 3, wrongPasswordUnknownSynthetic: 3, validPassword: 1, throttleBurstUnknownAddress: burst.length } },
      response: { enumeration: { existingAccountAnswers: [...new Set(existing.map(shape))], unknownAccountAnswers: [...new Set(missing.map(shape))], identical: same }, validPasswordAfterWrongAttempts: valid.status, accountLockedByWrongAttempts: !valid.ok, providerThrottle: firstThrottle, attemptsInBurst: burst.length, signInWhileThrottledFromSameClient: blockedValid, recoveredAfterSeconds },
      checks: ['wrong password and unknown account are indistinguishable (status, error code, message): no enumeration', 'three wrong attempts do not lock the account: the valid password still signs in, so an attacker who knows only the e-mail cannot lock the victim out (there is no per-account lockout)', 'the provider throttles by client address: the 429 comes from Supabase (error body from the provider, no CampusCore code involved), it also blocks the legitimate account from the same address while it lasts, and clears after the window'], observations: firstThrottle ? `Measured: first provider 429 on attempt ${firstThrottle.attempt} of this burst (earlier sign-ins from this machine in the previous minutes may count toward the same window). The configured limit itself is NOT confirmed from configuration (TC-54-ALL-SUP-03 BLOCKED).` : 'No provider throttle was reached within 40 attempts from this address.' });
    expect(same).toBe(true); expect(valid.ok).toBe(true); if (firstThrottle) { expect(firstThrottle.code ?? firstThrottle.message).toBeTruthy(); expect(recoveredAfterSeconds).not.toBeNull(); }
  }, 900000);

  // TC-54-ALL-SUP-02: the first attempt (RUN-20261204T211301Z-G07) sent two recovery requests and FAILED the identical-answer assertion because of the non-deliverable synthetic domain (see registry). Re-recorded as BLOCKED; the assertion was not weakened.
  test.skip(`TC-54-ALL-SUP-02 [BLOCKED] ${S['TC-54-ALL-SUP-02'].title}`, () => {});

  test.skip(`TC-54-ALL-SUP-03 [BLOCKED] ${S['TC-54-ALL-SUP-03'].title}`, () => {});
});
