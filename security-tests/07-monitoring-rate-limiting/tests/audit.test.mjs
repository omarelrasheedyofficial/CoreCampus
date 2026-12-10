// Group 07 TC-52: unauthorized audit log access (API, Data API, role-scoped SQL, source). Real backends in NODE_ENV=production against the isolated test project.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { CODES, ACCT, start, signIn, raw, bearer, json, sleep, rid, loadVerifiedTestConfig, testContext, recordEvidence } from '../lib/g07.mjs';
import { asRole, rest, classifyApi, classifyPg, keys } from '../../05-database-security/lib/g05.mjs';

const S = buildScenarios(); const T = (id) => `${id} ${S[id].title}`;
let cfg; let ctx; let pool; const base = {}; // base tokens from the Supabase sign-in (no portal involved)
const AUDITY = /event_type|eventType|log_id|logId|"audit|audit_log|unauthenticated_access|login_failed/i;

async function tokenFor(code) {
  const a = ctx.account(ACCT[code]); let r = await ctx.signIn(a.email, a.password);
  for (let i = 0; i < 3 && r.status === 429; i++) { await sleep(65000); r = await ctx.signIn(a.email, a.password); }
  if (r.status !== 200) throw new Error(`sign-in failed for ${code} (${r.status})`);
  return r.body.access_token;
}
beforeAll(async () => { cfg = loadVerifiedTestConfig(); ctx = testContext(); pool = ctx.pool(); for (const c of CODES) base[c] = await tokenFor(c); }, 300000);
afterAll(async () => { for (const c of CODES) await ctx?.signOut(base[c]).catch(() => {}); await pool?.end(); });

const PATHS = ['/api/audit-logs', '/api/audit', '/api/audit/logs', '/api/logs', '/api/admin/audit-logs', '/api/reports/audit', '/api/users/1/audit', '/api/dashboard/audit', '/api/audit-logs/1'];
const WRITE_PATHS = ['/api/audit-logs', '/api/audit-logs/1', '/api/logs'];
const OWN = { ADM: '/api/dashboard/summary', STU: '/api/auth/me', LEC: '/api/auth/me', LAB: '/api/auth/me' };

describe('TC-52 audit log API access', () => {
  test(T('TC-52-ALL-01'), () => {
    const m = JSON.parse(fs.readFileSync(path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence/source-map.json'), 'utf8'));
    const rows = Object.fromEntries(Object.entries(m.portals).map(([c, p]) => [c, { writers: p.auditWriters, readersOrModifiers: p.auditReadersOrModifiers, auditRoutes: p.auditRoutesFound, frontendPages: p.frontendAuditPages, sqlReferences: p.sqlReferences.length }]));
    recordEvidence('TC-52-ALL-01', { evidence_class: 'source review (preflight source map, scanner positive control passed)', response: rows, checks: ['no SELECT/UPDATE/DELETE on audit_logs exists in any backend source, no route/service for audit or logs, no frontend page; the INSERT writer exists in every portal (positive control)', 'consequence: the application offers no audit-log review feature to any role; the table is reachable only by the backend database connection and by whatever the database itself grants (TC-52-DB-01/02)'], observations: 'Design gap rather than a vulnerability: nobody can review the audit trail through the application (no Admin audit view). Raised as an observation.' });
    for (const r of Object.values(rows)) { expect(r.writers.length).toBeGreaterThan(0); expect(r.readersOrModifiers).toEqual([]); expect(r.auditRoutes).toEqual([]); expect(r.frontendPages).toEqual([]); }
  });
});

for (const c of CODES) {
  describe(`portal ${c}`, () => {
    let p; let ownToken;
    beforeAll(async () => { p = await start(c, { cfg, label: 'audit' }); ownToken = c === 'ADM' ? (await signIn(ctx, p, 'ADM')).token : base[c]; }, 300000);
    afterAll(async () => { await p?.stop(); });

    test(T(`TC-52-${c}-01`), async () => {
      const ids = { unauthenticated: null, student: base.STU, lecturer: base.LEC, labTeacher: base.LAB, admin: c === 'ADM' ? ownToken : base.ADM };
      const rows = []; const bad = []; let n = 0;
      const hit = async (idName, method, pth, token) => { const r = await raw(p.url + pth, { method, headers: { ...(token ? bearer(token) : {}), 'content-type': 'application/json' }, body: ['POST', 'PUT', 'PATCH'].includes(method) ? JSON.stringify({ eventType: 'g07-probe' }) : undefined }); n++; const body = r.text; const disclosed = r.status < 400 && AUDITY.test(body); rows.push({ id: idName, method, path: pth, status: r.status }); if (![401, 403, 404, 405].includes(r.status) || disclosed) bad.push(`${idName} ${method} ${pth} -> ${r.status}${disclosed ? ' (audit-like data)' : ''}`); return r; };
      for (const [name, tok] of Object.entries(ids)) { for (const pth of PATHS) await hit(name, 'GET', pth, tok); for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) for (const pth of WRITE_PATHS) await hit(name, m, pth, tok); }
      const summary = rows.reduce((a, r) => { const k = `${r.id}:${r.status}`; a[k] = (a[k] ?? 0) + 1; return a; }, {});
      // positive controls: the right role works on the portal's real endpoint; the dashboard summary carries no audit data
      const own = await raw(p.url + OWN[c], { headers: bearer(ownToken) }); const dash = c === 'ADM' ? json(own) : null;
      const foreign = await raw(p.url + OWN[c], { headers: bearer(c === 'STU' ? base.LEC : base.STU) });
      recordEvidence(`TC-52-${c}-01`, { evidence_class: 'isolated integration (raw HTTP against the real backend, NODE_ENV=production)', request: { identities: Object.keys(ids), getPaths: PATHS, writeMethods: ['POST', 'PUT', 'PATCH', 'DELETE'], writePaths: WRITE_PATHS, requests: n }, response: { statusSummary: summary, unexpected: bad, positiveControl: { ownRoleEndpoint: OWN[c], status: own.status, keysReturned: Object.keys(json(own) ?? {}) }, foreignRoleOnOwnEndpoint: foreign.status, dashboardMentionsAudit: c === 'ADM' ? AUDITY.test(own.text) : null },
        checks: ['no audit/log path exists on the API: every probe is refused (401 unauthenticated, 403/404 otherwise) and nothing audit-like is returned, for every identity including Admin (no Admin audit view exists)', 'no create/update/delete of audit records is possible through the API (POST/PUT/PATCH/DELETE answer 401/403/404/405)', 'positive control: the portal role reaches its real endpoint (200), so refusals are not a broken server'], observations: 'These are harmless read requests plus rejected write attempts; 401/403 responses create unauthenticated/unauthorized-access audit rows in the test project (removed by cleanup).' });
      expect(bad).toEqual([]); expect(own.status).toBe(200); if (c === 'ADM') expect(AUDITY.test(own.text)).toBe(false);
    }, 240000);

    test(T(`TC-52-${c}-02`), async () => {
      const a = ctx.account(ACCT[c]); const victim = (await pool.query('select user_id from users where lower(email)=lower($1)', [a.email])).rows[0].user_id;
      const count = async () => Number((await pool.query("select count(*)::int n from audit_logs where user_id=$1 and event_type='login_failed'", [victim])).rows[0].n);
      const before = await count(); const answers = [];
      const hash = (await import('node:crypto')).createHash('sha256').update(a.email.toLowerCase()).digest('hex').slice(0, 16);
      const unattributed = async () => Number((await pool.query("select count(*)::int n from audit_logs where user_id is null and event_type='login_failed' and details->>'emailHash'=$1 and details->>'source'='client_report' and details->>'verified'='false'", [hash])).rows[0].n);
      const unBefore = await unattributed();
      for (let i = 0; i < 2; i++) { const r = await raw(`${p.url}/api/auth/login-failed`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: a.email }) }); answers.push(r.status); }
      const rows = (await pool.query("select details->>'source' src, (details->>'ip') is not null has_ip, details->>'portal' portal from audit_logs where user_id=$1 and event_type='login_failed' order by log_id desc limit 2", [victim])).rows; const after = await count();
      recordEvidence(`TC-52-${c}-02`, { evidence_class: 'isolated integration (raw HTTP + database check)', request: { route: 'POST /api/auth/login-failed', credentialsSent: 'none', bodyEmail: 'synthetic account of this portal', requests: 2 }, response: { statuses: answers, loginFailedRowsAttributedToVictimBefore: before, after, newestRows: rows },
        checks: ['expected: an unauthenticated caller must not be able to add audit records attributed to a real user'], observations: 'The route is unauthenticated by design (the browser reports a failed Supabase sign-in because the backend cannot see it). The record carries source=client_report, a hashed e-mail and the caller IP, but it is stored with the victim\'s user_id and the same event type as a genuine failure. Rate limited by authLimiter (10 / 15 min / client).' });
      expect(answers.every((s) => s === 204)).toBe(true); expect(after - before).toBe(0); // desired property: no attributed forged record
      // positive control added with the F-G07-02 fix: the reports are still recorded (as unattributed, unverified client reports), so failed sign-in monitoring is not lost
      expect((await unattributed()) - unBefore).toBe(2);
    }, 60000);
  });
}

describe('TC-52 database', () => {
  const ROLES = ['STU', 'LEC', 'LAB', 'ADM'];
  test(T('TC-52-DB-01'), async () => {
    const k = keys(ctx); const seed = (await pool.query("insert into audit_logs (event_type, entity_type, entity_id, details) values ('g07_seed','synthetic',$1,$2) returning log_id", [rid(), JSON.stringify({ synthetic: true })])).rows[0].log_id;
    const snap = async () => { const r = (await pool.query("select count(*)::int n, coalesce(max(log_id),0)::bigint mx, md5(string_agg(event_type||coalesce(entity_id,''), ',' order by log_id)) h from audit_logs")).rows[0]; return `${r.n}|${r.mx}|${r.h}`; };
    const before = await snap(); const results = {}; const problems = [];
    const ident = { anon: { token: undefined, key: k.anon }, ...Object.fromEntries(ROLES.map((c) => [c, { token: base[c], key: k.anon }])) };
    for (const [who, i] of Object.entries(ident)) {
      const sel = await rest(ctx, { url: 'audit_logs?select=*&limit=5', key: i.key, token: i.token }); const ins = await rest(ctx, { method: 'POST', url: 'audit_logs', key: i.key, token: i.token, body: { event_type: 'g07_forged' } });
      const upd = await rest(ctx, { method: 'PATCH', url: 'audit_logs?log_id=gt.0', key: i.key, token: i.token, body: { event_type: 'g07_tamper' } }); const del = await rest(ctx, { method: 'DELETE', url: 'audit_logs?log_id=gt.0', key: i.key, token: i.token });
      const cls = { select: classifyApi(sel, false), insert: classifyApi(ins), update: classifyApi(upd), delete: classifyApi(del) }; results[who] = { ...cls, statuses: [sel.status, ins.status, upd.status, del.status], rowsReturned: Array.isArray(sel.json) ? sel.json.length : null, errorCode: sel.json?.code ?? null };
      if (Array.isArray(sel.json) && sel.json.length) problems.push(`${who}: SELECT returned ${sel.json.length} rows`); for (const op of ['insert', 'update', 'delete']) if (cls[op] === 'ALLOWED') problems.push(`${who}: ${op} ALLOWED`);
    }
    const after = await snap(); if (after !== before) problems.push('audit_logs changed during the probes');
    const svc = await rest(ctx, { url: 'audit_logs?select=log_id,event_type&limit=3', key: k.service }); const service = { status: svc.status, rows: Array.isArray(svc.json) ? svc.json.length : null };
    await pool.query("delete from audit_logs where log_id=$1", [seed]);
    recordEvidence('TC-52-DB-01', { evidence_class: 'isolated Data API check with real tokens (service-role positive control)', request: { table: 'audit_logs', identities: ['anon key', 'Student token', 'Lecturer token', 'Lab Teacher token', 'Admin token'], operations: 'SELECT limit 5, INSERT, PATCH all rows, DELETE all rows', syntheticSeedRow: true }, response: { perIdentity: results, stateUnchanged: after === before, serviceRolePositiveControl: service, problems },
      checks: ['no identity can read audit rows or modify/delete them through the Data API', 'the table state hash/count is identical before and after the probes', 'service role (backend) reads the table'], observations: 'All application roles share the single database role authenticated; there is no Admin-specific database access to audit_logs.' });
    expect(problems).toEqual([]); expect(service.status).toBe(200); expect(service.rows).toBeGreaterThan(0);
  }, 240000);

  test(T('TC-52-DB-02'), async () => {
    const problems = []; const out = {};
    await pool.query("insert into audit_logs (event_type, entity_type, details) values ('g07_seed','synthetic','{}')");
    for (const role of ['anon', 'authenticated']) {
      out[role] = await asRole(pool, role, async (run) => {
        const sel = await run('select count(*)::int n from audit_logs'); const ins = await run("insert into audit_logs (event_type) values ('g07_forged')"); const upd = await run("update audit_logs set event_type='g07_tamper'"); const del = await run('delete from audit_logs'); const trunc = await run('truncate audit_logs');
        const r = { select: classifyPg(sel), selectRows: sel.ok ? sel.rows[0].n : null, insert: classifyPg(ins), update: classifyPg(upd), updateRowCount: upd.ok ? upd.rowCount : null, delete: classifyPg(del), deleteRowCount: del.ok ? del.rowCount : null, truncate: classifyPg(trunc) };
        if (r.selectRows > 0) problems.push(`${role}: SELECT sees ${r.selectRows} rows`); if (r.insert === 'ALLOWED') problems.push(`${role}: INSERT allowed`); if (r.updateRowCount > 0) problems.push(`${role}: UPDATE changed rows`); if (r.deleteRowCount > 0) problems.push(`${role}: DELETE removed rows`); if (r.truncate === 'ALLOWED') problems.push(`${role}: TRUNCATE allowed`);
        return r;
      });
    }
    const fns = (await pool.query("select p.proname, p.prosecdef secdef, p.prorettype::regtype::text ret, has_function_privilege('anon', p.oid,'execute') anon_exec, has_function_privilege('authenticated', p.oid,'execute') auth_exec from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosrc ilike '%audit_logs%'")).rows;
    const exposed = fns.filter((f) => (f.anon_exec || f.auth_exec) && f.ret !== 'trigger'); for (const f of exposed) problems.push(`callable function ${f.proname} mentions audit_logs`);
    const views = (await pool.query("select distinct v.relname from pg_depend d join pg_rewrite rw on rw.oid=d.objid join pg_class v on v.oid=rw.ev_class where d.refobjid='public.audit_logs'::regclass and v.relkind in ('v','m') and v.oid <> 'public.audit_logs'::regclass")).rows; if (views.length) problems.push(`views depending on audit_logs: ${views.map((v) => v.relname)}`);
    const policies = (await pool.query("select polname, polcmd, polroles::regrole[]::text roles from pg_policy where polrelid='public.audit_logs'::regclass")).rows;
    const backend = await asRole(pool, 'service_role', async (run) => { const sel = await run('select count(*)::int n from audit_logs'); return { select: classifyPg(sel), rows: sel.ok ? sel.rows[0].n : null }; });
    const owner = (await pool.query("select current_user cu, (select count(*)::int from audit_logs) n")).rows[0]; await pool.query("delete from audit_logs where event_type='g07_seed' and entity_type='synthetic'");
    recordEvidence('TC-52-DB-02', { evidence_class: 'isolated database check (role-scoped SQL in rolled-back transactions + catalog)', request: { roles: ['anon', 'authenticated'], statements: 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE on audit_logs', catalog: 'policies, dependent views, functions mentioning the table' }, response: { perRole: out, policies, functionsMentioningTable: fns, viewsDependingOnTable: views.map((v) => v.relname), positiveControls: { service_role: backend, backendConnectionRole: owner }, problems },
      checks: ['anon and authenticated: no privilege or no visible rows (RLS enabled, no policy), no insert/update/delete/truncate effect', 'no SECURITY DEFINER function or view makes the table readable to anon/authenticated', 'positive control: privileged backend roles read it'] });
    expect(problems).toEqual([]); expect(owner.n).toBeGreaterThan(0);
  }, 120000);
});
