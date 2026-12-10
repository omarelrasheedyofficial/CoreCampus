// TC-40: unauthorized database write prevention. Protected relations and permissions are derived from the live catalog, not guessed.
// Three layers are kept apart: SQL permission denial (42501 "permission denied"), RLS denial (42501 "row-level security" or zero rows) and other errors.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group05-scenarios.mjs';
import { init, inventory, asRole, classifyPg, rest, classifyApi, keys, identities, signOutAll, stateOf, diffState, authMeta, makeG05, dropG05, courseRow, firstCol, lastCol, has, recordEvidence, rid, sha } from '../lib/g05.mjs';

const S = buildScenarios(); const D = (id) => `${id} ${S[id].title}`;
const WRITE = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'];
let env; let inv; let ids; let K;
const pmap = async (items, fn, n = 6) => { const out = []; for (let i = 0; i < items.length; i += n) out.push(...await Promise.all(items.slice(i, i + n).map(fn))); return out; };
const summary = (rows) => rows.reduce((a, r) => { a[r.result] = (a[r.result] ?? 0) + 1; return a; }, {});

beforeAll(async () => { env = init(); inv = await inventory(env.pool); ids = await identities(env.ctx); K = keys(env.ctx); }, 120000);
afterAll(async () => { await signOutAll(env?.ctx, ids); await env?.pool?.end(); });

describe('TC-40', () => {
  test(D('TC-40-ALL-01'), async () => {
    const rels = [...inv.appTables, ...inv.views]; const rows = []; const excess = [];
    for (const r of rels) {
      const held = Object.fromEntries(['anon', 'authenticated', 'public', 'service_role'].map((g) => [g, has(r, g, WRITE)]));
      rows.push({ relation: r.name, kind: r.kind === 'v' ? 'view' : 'table', anon: held.anon, authenticated: held.authenticated, public: held.public, service_role: held.service_role });
      for (const g of ['anon', 'authenticated', 'public']) if (held[g].length) excess.push(`${r.name}: ${g} ${held[g].join(',')}`);
    }
    const svcOk = inv.appTables.every((t) => has(t, 'service_role', WRITE).length === 4);
    recordEvidence('TC-40-ALL-01', { evidence_class: 'catalog inspection (has_table_privilege: direct, inherited and PUBLIC grants)', request: { query: "has_table_privilege(<grantee>, <relation>, INSERT|UPDATE|DELETE|TRUNCATE) for anon, authenticated, public, service_role over public ordinary tables (excluding schema_migrations, see TC-40-ALL-02) and views" },
      response: { relationsChecked: rels.length, excessWritePrivileges: excess, serviceRoleHoldsAllWritePrivileges: svcOk, matrix: rows },
      checks: ['no write privilege for anon, authenticated or PUBLIC on any application table or view', 'service_role (trusted backend) keeps full write privileges, so legitimate functionality is not removed'],
      observations: 'Application RBAC (admin / lecturer / lab teacher / student) is enforced by the four backends; at database level all signed-in users share ONE role, authenticated, which holds no table privilege. Role separation between portals is therefore NOT a database control.' });
    expect(excess).toEqual([]); expect(svcOk).toBe(true);
  });

  test(D('TC-40-ALL-02'), async () => {
    const mig = inv.tables.find((t) => t.name === 'schema_migrations'); const excess = []; const cat = {};
    for (const g of ['anon', 'authenticated', 'public']) { const h = has(mig, g, WRITE); cat[g] = h; if (h.length) excess.push(`schema_migrations: ${g} ${h.join(',')}`); }
    const seqExcess = inv.sequences.filter((s) => ['anon', 'authenticated', 'public'].some((g) => s.priv[g].includes('UPDATE') || s.priv[g].includes('USAGE'))).map((s) => s.name);
    if (seqExcess.length) excess.push(`${seqExcess.length} sequences: anon/authenticated hold USAGE+UPDATE (nextval/setval)`);
    // runtime: what does a held privilege actually allow? Everything runs in a transaction that is rolled back; TRUNCATE is not subject to RLS.
    const before = await stateOf(env.pool, ['schema_migrations']);
    const runtime = {};
    for (const role of ['anon', 'authenticated']) {
      runtime[role] = await asRole(env.pool, role, async (run) => {
        const ins = await run("insert into public.schema_migrations (filename) values ('g05-probe.sql')");
        const upd = await run("update public.schema_migrations set applied_at = now() where filename = '001_initial_schema.sql'");
        const del = await run("delete from public.schema_migrations where filename = '001_initial_schema.sql'");
        const trn = await run('truncate table public.schema_migrations');
        return { insert: classifyPg(ins), update: upd.ok ? `ok, ${upd.rowCount} rows (RLS hides the rows)` : classifyPg(upd), delete: del.ok ? `ok, ${del.rowCount} rows (RLS hides the rows)` : classifyPg(del), truncate: classifyPg(trn) };
      }, role === 'authenticated' ? { sub: ids.student.authUserId, role: 'authenticated' } : undefined);
    }
    const after = await stateOf(env.pool, ['schema_migrations']);
    recordEvidence('TC-40-ALL-02', { evidence_class: 'catalog inspection + live SQL under SET LOCAL ROLE (rolled back)', preconditions: 'schema_migrations is created by the project migration runner; the archived production snapshot lists no such table, so production exposure is unknown (not claimed).',
      request: { query: 'has_table_privilege / has_sequence_privilege for anon, authenticated, public; then INSERT / UPDATE / DELETE / TRUNCATE on public.schema_migrations as anon and authenticated inside a transaction that is rolled back' },
      response: { privilegesOnSchemaMigrations: cat, sequencesWithUntrustedGrants: seqExcess.length, sequencesTotal: inv.sequences.length, runtimeAtSqlLevel: runtime, stateBefore: before, stateAfterRollback: after, unchangedAfterRollback: diffState(before, after).length === 0,
        defaultPrivilegesCause: inv.defacl.filter((d) => d.ns === 'public' && d.for_role === 'postgres').map((d) => ({ type: d.typ, acl: d.acl })) },
      checks: ['expected: no write-capable grant for anon/authenticated/PUBLIC on schema_migrations or the sequences', 'actual: full table privileges on schema_migrations and USAGE+UPDATE on every identity sequence (Supabase default privileges on objects created by postgres)', 'INSERT/UPDATE/DELETE on schema_migrations are stopped by RLS; TRUNCATE is NOT (RLS does not apply to TRUNCATE) and succeeds at SQL level (rolled back, table verified unchanged)'],
      observations: 'FINDING F-G05-01 (Low): excess default grants. Not reachable through the Data API (PostgREST has no TRUNCATE, nextval/setval are not exposed) and no actual unauthorized write was demonstrated through any application or Data API interface; the SQL-level TRUNCATE needs a direct session as anon/authenticated, which untrusted users do not have. Sequences were NOT advanced (nextval is not transactional); their exposure is catalog evidence only.' });
    expect(diffState(before, after)).toEqual([]);
    expect(excess).toEqual([]); // fails: configuration deviation recorded as F-G05-01
  });

  test(D('TC-40-DB-01'), async () => {
    const fx = await makeG05(env.pool); const names = [...inv.appTables, ...inv.views];
    try {
      const tables = inv.appTables.map((t) => t.name); const before = await stateOf(env.pool, tables); const courseBefore = await courseRow(env.pool, fx.courseId);
      const rows = []; const problems = [];
      for (const role of ['anon', 'authenticated']) {
        const res = await asRole(env.pool, role, async (run) => {
          const o = [];
          for (const rel of names) {
            const col = lastCol(rel); const tbl = `public."${rel.name}"`;
            const stmts = [['INSERT', `insert into ${tbl} default values`], ['UPDATE', `update ${tbl} set "${col}" = "${col}" where false`], ['DELETE', `delete from ${tbl} where false`]];
            if (rel.name === 'courses') stmts.push(['UPDATE synthetic row', `update public.courses set title = 'G05 tampered' where course_id = ${fx.courseId}`], ['DELETE synthetic row', `delete from public.courses where course_id = ${fx.courseId}`]);
            if (rel.name === 'semesters') stmts.push(['UPDATE synthetic row', `update public.semesters set name = 'G05 tampered' where semester_id = ${fx.semesterId}`], ['DELETE synthetic row', `delete from public.semesters where semester_id = ${fx.semesterId}`]);
            for (const [op, sql] of stmts) { const r = await run(sql); o.push({ role, relation: rel.name, op, result: classifyPg(r), sqlstate: r.code ?? null }); }
          }
          return o;
        }, role === 'authenticated' ? { sub: ids.student.authUserId, role: 'authenticated' } : undefined);
        rows.push(...res);
      }
      for (const r of rows) if (r.result !== 'PRIV_DENIED') problems.push(`${r.role} ${r.op} ${r.relation}: ${r.result}`);
      const after = await stateOf(env.pool, tables); const courseAfter = await courseRow(env.pool, fx.courseId);
      recordEvidence('TC-40-DB-01', { evidence_class: 'live SQL (SET LOCAL ROLE anon|authenticated in a rolled-back transaction, one savepoint per statement)', request: { roles: 'anon; authenticated (jwt claims sub = synthetic student, role = authenticated)', statements: 'INSERT ... DEFAULT VALUES, UPDATE <col>=<col> WHERE false, DELETE WHERE false on every application table and the profiles view; UPDATE/DELETE of the synthetic G05 course and semester' },
        response: { statements: rows.length, results: summary(rows), nonDenied: problems, changedTables: diffState(before, after), syntheticCourseUnchanged: sha(courseBefore) === sha(courseAfter), sample: rows.filter((r) => ['users', 'courses', 'profiles'].includes(r.relation)).slice(0, 12) },
        checks: ['every statement fails with SQLSTATE 42501 "permission denied for table|view" (privilege layer; WHERE false would succeed with 0 rows if the privilege existed)', 'no application table changed and the synthetic G05 rows are intact', 'the same statement shapes work for the trusted identity (TC-40-POS-01), so the denial is authorization, not an invalid statement'],
        observations: 'SQL permission denial is raised at statement analysis, before any row is read, so RLS is not reached for these relations (see TC-42-ALL-03 for the RLS layer).' });
      expect(problems).toEqual([]); expect(diffState(before, after)).toEqual([]); expect(sha(courseBefore)).toBe(sha(courseAfter));
    } finally { await dropG05(env.pool, fx); }
  }, 120000);

  const apiWrites = async (label, token, key, fx) => {
    const rels = [...inv.appTables, ...inv.views]; const jobs = [];
    for (const rel of rels) {
      const col = firstCol(rel); const upd = lastCol(rel); // filters use `is.null` (valid for any column type: no type error before the privilege check)
      jobs.push({ rel: rel.name, op: 'POST', run: () => rest(env.ctx, { method: 'POST', url: rel.name, key, token, body: {} }) });
      jobs.push({ rel: rel.name, op: 'PATCH', run: () => rest(env.ctx, { method: 'PATCH', url: `${rel.name}?${col}=is.null`, key, token, body: { [upd]: null } }) });
      jobs.push({ rel: rel.name, op: 'DELETE', run: () => rest(env.ctx, { method: 'DELETE', url: `${rel.name}?${col}=is.null`, key, token }) });
    }
    jobs.push({ rel: 'courses', op: 'PATCH synthetic row', run: () => rest(env.ctx, { method: 'PATCH', url: `courses?course_id=eq.${fx.courseId}`, key, token, body: { title: 'G05 tampered' } }) });
    jobs.push({ rel: 'courses', op: 'DELETE synthetic row', run: () => rest(env.ctx, { method: 'DELETE', url: `courses?course_id=eq.${fx.courseId}`, key, token }) });
    const res = await pmap(jobs, async (j) => { const r = await j.run(); return { identity: label, relation: j.rel, op: j.op, status: r.status, code: r.json?.code ?? null, result: classifyApi(r) }; }, 8);
    return res;
  };

  test(D('TC-40-API-01'), async () => {
    const fx = await makeG05(env.pool);
    try {
      const tables = inv.appTables.map((t) => t.name); const before = await stateOf(env.pool, tables); const cb = await courseRow(env.pool, fx.courseId);
      const rows = await apiWrites('anon', undefined, K.anon, fx);
      const problems = rows.filter((r) => r.result !== 'PRIV_DENIED').map((r) => `${r.op} ${r.relation}: ${r.status} ${r.result}`);
      const after = await stateOf(env.pool, tables); const ca = await courseRow(env.pool, fx.courseId);
      recordEvidence('TC-40-API-01', { evidence_class: 'live Data API (PostgREST) with the anon key only', request: { identity: 'anon (apikey = anon key, no user token)', requests: rows.length, shapes: 'POST {} / PATCH ?<pk>=is.null / DELETE ?<pk>=is.null for each application table and profiles; PATCH/DELETE of the synthetic G05 course' },
        response: { results: summary(rows), nonDenied: problems, statusCodes: [...new Set(rows.map((r) => `${r.status}/${r.code}`))], changedTables: diffState(before, after), syntheticCourseUnchanged: sha(cb) === sha(ca) },
        checks: ['every request is refused with HTTP 401 and PostgREST code 42501 (permission denied, privilege layer)', 'database state verified through the trusted connection: no table changed, synthetic row intact'] });
      expect(problems).toEqual([]); expect(diffState(before, after)).toEqual([]); expect(sha(cb)).toBe(sha(ca));
    } finally { await dropG05(env.pool, fx); }
  }, 180000);

  test(D('TC-40-API-02'), async () => {
    const fx = await makeG05(env.pool);
    try {
      const tables = inv.appTables.map((t) => t.name); const before = await stateOf(env.pool, tables); const cb = await courseRow(env.pool, fx.courseId);
      const metaBefore = {}; for (const [n, i] of Object.entries(ids)) metaBefore[n] = await authMeta(env.pool, i.authUserId);
      const rows = [];
      for (const [name, i] of Object.entries(ids)) rows.push(...await apiWrites(name, i.token, K.anon, fx));
      const esc = [];
      const own = ids.student.authUserId;
      for (const [label, url, body] of [['profiles role escalation', `profiles?id=eq.${own}`, { role: 'admin' }], ['profiles deactivation', `profiles?id=eq.${own}`, { is_active: false }], ['users self-service edit', `users?auth_user_id=eq.${own}`, { is_active: false, full_name: 'G05 tampered' }], ['user_roles self-assignment', 'user_roles', { user_id: 1, role_id: 1 }]]) {
        const r = await rest(env.ctx, { method: url.startsWith('user_roles') ? 'POST' : 'PATCH', url, key: K.anon, token: ids.student.token, body });
        esc.push({ attempt: label, status: r.status, code: r.json?.code ?? null, result: classifyApi(r) });
      }
      const problems = [...rows.filter((r) => r.result !== 'PRIV_DENIED').map((r) => `${r.identity} ${r.op} ${r.relation}: ${r.status} ${r.result}`), ...esc.filter((e) => e.result !== 'PRIV_DENIED').map((e) => `${e.attempt}: ${e.result}`)];
      const after = await stateOf(env.pool, tables); const ca = await courseRow(env.pool, fx.courseId);
      const metaAfter = {}; for (const [n, i] of Object.entries(ids)) metaAfter[n] = await authMeta(env.pool, i.authUserId);
      recordEvidence('TC-40-API-02', { evidence_class: 'live Data API (PostgREST) with real user JWTs of three synthetic accounts', request: { identities: Object.fromEntries(Object.entries(ids).map(([n, i]) => [n, { applicationRole: n, jwtDatabaseRole: i.dbRole }])), requests: rows.length + esc.length, escalationAttempts: esc.map((e) => e.attempt) },
        response: { results: summary(rows), escalation: esc, nonDenied: problems, changedTables: diffState(before, after), authUserMetadataUnchanged: sha(metaBefore) === sha(metaAfter), syntheticCourseUnchanged: sha(cb) === sha(ca) },
        checks: ['all three application roles map to the same database role (authenticated) and none can write any application table or the profiles view', 'self-service escalation (profiles role/is_active, own users row, user_roles) is refused at the privilege layer', 'auth.users metadata of the three accounts and every application table are unchanged'],
        observations: 'Application RBAC is enforced in the backends, not by database roles: the distinction between portals does not exist at the database layer.' });
      expect(problems).toEqual([]); expect(diffState(before, after)).toEqual([]); expect(sha(metaBefore)).toBe(sha(metaAfter)); expect(sha(cb)).toBe(sha(ca));
    } finally { await dropG05(env.pool, fx); }
  }, 300000);

  test(D('TC-40-API-03'), async () => {
    const before = await stateOf(env.pool, ['schema_migrations']); const rowsBefore = (await env.pool.query('select count(*)::int n from schema_migrations')).rows[0].n;
    const probes = [];
    for (const [label, token] of [['anon', undefined], ['authenticated (student)', ids.student.token]]) {
      const ins = await rest(env.ctx, { method: 'POST', url: 'schema_migrations', key: K.anon, token, body: { filename: 'g05-probe.sql' } });
      const upd = await rest(env.ctx, { method: 'PATCH', url: 'schema_migrations?filename=eq.001_initial_schema.sql', key: K.anon, token, body: { applied_at: '2000-01-01T00:00:00Z' } });
      const del = await rest(env.ctx, { method: 'DELETE', url: 'schema_migrations?filename=eq.001_initial_schema.sql', key: K.anon, token });
      const sel = await rest(env.ctx, { url: 'schema_migrations?select=*', key: K.anon, token });
      probes.push({ identity: label, insert: { status: ins.status, result: classifyApi(ins) }, update: { status: upd.status, result: classifyApi(upd), rows: Array.isArray(upd.json) ? upd.json.length : null }, delete: { status: del.status, result: classifyApi(del), rows: Array.isArray(del.json) ? del.json.length : null }, select: { status: sel.status, rows: Array.isArray(sel.json) ? sel.json.length : null } });
    }
    const svc = await rest(env.ctx, { url: 'schema_migrations?select=filename', key: K.service });
    const after = await stateOf(env.pool, ['schema_migrations']);
    const problems = probes.flatMap((p) => [p.insert.result !== 'RLS_DENIED' && `${p.identity} insert ${p.insert.result}`, p.update.result !== 'RLS_FILTERED' && `${p.identity} update ${p.update.result}`, p.delete.result !== 'RLS_FILTERED' && `${p.identity} delete ${p.delete.result}`, p.select.rows !== 0 && `${p.identity} select returned ${p.select.rows}`]).filter(Boolean);
    recordEvidence('TC-40-API-03', { evidence_class: 'live Data API; table holds rows (verified with the trusted service key) so empty results prove RLS filtering, not an empty table', request: { identities: 'anon; authenticated (synthetic student)', operations: 'POST, PATCH, DELETE, GET on schema_migrations' },
      response: { probes, tableRowCountThroughTrustedConnection: rowsBefore, serviceKeySees: Array.isArray(svc.json) ? svc.json.length : null, unchanged: diffState(before, after).length === 0 },
      checks: ['INSERT is refused with 42501 "new row violates row-level security policy" (RLS layer: privilege exists, no policy allows it)', 'UPDATE/DELETE affect zero rows and SELECT returns zero rows although the table holds rows', 'table unchanged afterwards'],
      observations: 'This is the only public table where RLS, not missing grants, is the first barrier (see F-G05-01). RLS is enabled with no policy, i.e. default deny.' });
    expect(problems).toEqual([]); expect(rowsBefore).toBeGreaterThan(0); expect(diffState(before, after)).toEqual([]);
  }, 60000);

  test(D('TC-40-POS-01'), async () => {
    const fx = await makeG05(env.pool, `P${rid()}`);
    try {
      const code = `G05-${fx.tag}-9`;
      const ins = await rest(env.ctx, { method: 'POST', url: 'courses', key: K.service, body: { semester_id: fx.semesterId, course_code: code, title: 'G05 control course' } });
      const id = ins.json?.[0]?.course_id; const afterIns = id ? await courseRow(env.pool, id) : null;
      const upd = id ? await rest(env.ctx, { method: 'PATCH', url: `courses?course_id=eq.${id}`, key: K.service, body: { title: 'G05 control course (updated)' } }) : null; const afterUpd = id ? await courseRow(env.pool, id) : null;
      const del = id ? await rest(env.ctx, { method: 'DELETE', url: `courses?course_id=eq.${id}`, key: K.service }) : null; const afterDel = id ? await courseRow(env.pool, id) : null;
      const viaPool = await env.pool.query('update courses set title=$1 where course_id=$2', ['G05 pool update', fx.courseId]); const poolRow = await courseRow(env.pool, fx.courseId);
      recordEvidence('TC-40-POS-01', { evidence_class: 'live Data API with the service key (backend identity) + backend database connection', request: { identity: 'service_role (the backends use it through supabase-js) and postgres (backend pg pool)', operations: 'POST, PATCH, DELETE on courses through the Data API; UPDATE through the pool; synthetic G05 data only' },
        response: { insert: { status: ins.status, created: Boolean(afterIns) }, update: { status: upd?.status, titleChanged: afterUpd?.title === 'G05 control course (updated)' }, delete: { status: del?.status, rowGone: afterDel === null }, poolUpdate: { rowCount: viaPool.rowCount, titleChanged: poolRow?.title === 'G05 pool update' } },
        checks: ['the trusted identity can create, modify and delete a synthetic record through both channels', 'the same statements (TC-40-DB-01 / API-01 / API-02) are denied for anon and authenticated: valid fixtures and constraints do not explain those denials'] });
      expect([200, 201]).toContain(ins.status); expect(afterIns?.course_code).toBe(code); expect(afterUpd?.title).toBe('G05 control course (updated)'); expect(afterDel).toBeNull(); expect(poolRow?.title).toBe('G05 pool update');
    } finally { await dropG05(env.pool, fx); }
  }, 60000);
});
