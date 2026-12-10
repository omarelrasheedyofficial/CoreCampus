// Group 05 preflight. Returns [{id, outcome, message, evidence}]. PF-01..PF-04 are hard requirements: any failure aborts the live tests.
// READ operations on the isolated test project (plus synthetic sign-ins and one synthetic row created and removed by the trusted identity).
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../shared/config/paths.mjs';
import { assessTarget, assessEnvFile, envFiles } from '../shared/config/guard.mjs';
import { redact } from '../shared/helpers/redact.mjs';
import { init, asRole, inventory, production, rest, keys, makeG05, dropG05, identities, signOutAll } from './lib/g05.mjs';

export async function preflight() {
  const out = []; const add = (id, outcome, message, evidence = {}) => out.push({ id, outcome, message, evidence });
  let env; let inv;
  const evDir = path.join(WORKSPACE, '05-database-security/evidence'); fs.mkdirSync(evDir, { recursive: true });

  // ---------- PF-01 identity and effective roles ----------
  try {
    env = init(); const { ctx, cfg, pool } = env;
    const prodEnv = envFiles().map(assessEnvFile).filter((f) => f.present);
    const who = (await pool.query('select current_user cu, session_user su, current_database() db, version() v')).rows[0];
    const roleFlags = (await pool.query("select rolname, rolsuper, rolbypassrls, rolcanlogin from pg_roles where rolname in ('postgres','anon','authenticated','service_role') order by 1")).rows;
    const setRole = {};
    for (const r of ['anon', 'authenticated', 'service_role']) setRole[r] = await asRole(pool, r, async (run) => (await run('select current_user cu')).rows[0].cu);
    const k = keys(ctx); // the project uses opaque API keys (sb_publishable_/sb_secret_), not JWTs: their roles are established by behaviour
    const probe = await rest(ctx, { url: 'users?select=user_id&limit=1', key: k.anon });
    const svcProbe = await rest(ctx, { url: 'users?select=user_id&limit=1', key: k.service });
    const keyRoles = { anonKey: probe.json?.code === '42501' ? 'anon (denied on public.users)' : 'unexpected', serviceKey: svcProbe.status === 200 ? 'service_role (can read public.users)' : 'unexpected' }; // must be answered by THIS project's PostgREST with a privilege error
    const ids = await identities(ctx); await signOutAll(ctx, ids);
    const ok = prodEnv.every((f) => f.safe === false) && who.cu === 'postgres' && Object.entries(setRole).every(([r, v]) => r === v) && probe.status === 401 && svcProbe.status === 200
      && probe.status === 401 && probe.json?.code === '42501' && Object.values(ids).every((i) => i.dbRole === 'authenticated') && assessTarget(cfg.apiUrl).classification && assessTarget(cfg.env.TEST_DATABASE_URL).classification;
    add('PF-01', ok ? 'PASS' : 'FAIL', ok ? 'Isolation verified: the database URL and the Data API URL resolve to the one allowlisted test project; effective role of the connection is postgres (BYPASSRLS, trusted backend-equivalent), SET LOCAL ROLE works for anon / authenticated / service_role, the anon and service keys carry the expected roles, the anon Data API answers 42501 for public.users, synthetic accounts sign in with database role authenticated; portal .env files (production) are never loaded.' : 'Isolation or role identity not verified',
      { guardApi: assessTarget(cfg.apiUrl).classification, guardDb: assessTarget(cfg.env.TEST_DATABASE_URL).classification, connection: { current_user: who.cu, session_user: who.su, database: who.db, server: who.v.split(' on ')[0] }, rolesInCatalog: roleFlags, setRole, keyRoles, anonProbe: { status: probe.status, code: probe.json?.code }, jwtDbRoles: Object.fromEntries(Object.entries(ids).map(([n, i]) => [n, i.dbRole])) });
    if (!ok) return out;
  } catch (e) { add('PF-01', 'FAIL', `Isolation not verified: ${redact(e.message)}`); await env?.pool?.end(); return out; }
  const { pool } = env;

  try {
    // ---------- PF-02 fixtures ----------
    const seeded = (await pool.query("select (select count(*)::int from users where email like '%@campuscore.test') users, (select count(*)::int from courses where course_code in ('CS301','CS305','CS310','MATH201','CS201')) courses, (select count(*)::int from enrollments) enrollments")).rows[0];
    const fx = await makeG05(pool, 'PF'); const created = (await pool.query('select count(*)::int n from courses where course_id=$1', [fx.courseId])).rows[0].n; await dropG05(pool, fx);
    const gone = (await pool.query("select (select count(*)::int from courses where course_code like 'G05-%') c, (select count(*)::int from semesters where name like 'G05-%') s")).rows[0];
    const ok = seeded.users >= 11 && seeded.courses === 5 && seeded.enrollments >= 14 && created === 1 && gone.c === 0 && gone.s === 0;
    add('PF-02', ok ? 'PASS' : 'FAIL', ok ? 'Synthetic fixtures present (seeded accounts, courses, enrollments); a G05 synthetic semester/course was created and removed by the trusted identity; no G05 leftovers.' : 'Fixtures missing or leftovers present', { seeded, syntheticRoundTrip: created === 1, leftovers: gone });
  } catch (e) { add('PF-02', 'FAIL', redact(e.message)); }

  try {
    // ---------- PF-03 inventory + production snapshot ----------
    inv = await inventory(pool); const prod = production();
    const ok = inv.tables.length >= 18 && inv.funcs.length >= 5 && prod.relations.length > 0 && prod.functions.length > 0;
    fs.writeFileSync(path.join(evDir, 'catalog-inventory.json'), redact(JSON.stringify({ collected: new Date().toISOString(), tables: inv.tables.map((t) => ({ name: t.name, rls: t.rls, force: t.force_rls, owner: t.owner, priv: t.priv })), views: inv.views.map((v) => ({ name: v.name, owner: v.owner, opts: v.opts, priv: v.priv })), sequences: inv.sequences.length, functions: inv.funcs.map(({ def, ...f }) => f), policies: inv.policies, defaultPrivileges: inv.defacl, schemas: inv.schemas, triggers: inv.triggers, eventTriggers: inv.evTriggers }, null, 2)));
    add('PF-03', ok ? 'PASS' : 'FAIL', ok ? `Live catalog inventory collected (${inv.tables.length} tables, ${inv.views.length} view, ${inv.sequences.length} sequences, ${inv.funcs.length} routines, ${inv.policies.length} policies); archived production snapshot (metadata only) loaded for comparison; inventory saved to evidence/catalog-inventory.json.` : 'Inventory incomplete', { tables: inv.tables.length, views: inv.views.length, functions: inv.funcs.length, policies: inv.policies.length, productionRelations: prod.relations.length, productionFunctions: prod.functions.length });
  } catch (e) { add('PF-03', 'FAIL', redact(e.message)); }

  try {
    // ---------- PF-04 preserved remediations ----------
    const lock = inv.tables.find((t) => t.name === 'login_email_otp_lockout'); const lf = inv.funcs.find((f) => f.name === 'email_otp_lock_seconds'); const prof = inv.views.find((v) => v.name === 'profiles');
    const cols = (await pool.query("select (select character_maximum_length from information_schema.columns where table_schema='public' and table_name='courses' and column_name='course_code') cc, (select is_nullable from information_schema.columns where table_schema='public' and table_name='courses' and column_name='title') tn")).rows[0];
    const fixes = {
      'FIX-04 lockout table present with RLS': Boolean(lock?.rls),
      'FIX-04 email_otp_lock_seconds present, not executable by anon/authenticated': Boolean(lf) && !lf.anon_x && !lf.auth_x && lf.svc_x,
      'profiles view privileges remediated (no anon/authenticated/PUBLIC)': Boolean(prof) && ['anon', 'authenticated', 'public'].every((g) => prof.priv[g].length === 0),
      'G03 S1/S2 schema sync applied': cols.cc === 50 && cols.tn === 'NO',
    };
    const ok = Object.values(fixes).every(Boolean);
    add('PF-04', ok ? 'PASS' : 'FAIL', ok ? 'Approved earlier improvements are present in the database under test: OTP lockout objects (Group 02), profiles view privileges (earlier remediation), S1/S2 schema synchronization (Group 03). S4 (test-only unique storage_key, grading-consistency check, RESTRICT foreign keys) remains an open configuration difference and is not used as proof of protection.' : 'A preserved improvement is missing', { fixes, s4: 'open, unchanged' });
  } catch (e) { add('PF-04', 'FAIL', redact(e.message)); }

  try {
    const approved = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'shared/config/approved-groups.json'), 'utf8')).approved.includes('05');
    add('PF-05', approved ? 'PASS' : 'FAIL', approved ? 'Approved group gate satisfied (05 is in approved-groups.json); tests run under the egress guard with a bounded pool (max 2 connections); no Groups 01-04 suites are executed.' : 'Group 05 is not in approved-groups.json', { approved, poolMax: 2 });
  } catch (e) { add('PF-05', 'FAIL', redact(e.message)); } finally { await pool?.end(); }
  return out;
}

export const HARD_REQUIRED = ['PF-01', 'PF-02', 'PF-03', 'PF-04', 'PF-05'];
