// TC-12-ALL-03: a GENUINE Supabase-issued access token (test project, synthetic Student account) must work before it expires and be
// rejected with HTTP 401 after it expires NATURALLY. The token is never modified; no expiry setting is changed; no production account or
// endpoint is involved (loadVerifiedTestConfig refuses anything but the isolated test project).
//   node 01-authentication/tc12-genuine-expiry.mjs issue    -> sign in, prove the token works NOW, keep it in .runtime (git-ignored, never in evidence)
//   node 01-authentication/tc12-genuine-expiry.mjs verify   -> after exp: send the same token, expect 401; record a NEW run (history untouched)
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { WORKSPACE } from '../shared/config/paths.mjs';
import { startBackend, stopAll, loadVerifiedTestConfig } from '../shared/launch/servers.mjs';
import { testContext } from '../shared/helpers/supa.mjs';
import { buildScenarios } from '../shared/config/group01-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../shared/reporting/normalize.mjs';

const STAGE = process.argv[2];
const ID = 'TC-12-ALL-03';
const STATE = path.join(WORKSPACE, '.runtime', 'tc12-genuine-token.json'); // secret: git-ignored, excluded from every export
const MSG_INVALID = 'Invalid or expired session. Please log in again.';
const cfg = loadVerifiedTestConfig(); const ctx = testContext();
const decode = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url'));
const header = (t) => JSON.parse(Buffer.from(t.split('.')[0], 'base64url'));
const iso = (s) => new Date(s * 1000).toISOString();
const me = async (srv, token) => { const r = await request(srv.url).get('/api/auth/me').set('Authorization', `Bearer ${token}`); return { status: r.status, message: r.body?.message ?? null }; };

if (STAGE === 'issue') {
  const a = ctx.account('STUDENT');
  const s = await ctx.signIn(a.email, a.password);
  const token = s.body?.access_token; if (!token) { console.log('sign-in failed', s.status); process.exit(2); }
  const c = decode(token); const h = header(token);
  const srv = await startBackend('STU', { cfg, label: 'tc12-issue' });
  let before; try { before = await me(srv, token); } finally { await stopAll([srv]); }
  fs.writeFileSync(STATE, JSON.stringify({ token, issuedAt: new Date().toISOString(), iat: c.iat, exp: c.exp, alg: h.alg, kid: h.kid, iss: c.iss, aud: c.aud, role: c.role, lifetime: c.exp - c.iat, before }, null, 2));
  console.log(JSON.stringify({ stage: 'issue', alg: h.alg, lifetime_s: c.exp - c.iat, iat: iso(c.iat), exp: iso(c.exp), before }, null, 2));
  process.exit(before.status === 200 ? 0 : 3);
}

if (STAGE === 'verify') {
  const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const nowS = Math.floor(Date.now() / 1000);
  if (nowS <= st.exp + 5) { console.log(`not expired yet: ${st.exp + 5 - nowS}s remaining`); process.exit(4); }
  const srv = await startBackend('STU', { cfg, label: 'tc12-verify' });
  let after; let control;
  try {
    after = await me(srv, st.token); // the SAME untouched token
    const a = ctx.account('STUDENT'); const fresh = (await ctx.signIn(a.email, a.password)).body?.access_token;
    control = fresh ? await me(srv, fresh) : { status: 'no-token' }; // positive control: the backend still accepts a new genuine token
    if (fresh) await ctx.signOut(fresh).catch(() => {});
  } finally { await stopAll([srv]); }
  await ctx.signOut(st.token).catch(() => {});
  const pass = st.before?.status === 200 && after.status === 401 && after.message === MSG_INVALID && control.status === 200;
  const facts = { token: 'genuine Supabase-issued access token of the synthetic Student account (test project), not modified; value never stored', alg: st.alg, kid_present: !!st.kid, issuer_is_test_project: st.iss === `${cfg.apiUrl}/auth/v1`, lifetime_s: st.lifetime, iat: iso(st.iat), exp: iso(st.exp),
    before_expiry: { at: st.issuedAt, endpoint: 'GET /api/auth/me (Student backend, real JWKS)', ...st.before }, after_expiry: { at: new Date().toISOString(), seconds_after_exp: Math.floor(Date.now() / 1000) - st.exp, ...after }, control_fresh_token_after: control };
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G01`; const startedAt = new Date().toISOString();
  const all = buildScenarios(); const evRoot = path.join(WORKSPACE, '01-authentication/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId);
  fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
  fs.writeFileSync(path.join(rawDir, 'scenarios', `${ID}.json`), JSON.stringify({ request: { method: 'GET', path: '/api/auth/me', authorization: 'Bearer <genuine token, redacted>' }, response: facts, checks: ['before exp: HTTP 200', 'after exp: HTTP 401 with the invalid/expired-session message', 'control: a new genuine token is accepted'] }, null, 2));
  const msg = pass ? `Genuine token (ES256/${st.alg}, lifetime ${st.lifetime}s) accepted before expiry (200) and rejected ${facts.after_expiry.seconds_after_exp}s after exp with 401 "${after.message}"; a fresh genuine token was accepted (200).` : `Unexpected result: before ${JSON.stringify(st.before)}, after ${JSON.stringify(after)}, control ${JSON.stringify(control)}`;
  const items = [{ runner: 'tc12-genuine-expiry', title: `${ID} ${all[ID].title}`, outcome: pass ? 'PASS' : 'FAIL', message: msg, file: 'tc12-genuine-expiry.mjs' }];
  const records = buildRecords({ runId, groupName: '01-authentication', categoryId: 'TC-12', registry: { [ID]: all[ID] }, items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
  for (const r of records) { r.environment = 'isolated test project: real Student backend, genuine Supabase token, natural expiry (no setting changed)'; r.test_conditions = 'two-stage script (issue, wait, verify); automated end to end'; }
  fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
  fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '01', group_name: '01-authentication', started: startedAt, finished: new Date().toISOString(), runner_notes: ['TC-12-ALL-03 genuine token natural expiry (targeted, two-stage script).'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
  fs.rmSync(STATE, { force: true });
  console.log(runId, records[0].outcome); console.log(msg);
  process.exit(pass ? 0 : 1);
}
console.log('usage: issue | verify'); process.exit(64);
