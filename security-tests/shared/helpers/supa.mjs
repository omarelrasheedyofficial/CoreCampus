// Thin REST helpers against the VERIFIED test Supabase project, plus a test-DB pool.
import pg from 'pg';
import { loadVerifiedTestConfig } from '../launch/servers.mjs';

export function testContext() {
  const cfg = loadVerifiedTestConfig();
  const api = cfg.apiUrl;
  const anon = { apikey: cfg.env.TEST_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' };
  const svc = { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' };
  const j = async (r) => { let body = null; try { body = await r.json(); } catch { /* empty */ } return { status: r.status, body }; };
  const decode = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url'));
  return {
    cfg, api,
    account: (role) => ({ email: cfg.env[`TEST_${role}_EMAIL`], password: cfg.env[`TEST_${role}_PASSWORD`] }),
    sharedPassword: cfg.env.TEST_SEED_PASSWORD,
    decode,
    signIn: async (email, password) => j(await fetch(`${api}/auth/v1/token?grant_type=password`, { method: 'POST', headers: anon, body: JSON.stringify({ email, password }) })),
    getUser: async (token) => j(await fetch(`${api}/auth/v1/user`, { headers: { ...anon, Authorization: `Bearer ${token}` } })),
    updateOwnUser: async (token, body) => j(await fetch(`${api}/auth/v1/user`, { method: 'PUT', headers: { ...anon, Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })),
    signOut: async (token, scope = 'local') => (await fetch(`${api}/auth/v1/logout?scope=${scope}`, { method: 'POST', headers: { ...anon, Authorization: `Bearer ${token}` } })).status,
    adminSetPassword: async (authUserId, password) => j(await fetch(`${api}/auth/v1/admin/users/${authUserId}`, { method: 'PUT', headers: svc, body: JSON.stringify({ password }) })),
    pool: () => new pg.Pool({ connectionString: cfg.env.TEST_DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 2 }),
  };
}
