// Shared Group 05 harness (database security): verified test config, bounded pool, role-scoped SQL sessions (SET LOCAL ROLE inside a rolled-back
// transaction), real Data API (PostgREST) requests, catalog inventory, state snapshots and synthetic G05 fixtures.
// Everything created here is synthetic ("G05-" semesters/courses/OTP rows) and removed again; cleanup.mjs is the safety net.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { assertSafeTarget } from '../../shared/config/guard.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';

export { recordEvidence };
export const rid = () => crypto.randomBytes(3).toString('hex').toUpperCase();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const ROLES = ['anon', 'authenticated']; // the only roles ever assumed for negative checks
const SAFE_IDENT = /^[a-z_][a-z0-9_]*$/;
export const ident = (n) => { if (!SAFE_IDENT.test(n)) throw new Error(`unsafe identifier ${n}`); return `"${n}"`; };

export function init() {
  const ctx = testContext();
  assertSafeTarget(ctx.cfg.env.TEST_DATABASE_URL, { allowlist: (ctx.cfg.env.TEST_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()) });
  return { ctx, cfg: ctx.cfg, pool: ctx.pool() };
}
export const production = () => JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'env-parity/production-snapshot.json'), 'utf8'));

// ---------- SQL as a database role ----------
export const classifyPg = (r) => (r.ok ? 'ALLOWED' : r.code === '42501' && /row-level security/i.test(r.message) ? 'RLS_DENIED' : r.code === '42501' ? 'PRIV_DENIED' : r.code === '0A000' ? 'NOT_CALLABLE' : `OTHER:${r.code}`);
/** Runs statements as `role` inside ONE transaction that is always rolled back. Each statement has its own savepoint so an error does not abort the session. */
export async function asRole(pool, role, fn, claims) {
  if (!['anon', 'authenticated', 'service_role'].includes(role)) throw new Error('role not allowed');
  const c = await pool.connect();
  try {
    await c.query('begin'); await c.query(`set local role ${role}`);
    if (claims) await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    let n = 0;
    const run = async (sql, params = []) => {
      const sp = `sp${n++}`; await c.query(`savepoint ${sp}`);
      try { const r = await c.query(sql, params); await c.query(`release savepoint ${sp}`); return { ok: true, rowCount: r.rowCount, rows: r.rows }; }
      catch (e) { await c.query(`rollback to savepoint ${sp}`); return { ok: false, code: e.code, message: String(e.message).slice(0, 160) }; }
    };
    return await fn(run);
  } finally { try { await c.query('rollback'); } finally { c.release(); } }
}

// ---------- Data API (PostgREST) ----------
export async function rest(ctx, { method = 'GET', url, key, token, body, prefer = 'return=representation', rpc = false }) {
  const h = { apikey: key, Authorization: `Bearer ${token ?? key}`, 'Content-Type': 'application/json' };
  if (method !== 'GET' && prefer) h.Prefer = prefer;
  const r = await fetch(`${ctx.api}/rest/v1/${url}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  return { status: r.status, json, text: text.slice(0, 200) };
}
export const classifyApi = (r, write = true) => {
  if ((r.status === 401 || r.status === 403) && r.json?.code === '42501') return /row-level security/i.test(r.json.message ?? '') ? 'RLS_DENIED' : 'PRIV_DENIED';
  if (r.status >= 200 && r.status < 300) return Array.isArray(r.json) && r.json.length === 0 ? 'RLS_FILTERED' : write || (Array.isArray(r.json) && r.json.length) ? 'ALLOWED' : 'RLS_FILTERED';
  if (r.status === 404) return 'NOT_EXPOSED';
  return `OTHER:${r.status}:${r.json?.code ?? ''}`;
};
export const keys = (ctx) => ({ anon: ctx.cfg.env.TEST_SUPABASE_ANON_KEY, service: ctx.cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY });
export const jwtRole = (ctx, jwt) => ctx.decode(jwt).role;

/** Real sign-ins of three synthetic accounts that share the single database role `authenticated` (application RBAC differs, database role does not). */
export async function identities(ctx) {
  const out = {};
  for (const [name, acct] of [['student', 'STUDENT'], ['lecturer', 'LECTURER'], ['admin', 'ADMIN']]) {
    const a = ctx.account(acct); let r = await ctx.signIn(a.email, a.password);
    for (let i = 0; i < 3 && r.status === 429; i++) { await sleep(65000); r = await ctx.signIn(a.email, a.password); }
    if (r.status !== 200) throw new Error(`sign-in failed for ${name} (${r.status})`);
    out[name] = { token: r.body.access_token, authUserId: ctx.decode(r.body.access_token).sub, dbRole: ctx.decode(r.body.access_token).role };
  }
  return out;
}
export async function signOutAll(ctx, ids) { for (const i of Object.values(ids ?? {})) await ctx.signOut(i.token).catch(() => {}); }

// ---------- catalog ----------
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
const GRANTEES = ['anon', 'authenticated', 'public', 'service_role'];
export async function inventory(pool) {
  const q = async (sql, p) => (await pool.query(sql, p)).rows;
  const rels = await q(`select c.oid::int oid, c.relname name, c.relkind kind, c.relrowsecurity rls, c.relforcerowsecurity force_rls, pg_get_userbyid(c.relowner) owner, c.reloptions::text opts, c.relacl::text acl,
      (select string_agg(a.attname, ',' order by a.attnum) from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) cols
    from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p','v','m','f','S') order by c.relname`);
  for (const r of rels) r.priv = Object.fromEntries(GRANTEES.map((g) => [g, []]));
  const tp = await q(`select c.relname name, g.grantee, p.priv, has_table_privilege(g.grantee, c.oid, p.priv) has
    from pg_class c cross join (values ${GRANTEES.map((g) => `('${g}')`).join(',')}) g(grantee) cross join (values ${PRIVS.map((p) => `('${p}')`).join(',')}) p(priv)
    where c.relnamespace='public'::regnamespace and c.relkind in ('r','p','v','m','f')`);
  const sp = await q(`select c.relname name, g.grantee, p.priv, has_sequence_privilege(g.grantee, c.oid, p.priv) has
    from pg_class c cross join (values ${GRANTEES.map((g) => `('${g}')`).join(',')}) g(grantee) cross join (values ('USAGE'),('SELECT'),('UPDATE')) p(priv) where c.relnamespace='public'::regnamespace and c.relkind='S'`);
  const byName = Object.fromEntries(rels.map((r) => [r.name, r]));
  for (const x of [...tp, ...sp]) if (x.has) byName[x.name].priv[x.grantee].push(x.priv);
  const funcs = await q(`select p.proname name, pg_get_function_identity_arguments(p.oid) args, p.prosecdef secdef, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, p.proacl::text acl, pg_get_function_result(p.oid) ret, p.provolatile vol, p.prokind kind,
      has_function_privilege('anon', p.oid,'execute') anon_x, has_function_privilege('authenticated', p.oid,'execute') auth_x, has_function_privilege('service_role', p.oid,'execute') svc_x, has_function_privilege('public', p.oid,'execute') public_x,
      pg_get_functiondef(p.oid) def
    from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind in ('f','p') order by 1`);
  const policies = await q("select schemaname, tablename, policyname, cmd, roles::text from pg_policies where schemaname in ('public','storage') order by 1,2,3");
  const defacl = await q("select pg_get_userbyid(defaclrole) for_role, defaclnamespace::regnamespace::text ns, defaclobjtype typ, defaclacl::text acl from pg_default_acl order by 1,2,3");
  const schemas = await q(`select nspname, nspacl::text acl, pg_get_userbyid(nspowner) owner, has_schema_privilege('anon', nspname,'create') anon_c, has_schema_privilege('authenticated', nspname,'create') auth_c, has_schema_privilege('public', nspname,'create') pub_c,
      has_schema_privilege('anon', nspname,'usage') anon_u, has_schema_privilege('authenticated', nspname,'usage') auth_u from pg_namespace where nspname in ('public','auth','storage')`);
  const roles = await q("select rolname, rolsuper, rolbypassrls, rolcanlogin, rolinherit from pg_roles where rolname in ('anon','authenticated','service_role','postgres','authenticator') order by 1");
  const triggers = await q("select t.tgname, c.relname tbl, p.proname fn, t.tgenabled, pg_get_triggerdef(t.oid) def from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid where c.relnamespace='public'::regnamespace and not t.tgisinternal");
  const evTriggers = await q("select evtname, evtevent, evtenabled, p.proname fn from pg_event_trigger e join pg_proc p on p.oid=e.evtfoid order by 1");
  const tables = rels.filter((r) => ['r', 'p'].includes(r.kind)); const views = rels.filter((r) => r.kind === 'v'); const sequences = rels.filter((r) => r.kind === 'S');
  return { rels, tables, views, sequences, funcs, policies, defacl, schemas, roles, triggers, evTriggers, appTables: tables.filter((t) => t.name !== 'schema_migrations') };
}
export const firstCol = (rel) => rel.cols.split(',')[0];
// UPDATE target column: the LAST column (the first is usually a GENERATED ALWAYS identity key, which PostgreSQL refuses to update before any privilege check)
export const lastCol = (rel) => rel.cols.split(',').at(-1);
export const has = (rel, grantee, privs) => privs.filter((p) => rel.priv[grantee].includes(p));
export const kindOf = (f) => (f.ret === 'trigger' ? 'trigger function' : f.ret === 'event_trigger' ? 'event-trigger function' : 'callable RPC');

// ---------- state snapshots ----------
export async function stateOf(pool, tables) {
  const out = {};
  for (const t of tables) { const r = (await pool.query(`select count(*)::int n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') h from public.${ident(t)} x`)).rows[0]; out[t] = `${r.n}:${r.h.slice(0, 12)}`; }
  return out;
}
export const diffState = (a, b) => Object.keys(a).filter((k) => a[k] !== b[k]);
export async function authMeta(pool, authUserId) { return (await pool.query("select coalesce(raw_user_meta_data::text,'') m, banned_until is not null banned from auth.users where id=$1", [authUserId])).rows[0]; }

// ---------- synthetic fixture (trusted identity only) ----------
export async function makeG05(pool, tag = rid()) {
  const sem = (await pool.query("insert into semesters (name, start_date, end_date) values ($1,'2026-09-01','2027-01-31') returning semester_id", [`G05-${tag}`])).rows[0].semester_id;
  const course = (await pool.query('insert into courses (semester_id, course_code, title, description) values ($1,$2,$3,$4) returning course_id', [sem, `G05-${tag}-1`, 'G05 synthetic course', 'synthetic'])).rows[0].course_id;
  return { tag, semesterId: sem, courseId: course };
}
export async function dropG05(pool, fx) {
  await pool.query("delete from courses where course_code like $1", [`G05-${fx.tag}-%`]);
  await pool.query('delete from semesters where name = $1', [`G05-${fx.tag}`]);
}
export const courseRow = async (pool, id) => (await pool.query('select course_id, semester_id, course_code, title, description, is_archived from courses where course_id=$1', [id])).rows[0] ?? null;
export const sha = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 12);
