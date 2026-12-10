// Behavioural probe of the TEST project's Auth configuration (no dashboard/management token needed).
// Creates ONE throwaway synthetic user, probes, deletes it. Records statuses/messages only, never tokens.
// node env-parity/auth-probe.mjs <label>
import fs from 'node:fs';
import { testContext } from '../shared/helpers/supa.mjs';
import { redact } from '../shared/helpers/redact.mjs';

const label = process.argv[2] ?? 'unlabelled';
const t = testContext(); const { api, cfg } = t;
const anonH = { apikey: cfg.env.TEST_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' };
const svcH = { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
const J = async (r) => { let b = null; try { b = await r.json(); } catch {} return { status: r.status, body: b }; };
const brief = (r) => ({ status: r.status, code: r.body?.error_code ?? r.body?.code ?? null, msg: (r.body?.msg ?? r.body?.message ?? r.body?.error_description ?? null) });
const out = { label, at: new Date().toISOString(), settings: {}, policy: [], nativeCurrentPassword: [], workflows: [] };

const settings = await (await fetch(`${api}/auth/v1/settings`, { headers: anonH })).json();
out.settings = { disable_signup: settings.disable_signup, mailer_autoconfirm: settings.mailer_autoconfirm, providers: Object.entries(settings.external ?? {}).filter(([, v]) => v).map(([k]) => k) };

const mkUser = async (extra = {}) => {
  const email = `parity-probe-${Math.random().toString(36).slice(2, 10)}@campuscore.test`;
  const password = 'Pr0be!Start#42x';
  const r = await J(await fetch(`${api}/auth/v1/admin/users`, { method: 'POST', headers: svcH, body: JSON.stringify({ email, password, email_confirm: true, ...extra }) }));
  if (r.status >= 300) throw new Error('probe user create failed ' + JSON.stringify(brief(r)));
  return { id: r.body.id, email, password };
};
const del = (id) => fetch(`${api}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: svcH });
const login = async (u, pw = u.password) => { const r = await t.signIn(u.email, pw); return r.status === 200 ? r.body.access_token : null; };

const created = [];
try {
  // ---- 1. password policy + native current-password, via the user's OWN session (PUT /auth/v1/user)
  const u = await mkUser(); created.push(u.id);
  let tok = await login(u); let cur = u.password;
  const cases = [
    ['Ab1!xyz', '7 chars, all 4 classes'], ['abcdefghij', '10 lower only'], ['Abcdefgh12', '10, no symbol'],
    ['Abcdefgh!!', '10, no digit'], ['abcdefgh1!', '10, no upper'], ['ABCDEFGH1!', '10, no lower'],
    ['Abcdef12', 'TC-09 case: 8 chars, no symbol'], ['Password123!', 'common/leaked-style, meets rules'], ['Str0ng!Pass1x', 'valid under production rules'],
  ];
  for (const [pw, why] of cases) {
    const r = await t.updateOwnUser(tok, { password: pw }); // NO current_password, NO nonce
    out.policy.push({ password_case: why, ...brief(r), accepted: r.status === 200 });
    if (r.status === 200) cur = pw;
  }
  // native current-password behaviour (meaningful only once 'Require current password' is ON)
  const next = 'N3w!Passw0rd#a';
  const noCur = await t.updateOwnUser(tok, { password: next });
  out.nativeCurrentPassword.push({ case: 'no current_password', ...brief(noCur), accepted: noCur.status === 200 }); if (noCur.status === 200) cur = next;
  const wrong = await t.updateOwnUser(tok, { password: 'N3w!Passw0rd#b', current_password: 'definitely-wrong' });
  out.nativeCurrentPassword.push({ case: 'wrong current_password', ...brief(wrong), accepted: wrong.status === 200 }); if (wrong.status === 200) cur = 'N3w!Passw0rd#b';
  const right = await t.updateOwnUser(tok, { password: 'N3w!Passw0rd#c', current_password: cur });
  out.nativeCurrentPassword.push({ case: 'correct current_password', ...brief(right), accepted: right.status === 200 }); if (right.status === 200) cur = 'N3w!Passw0rd#c';
  u.password = cur;

  // ---- 2. workflows the portals actually use (all server-side/admin paths)
  const w = (name, r, extra = {}) => out.workflows.push({ workflow: name, ...brief(r), ok: r.status >= 200 && r.status < 300, ...extra });
  // a) backend change-password: verify current via service-key sign-in, then admin update
  const chk = await J(await fetch(`${api}/auth/v1/token?grant_type=password`, { method: 'POST', headers: svcH, body: JSON.stringify({ email: u.email, password: u.password }) }));
  w('backend verifies current password (service-key signInWithPassword)', chk);
  const adm = await J(await fetch(`${api}/auth/v1/admin/users/${u.id}`, { method: 'PUT', headers: svcH, body: JSON.stringify({ password: 'Adm1n!Changed#9z', app_metadata: { must_change_password: false } }) }));
  w('backend sets new password (admin updateUserById, no current_password)', adm); if (adm.status === 200) u.password = 'Adm1n!Changed#9z';
  const relog = await login(u); out.workflows.push({ workflow: 'user can sign in with the new password', ok: !!relog });
  // b) mandatory first-login change
  const f = await mkUser({ app_metadata: { must_change_password: true } }); created.push(f.id);
  const ft = await login(f); out.workflows.push({ workflow: 'first login token carries must_change_password=true', ok: !!ft && t.decode(ft).app_metadata?.must_change_password === true });
  const fa = await J(await fetch(`${api}/auth/v1/admin/users/${f.id}`, { method: 'PUT', headers: svcH, body: JSON.stringify({ password: 'F1rst!Changed#7y', app_metadata: { must_change_password: false } }) }));
  w('first-login change clears flag (admin update)', fa);
  const ft2 = await login(f, 'F1rst!Changed#7y'); out.workflows.push({ workflow: 'after first-login change token has must_change_password=false', ok: !!ft2 && t.decode(ft2).app_metadata?.must_change_password === false });
  // c) admin-initiated reset: recovery link -> verify -> session (amr recovery); the app then calls its own backend, not PUT /user
  const g = await J(await fetch(`${api}/auth/v1/admin/generate_link`, { method: 'POST', headers: svcH, body: JSON.stringify({ type: 'recovery', email: u.email }) }));
  const th = g.body?.hashed_token; w('recovery link generation (no email sent)', g);
  if (th) {
    const v = await J(await fetch(`${api}/auth/v1/verify`, { method: 'POST', headers: anonH, body: JSON.stringify({ type: 'recovery', token_hash: th }) }));
    w('recovery token verifies into a session', v, { amr_methods: v.body?.access_token ? (t.decode(v.body.access_token).amr ?? []).map((a) => a.method) : [] });
    if (v.body?.access_token) {
      const rr = await t.updateOwnUser(v.body.access_token, { password: 'Rec0very!Set#5x' });
      out.workflows.push({ workflow: 'INFO: native PUT /user from a recovery session (the app does NOT use this path)', ...brief(rr), ok: rr.status === 200 });
    }
  }
} finally { for (const id of created) await del(id).catch(() => {}); }
out.cleanup = `deleted ${created.length} probe users`;
const file = `auth-probe-${label}.json`;
fs.writeFileSync(new URL(`./${file}`, import.meta.url), redact(JSON.stringify(out, null, 2)));
console.log(JSON.stringify({ file, settings: out.settings }, null, 1));
for (const p of out.policy) console.log(String(p.accepted ? 'ACCEPT' : 'REJECT').padEnd(7), p.password_case.padEnd(42), p.status, p.code ?? '');
for (const p of out.nativeCurrentPassword) console.log(String(p.accepted ? 'ACCEPT' : 'REJECT').padEnd(7), ('current-pw: ' + p.case).padEnd(42), p.status, p.code ?? '');
for (const p of out.workflows) console.log(String(p.ok ? 'OK' : 'FAIL').padEnd(7), p.workflow, p.status ?? '', p.code ?? '');
