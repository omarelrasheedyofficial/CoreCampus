import fs from 'node:fs';
import { testContext } from '../shared/helpers/supa.mjs';
const t = testContext(); const { api, cfg } = t;
const A = { apikey: cfg.env.TEST_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' };
const S = { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
const J = async (r) => ({ status: r.status, body: await r.json().catch(() => null) });
const email = `parity-probe-${Math.random().toString(36).slice(2, 10)}@campuscore.test`, password = 'Pr0be!Start#42x';
const u = (await J(await fetch(`${api}/auth/v1/admin/users`, { method: 'POST', headers: S, body: JSON.stringify({ email, password, email_confirm: true }) }))).body;
const res = {};
try {
  const s1 = (await t.signIn(email, password)).body;
  res.access_token_expires_in_seconds = s1.expires_in;
  const claims = t.decode(s1.access_token); res.jwt_lifetime_from_claims = claims.exp - claims.iat; res.jwt_alg_header = JSON.parse(Buffer.from(s1.access_token.split('.')[0], 'base64url')).alg;
  const s2 = (await t.signIn(email, password)).body; // second login
  res.single_session_enforced = (await t.getUser(s1.access_token)).status !== 200;   // false => multiple sessions allowed (matches OFF)
  const refresh = async (rt) => J(await fetch(`${api}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: A, body: JSON.stringify({ refresh_token: rt }) }));
  const r1 = await refresh(s2.refresh_token);
  const reuseWithin = await refresh(s2.refresh_token);           // immediately: inside the reuse interval
  res.refresh_reuse_within_interval = reuseWithin.status;       // expected 200 when interval = 10s
  await new Promise((r) => setTimeout(r, 12000));
  const reuseAfter = await refresh(s2.refresh_token);            // after 12s: reuse -> must be refused
  res.refresh_reuse_after_12s = reuseAfter.status;
  const childStillValid = await refresh(r1.body.refresh_token);  // compromised-token detection revokes the whole family
  res.child_token_after_reuse_detected = childStillValid.status; // 400/401 => family revoked (matches ON)
} finally { await fetch(`${api}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: S }); }
fs.writeFileSync('env-parity/auth-probe-2-session-settings.json', JSON.stringify(res, null, 2));
console.log(res);
