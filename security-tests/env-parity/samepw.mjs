import { testContext } from '../shared/helpers/supa.mjs';
const t = testContext(); const { api, cfg } = t;
const S = { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
const email = `same-pw-${Math.random().toString(36).slice(2, 8)}@campuscore.test`; const pw = 'Pr0be!Start#42x';
const u = await (await fetch(`${api}/auth/v1/admin/users`, { method: 'POST', headers: S, body: JSON.stringify({ email, password: pw, email_confirm: true }) })).json();
const r = await fetch(`${api}/auth/v1/admin/users/${u.id}`, { method: 'PUT', headers: S, body: JSON.stringify({ password: pw }) });
console.log('admin update to the SAME password ->', r.status, JSON.stringify(await r.json().catch(() => ({}))).slice(0, 200));
await fetch(`${api}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: S });
