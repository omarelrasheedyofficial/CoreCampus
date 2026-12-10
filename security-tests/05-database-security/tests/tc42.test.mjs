// TC-42: Row-Level Security and database privileges. Views are reported as views (no RLS flag is claimed for them). Where missing grants stop a
// request before RLS is reached the layer is reported as the PRIVILEGE layer; RLS is shown independently only where it is the first barrier
// (schema_migrations) or with a temporary grant inside a transaction that is rolled back (TC-42-ALL-03).
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group05-scenarios.mjs';
import { init, inventory, production, asRole, classifyPg, rest, classifyApi, keys, identities, signOutAll, ident, lastCol, recordEvidence } from '../lib/g05.mjs';

const S = buildScenarios(); const D = (id) => `${id} ${S[id].title}`;
let env; let inv; let ids; let K;
const UNTRUSTED = ['anon', 'authenticated', 'public'];
const pmap = async (items, fn, n = 8) => { const out = []; for (let i = 0; i < items.length; i += n) out.push(...await Promise.all(items.slice(i, i + n).map(fn))); return out; };
const summary = (rows) => rows.reduce((a, r) => { a[r.result] = (a[r.result] ?? 0) + 1; return a; }, {});

beforeAll(async () => { env = init(); inv = await inventory(env.pool); ids = await identities(env.ctx); K = keys(env.ctx); }, 120000);
afterAll(async () => { await signOutAll(env?.ctx, ids); await env?.pool?.end(); });

describe('TC-42', () => {
  test(D('TC-42-ALL-01'), async () => {
    const tables = inv.tables.map((t) => ({ name: t.name, relkind: t.kind === 'p' ? 'partitioned table' : 'ordinary table', rlsEnabled: t.rls, forceRls: t.force_rls, owner: t.owner, policies: inv.policies.filter((p) => p.schemaname === 'public' && p.tablename === t.name).length }));
    const views = inv.views.map((v) => ({ name: v.name, relkind: 'view', rlsFlag: 'not applicable (a view has no RLS flag)', owner: v.owner, securityInvoker: /security_invoker=(true|on)/.test(v.opts ?? ''), securityBarrier: /security_barrier=(true|on)/.test(v.opts ?? '') }));
    const noRls = tables.filter((t) => !t.rlsEnabled).map((t) => t.name); const policyCount = inv.policies.filter((p) => p.schemaname === 'public').length;
    recordEvidence('TC-42-ALL-01', { evidence_class: 'catalog inspection (pg_class.relrowsecurity / relforcerowsecurity, pg_policies)', request: { query: 'relkind, RLS flag, FORCE flag, owner and policy count for every public relation' },
      response: { ordinaryTables: tables, views, tablesWithoutRls: noRls, publicPolicies: policyCount, bypassRlsRoles: inv.roles.filter((r) => r.rolbypassrls).map((r) => r.rolname) },
      checks: ['every public ordinary table has RLS enabled', `no policy exists in public (${policyCount}): with RLS enabled and no policy the effective RLS rule is default deny`, 'FORCE RLS is off: the table owner (postgres) and BYPASSRLS roles (postgres, service_role) are not subject to RLS by design, they are the trusted backend identities', 'the profiles view is reported as a view; its protection is privilege-based (TC-42-PROF-01), not RLS'],
      observations: 'RLS is a second layer. The first layer is the absence of grants for anon/authenticated (TC-42-ALL-02). The backends bypass RLS (service key / owner connection) and enforce authorization themselves.' });
    expect(noRls).toEqual([]); expect(policyCount).toBe(0);
  });

  test(D('TC-42-ALL-02'), async () => {
    const objs = [...inv.tables, ...inv.views, ...inv.sequences]; const excess = []; const detail = [];
    for (const o of objs) { const g = Object.fromEntries(UNTRUSTED.map((x) => [x, o.priv[x]])); if (UNTRUSTED.some((x) => g[x].length)) { excess.push(o.name); detail.push({ object: o.name, kind: { r: 'table', p: 'table', v: 'view', S: 'sequence' }[o.kind], anon: g.anon, authenticated: g.authenticated, public: g.public }); } }
    const clean = objs.filter((o) => !excess.includes(o.name)).length; const defs = inv.defacl.filter((d) => d.ns === 'public' && d.for_role === 'postgres');
    recordEvidence('TC-42-ALL-02', { evidence_class: 'catalog inspection (has_table_privilege / has_sequence_privilege: direct, inherited and PUBLIC grants) + default privileges (pg_default_acl)', request: { query: 'all privileges of anon, authenticated, public over every public table, view and sequence; default privileges for future objects' },
      response: { objectsChecked: objs.length, objectsWithoutUntrustedPrivileges: clean, objectsWithUntrustedPrivileges: detail.length, tablesAndViewsAffected: detail.filter((d) => d.kind !== 'sequence').map((d) => d.object), sequencesAffected: detail.filter((d) => d.kind === 'sequence').length, detail: detail.filter((d) => d.kind !== 'sequence').concat(detail.filter((d) => d.kind === 'sequence').slice(0, 2)),
        defaultPrivilegesInPublicForPostgres: defs.map((d) => ({ type: d.typ, acl: d.acl })), productionSnapshotDefaultPrivilegesIdentical: (() => { const p = production().default_privileges.filter((d) => d.schema === 'public' && d.for_role === 'postgres'); return p.length === defs.length && p.every((x) => defs.some((d) => d.typ === x.object_type && d.acl === x.acl)); })() },
      checks: ['expected: no privilege for anon, authenticated or PUBLIC on any public object', 'actual: all 18 application tables, the profiles view and the OTP tables are clean; schema_migrations carries full table privileges and the identity sequences USAGE+UPDATE+SELECT', 'root cause: Supabase default privileges for objects created by postgres in public grant ALL to anon/authenticated/service_role; the application tables were explicitly revoked, objects created later (migration table) and the sequences were not'],
      observations: 'FINDING F-G05-01 (Low) - same root cause as TC-40-ALL-02. A configuration difference, not demonstrated data exposure: RLS (enabled, no policy) stops reads and writes to schema_migrations through the Data API (TC-40-API-03, TC-42-API-01), and sequences are not exposed through the Data API. Default privileges are identical to the archived production snapshot; whether production has the same sequence grants cannot be confirmed from that snapshot (sequences not captured).' });
    expect(excess).toEqual([]); // fails: recorded as F-G05-01
  });

  test(D('TC-42-ALL-03'), async () => {
    const rows = []; const c = await env.pool.connect(); const problems = [];
    try {
      for (const t of inv.appTables) {
        const n = (await env.pool.query(`select count(*)::int n from public.${ident(t.name)}`)).rows[0].n; const col = lastCol(t);
        await c.query('begin');
        try {
          await c.query(`grant select, insert, update, delete on public.${ident(t.name)} to anon, authenticated`); // temporary: rolled back below, never committed
          for (const role of ['anon', 'authenticated']) {
            await c.query(`set local role ${role}`); if (role === 'authenticated') await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ids.student.authUserId, role: 'authenticated' })]);
            const vis = (await c.query(`select count(*)::int n from public.${ident(t.name)}`)).rows[0].n;
            await c.query('savepoint s1'); let ins;
            try { await c.query(`insert into public.${ident(t.name)} default values`); ins = 'ALLOWED'; } catch (e) { ins = classifyPg({ ok: false, code: e.code, message: e.message }); } await c.query('rollback to savepoint s1');
            const upd = (await c.query(`update public.${ident(t.name)} set ${ident(col)} = ${ident(col)}`)).rowCount; const del = (await c.query(`delete from public.${ident(t.name)}`)).rowCount;
            await c.query('reset role');
            rows.push({ table: t.name, role, rowsInTable: n, visibleRows: vis, insert: ins, updatedRows: upd, deletedRows: del });
            if (vis !== 0 || ins !== 'RLS_DENIED' || upd !== 0 || del !== 0) problems.push(`${t.name} ${role}: visible=${vis} insert=${ins} upd=${upd} del=${del}`);
          }
        } finally { await c.query('rollback'); }
      }
    } finally { c.release(); }
    const after = inv.appTables.length ? (await env.pool.query(`select c.relname from pg_class c where relnamespace='public'::regnamespace and relkind='r' and c.relname <> 'schema_migrations' and (has_table_privilege('anon', c.oid, 'select,insert,update,delete') or has_table_privilege('authenticated', c.oid, 'select,insert,update,delete'))`)).rows : [];
    const meaningful = rows.filter((r) => r.rowsInTable > 0).map((r) => r.table); const tablesMeaningful = [...new Set(meaningful)];
    recordEvidence('TC-42-ALL-03', { evidence_class: 'live SQL; temporary GRANT inside a transaction that is always rolled back (never committed); test project only', preconditions: 'Normally anon/authenticated hold no grants, so RLS is never reached. To show RLS as an independent layer a grant is added INSIDE a transaction and rolled back; grants were verified unchanged afterwards. No persistent privilege was broadened.',
      request: { roles: 'anon; authenticated (synthetic student claims)', per_table: 'SELECT count, INSERT DEFAULT VALUES, UPDATE, DELETE after a transient GRANT', tables: inv.appTables.length },
      response: { checked: rows.length, nonCompliant: problems, tablesWhereRowsExistSoZeroVisibilityIsMeaningful: tablesMeaningful.length, tablesEmptyAtTestTime: [...new Set(rows.filter((r) => r.rowsInTable === 0).map((r) => r.table))], grantsPersistedAfterwards: after.map((x) => x.relname), sample: rows.filter((r) => ['users', 'enrollments', 'submissions', 'login_email_otp'].includes(r.table)) },
      checks: ['with a transient grant, anon and authenticated see zero rows, insert is refused by RLS ("new row violates row-level security policy") and update/delete affect no rows, on every application table', 'zero visibility is only meaningful where the table holds rows; those tables are listed (empty tables prove only the insert denial)', 'afterwards no grant persists on any application table'] });
    expect(problems).toEqual([]); expect(after).toEqual([]); expect(tablesMeaningful.length).toBeGreaterThanOrEqual(8);
  }, 180000);

  const readAll = async (label, token) => {
    const rels = [...inv.tables, ...inv.views];
    return pmap(rels, async (rel) => { const r = await rest(env.ctx, { url: `${rel.name}?select=*&limit=5`, key: K.anon, token }); return { identity: label, relation: rel.name, kind: rel.kind === 'v' ? 'view' : 'table', status: r.status, code: r.json?.code ?? null, result: classifyApi(r, false), returnedRows: Array.isArray(r.json) ? r.json.length : null }; });
  };
  const readTest = async (id, who) => {
    const rows = []; for (const [label, token] of who) rows.push(...await readAll(label, token));
    const mig = (await env.pool.query('select count(*)::int n from schema_migrations')).rows[0].n; const svc = await rest(env.ctx, { url: 'schema_migrations?select=filename', key: K.service });
    const problems = rows.filter((r) => (r.relation === 'schema_migrations' ? r.result !== 'RLS_FILTERED' : r.result !== 'PRIV_DENIED')).map((r) => `${r.identity} ${r.relation}: ${r.status} ${r.result}`);
    return { rows, mig, svcRows: Array.isArray(svc.json) ? svc.json.length : null, problems };
  };
  test(D('TC-42-API-01'), async () => {
    const x = await readTest('TC-42-API-01', [['anon', undefined]]);
    recordEvidence('TC-42-API-01', { evidence_class: 'live Data API (GET) with the anon key only', request: { identity: 'anon', relations: x.rows.length, shape: 'GET /rest/v1/<relation>?select=*&limit=5' },
      response: { results: summary(x.rows), nonCompliant: x.problems, schemaMigrations: x.rows.find((r) => r.relation === 'schema_migrations'), tableRowsViaTrustedConnection: x.mig, serviceKeySees: x.svcRows, perRelation: x.rows.map((r) => `${r.relation}:${r.status}${r.code ? '/' + r.code : ''}`) },
      checks: ['every table and the profiles view answers 401 / 42501: the PRIVILEGE layer stops the request, so independent RLS enforcement is not claimed for these relations (see TC-42-ALL-03)', 'schema_migrations (holds grants) answers 200 with zero rows although it holds rows: here RLS is the barrier'] });
    expect(x.problems).toEqual([]); expect(x.mig).toBeGreaterThan(0); expect(x.svcRows).toBe(x.mig);
  }, 120000);

  test(D('TC-42-API-02'), async () => {
    const x = await readTest('TC-42-API-02', Object.entries(ids).map(([n, i]) => [`authenticated (${n})`, i.token]));
    recordEvidence('TC-42-API-02', { evidence_class: 'live Data API (GET) with real user JWTs of three synthetic accounts (one database role: authenticated)', request: { identities: Object.fromEntries(Object.entries(ids).map(([n, i]) => [n, i.dbRole])), relations: x.rows.length / 3 },
      response: { results: summary(x.rows), nonCompliant: x.problems, schemaMigrationsPerIdentity: x.rows.filter((r) => r.relation === 'schema_migrations').map((r) => ({ identity: r.identity, status: r.status, rows: r.returnedRows })), tableRowsViaTrustedConnection: x.mig, serviceKeySees: x.svcRows },
      checks: ['no authenticated identity can read any application table or the profiles view (42501 at the privilege layer), so no other user\'s seeded row is ever returned', 'schema_migrations returns zero rows for every identity although it holds rows (RLS)', 'admin, lecturer and student behave identically at database level: application roles are not database roles'] });
    expect(x.problems).toEqual([]);
  }, 240000);

  test(D('TC-42-PROF-01'), async () => {
    const v = inv.views.find((x) => x.name === 'profiles'); const trg = inv.triggers.filter((t) => t.tbl === 'profiles');
    const sql = await asRole(env.pool, 'anon', async (run) => classifyPg(await run('select id from public.profiles limit 1')));
    const sqlAuth = await asRole(env.pool, 'authenticated', async (run) => classifyPg(await run('select id from public.profiles limit 1')), { sub: ids.student.authUserId, role: 'authenticated' });
    const api = []; for (const [label, token] of [['anon', undefined], ['authenticated (student)', ids.student.token], ['authenticated (lecturer)', ids.lecturer.token]]) { const r = await rest(env.ctx, { url: 'profiles?select=id,role&limit=3', key: K.anon, token }); api.push({ identity: label, status: r.status, code: r.json?.code ?? null, message: String(r.json?.message ?? '').slice(0, 60), result: classifyApi(r, false) }); }
    const svc = await rest(env.ctx, { url: 'profiles?select=id,role,is_active&limit=50', key: K.service });
    const ownerCanReadAuth = (await env.pool.query("select has_table_privilege(pg_get_userbyid(c.relowner), 'auth.users', 'select') ok from pg_class c where c.oid='public.profiles'::regclass")).rows[0].ok;
    const problems = [...api.filter((a) => a.result !== 'PRIV_DENIED').map((a) => a.identity), sql !== 'PRIV_DENIED' && 'sql anon', sqlAuth !== 'PRIV_DENIED' && 'sql authenticated'].filter(Boolean);
    recordEvidence('TC-42-PROF-01', { evidence_class: 'catalog inspection + live SQL + live Data API', request: { relation: 'public.profiles (view over auth.users: id, email, full_name, role, is_active, created_at)' },
      response: { owner: v.owner, securityInvoker: /security_invoker=(true|on)/.test(v.opts ?? ''), reloptions: v.opts, privileges: { anon: v.priv.anon, authenticated: v.priv.authenticated, public: v.priv.public, service_role: v.priv.service_role }, rlsFlagOnView: v.rls, insteadOfTriggers: trg.map((t) => ({ trigger: t.tgname, function: t.fn, enabled: t.tgenabled })), liveSql: { anon: sql, authenticated: sqlAuth }, dataApi: api, trustedIdentity: { status: svc.status, rowsReadable: Array.isArray(svc.json) ? svc.json.length : null }, viewOwnerCanReadAuthUsers: ownerCanReadAuth },
      checks: ['view properties: owned by postgres, security_invoker OFF, so the view executes with the OWNER\'s rights and can read auth.users (email, metadata); this is exactly why privileges on it must stay empty for untrusted roles', 'anon, authenticated and PUBLIC hold no privilege on the view; live SQL and Data API reads are refused (42501)', 'the trusted identity (service_role) can read it (legitimate backend use remains available)', 'the INSTEAD OF UPDATE trigger on the view needs UPDATE privilege on the view to fire; untrusted roles cannot reach it (TC-40, TC-41-TRG-01)'],
      observations: 'A normal view has no RLS flag; its protection is privilege-based. If the privileges were ever re-granted, the owner-rights execution would expose auth.users data to the grantee; consider security_invoker as defence in depth (proposal only, no defect).' });
    expect(problems).toEqual([]); expect(v.priv.service_role.length).toBeGreaterThan(0); expect(svc.status).toBe(200); expect(Array.isArray(svc.json) && svc.json.length > 0).toBe(true);
  }, 60000);

  test(D('TC-42-SCH-01'), async () => {
    const pub = inv.schemas.find((s) => s.nspname === 'public'); const live = {};
    for (const role of ['anon', 'authenticated']) live[role] = await asRole(env.pool, role, async (run) => ({
      createTable: classifyPg(await run('create table public.g05_probe (id int)')), createFunction: classifyPg(await run('create function public.g05_probe() returns int language sql as $$ select 1 $$')),
      selectAuthUsers: classifyPg(await run('select id from auth.users limit 1')),
    }), role === 'authenticated' ? { sub: ids.student.authUserId, role: 'authenticated' } : undefined);
    const leftover = (await env.pool.query("select count(*)::int n from pg_class where relname='g05_probe'")).rows[0].n;
    const info = (await env.pool.query(`select has_table_privilege('anon','storage.objects','select') anon_sel, has_table_privilege('authenticated','storage.objects','select') auth_sel, (select relrowsecurity from pg_class where oid='storage.objects'::regclass) rls, (select count(*)::int from pg_policies where schemaname='storage') policies, has_database_privilege('public', current_database(), 'temporary') temp_public`)).rows[0];
    const problems = []; for (const role of Object.keys(live)) for (const [k, v] of Object.entries(live[role])) if (v !== 'PRIV_DENIED') problems.push(`${role} ${k}: ${v}`);
    recordEvidence('TC-42-SCH-01', { evidence_class: 'catalog inspection + live SQL (rolled back)', request: { checks: 'CREATE privilege on schema public; CREATE TABLE / CREATE FUNCTION in public and SELECT on auth.users as anon and authenticated' },
      response: { publicSchema: { owner: pub.owner, createForAnon: pub.anon_c, createForAuthenticated: pub.auth_c, createForPublic: pub.pub_c, usageForAnon: pub.anon_u, usageForAuthenticated: pub.auth_u }, live, leftoverProbeObjects: leftover, informationOnly: { storageObjects: { anonSelectGrant: info.anon_sel, authenticatedSelectGrant: info.auth_sel, rlsEnabled: info.rls, policiesInStorageSchema: info.policies, note: 'RLS enabled with no policy; runtime behaviour covered by Group 04 TC-37-ALL-02 (anonymous access to stored objects denied)' }, publicTempPrivilege: info.temp_public } },
      checks: ['nobody except the owner can create objects in public (no planting of objects/functions that a SECURITY DEFINER routine could pick up)', 'auth.users is not readable by anon or authenticated', 'storage.objects grants are recorded for information only: they are a Supabase default and are outside the public-schema scope of this group'],
      observations: 'PUBLIC holds TEMPORARY on the database (PostgreSQL/Supabase default); only relevant to direct SQL sessions, which untrusted users do not have.' });
    expect(problems).toEqual([]); expect(leftover).toBe(0); expect([pub.anon_c, pub.auth_c, pub.pub_c]).toEqual([false, false, false]);
  }, 60000);

  test(D('TC-42-PAR-01'), async () => {
    const prod = production(); const pubRel = prod.relations.filter((r) => r.schema === 'public'); const prodNames = new Set(pubRel.map((r) => r.name));
    const testNames = new Set([...inv.tables, ...inv.views].map((r) => r.name)); const testOnly = [...testNames].filter((n) => !prodNames.has(n)); const prodOnly = [...prodNames].filter((n) => !testNames.has(n));
    const CLASS = { login_email_otp_lockout: 'intended: Group 02 OTP lockout remediation (test project only, NOT claimed deployed to production)', schema_migrations: 'unresolved drift: migration bookkeeping table, absent from the archived production snapshot, carries default grants (finding F-G05-01); production state unknown' };
    const unclassified = testOnly.filter((n) => !CLASS[n]);
    const fnTestOnly = inv.funcs.map((f) => f.name).filter((n) => !prod.functions.some((p) => p.name === n)); const fnProdOnly = prod.functions.filter((p) => !inv.funcs.some((f) => f.name === p.name)).map((p) => p.name);
    const prodPolicies = prod.policies.length; const testPolicies = inv.policies.filter((p) => p.schemaname === 'public').length;
    const common = [...testNames].filter((n) => prodNames.has(n)); const prodAclUntrusted = pubRel.filter((r) => /(anon|authenticated)=/.test(r.acl ?? '')).map((r) => r.name);
    const commonEffective = common.filter((n) => { const o = [...inv.tables, ...inv.views].find((x) => x.name === n); return UNTRUSTED.some((g) => o.priv[g].length); });
    const defaultsEqual = (() => { const a = prod.default_privileges.filter((d) => d.schema === 'public').map((d) => `${d.for_role}|${d.object_type}|${d.acl}`).sort(); const b = inv.defacl.filter((d) => d.ns === 'public').map((d) => `${d.for_role}|${d.typ}|${d.acl}`).sort(); return JSON.stringify(a) === JSON.stringify(b); })();
    const profProd = prod.relations.find((r) => r.name === 'profiles' && r.schema === 'public');
    recordEvidence('TC-42-PAR-01', { evidence_class: 'catalog inspection compared with the archived production snapshot (metadata only; production not contacted)', request: { baseline: 'env-parity/production-snapshot.json (collected 2026-12-04 before the remediations)' },
      response: { relationsOnlyInTest: testOnly.map((n) => ({ name: n, classification: CLASS[n] ?? 'UNCLASSIFIED' })), relationsOnlyInProduction: prodOnly, routinesOnlyInTest: fnTestOnly, routinesOnlyInProduction: fnProdOnly, policiesProduction: prodPolicies, policiesTest: testPolicies, productionRelationsWithAnonAuthenticatedAcl: prodAclUntrusted, commonRelationsWithUntrustedPrivilegesInTest: commonEffective, defaultPrivilegesPublicIdenticalToProduction: defaultsEqual, profilesInProduction: { privilegesForUntrusted: profProd ? /(anon|authenticated)=/.test(profProd.acl ?? '') : null },
        s4: 'S4 test-only constraints (unique storage_key, submissions_grading_consistency, RESTRICT foreign keys) are unresolved and were NOT used as evidence of any control in this group; no scenario in Group 05 depends on them, so none is BLOCKED.' },
      checks: ['every difference between the test project and the archived production snapshot is classified: intended remediation or known unresolved drift', 'for relations present in both, no untrusted privilege exists in the test project (parity with the production ACLs, which list only postgres and service_role)', 'default privileges and the (empty) policy set are identical to the snapshot'],
      observations: 'Nothing here is a statement about production beyond the archived metadata; closing the gaps in production (OTP objects, bookkeeping table) is not part of this run.' });
    expect(unclassified).toEqual([]); expect(prodOnly).toEqual([]); expect(commonEffective).toEqual([]); expect(defaultsEqual).toBe(true); expect(testPolicies).toBe(prodPolicies);
  });
});
