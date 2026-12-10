import fs from 'node:fs';
import { testContext } from '../shared/helpers/supa.mjs';
const t = testContext(); const { api, cfg } = t;
const S = { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
const out = { checkedAt: new Date().toISOString(), adminCreateUser: [], sharedAccountsRestored: {} };
for (const [why, pw] of [['meets portal/backend policy (10+, upper, lower, digit), no symbol', 'Abcdefgh12'], ['meets portal policy + symbol', 'Abcdefgh12!']]) {
  const email = `policy-probe-${Math.random().toString(36).slice(2, 9)}@campuscore.test`;
  const r = await fetch(`${api}/auth/v1/admin/users`, { method: 'POST', headers: S, body: JSON.stringify({ email, password: pw, email_confirm: true, app_metadata: { must_change_password: true } }) });
  const b = await r.json().catch(() => ({}));
  out.adminCreateUser.push({ case: why, status: r.status, code: b.error_code ?? b.code ?? null, message: (b.msg ?? b.message ?? '').slice(0, 160) });
  if (b.id) await fetch(`${api}/auth/v1/admin/users/${b.id}`, { method: 'DELETE', headers: S });
}
for (const role of ['ADMIN', 'STUDENT', 'LECTURER', 'LAB_TEACHER']) {
  const a = t.account(role); const r = await t.signIn(a.email, a.password);
  out.sharedAccountsRestored[role] = { signIn: r.status, mustChangePassword: r.status === 200 ? t.decode(r.body.access_token).app_metadata?.must_change_password ?? false : null };
}
fs.writeFileSync('env-parity/policy-mismatch-probe.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));
