import { testContext } from '../shared/helpers/supa.mjs';
const t = testContext(); const { api, cfg } = t;
const A = { apikey: cfg.env.TEST_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' };
const S = { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
const J = async (r) => ({ status: r.status, body: await r.json().catch(() => null) });
const email = `parity-probe-${Math.random().toString(36).slice(2, 10)}@campuscore.test`, password = 'Pr0be!Start#42x';
const u = (await J(await fetch(`${api}/auth/v1/admin/users`, { method: 'POST', headers: S, body: JSON.stringify({ email, password, email_confirm: true }) }))).body;
const refresh = async (rt) => J(await fetch(`${api}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: A, body: JSON.stringify({ refresh_token: rt }) }));
try {
  const s = (await t.signIn(email, password)).body;
  const r1 = await refresh(s.refresh_token); console.log('T0->T1', r1.status);
  const r2 = await refresh(r1.body.refresh_token); console.log('T1->T2', r2.status);
  await new Promise((r) => setTimeout(r, 12000));
  const reuse = await refresh(s.refresh_token); console.log('reuse T0 after 12s', reuse.status, reuse.body?.error_code ?? reuse.body?.code ?? '', reuse.body?.msg ?? '');
  const t2 = await refresh(r2.body.refresh_token); console.log('T2 after reuse detected', t2.status, t2.body?.error_code ?? '');
} finally { await fetch(`${api}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: S }); }

