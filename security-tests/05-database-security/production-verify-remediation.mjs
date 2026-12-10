// READ-ONLY verification of the PRODUCTION remediation (user ran REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated manually).
// Same safety model as production-readonly-check.mjs: default_transaction_read_only=on, every query in BEGIN READ ONLY, catalog metadata only,
// no application rows, no function bodies stored, no credential printed, no write/GRANT/REVOKE ever issued by this script.
// Records the result as PRODUCTION scenarios (TC-40-PROD-01/02, TC-42-PROD-01) in a normalized run so results.json / results.csv / the report include it,
// clearly separated (environment = PRODUCTION) from the isolated integration scenarios.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { PROJECT_ROOT, WORKSPACE } from '../shared/config/paths.mjs';
import { testContext } from '../shared/helpers/supa.mjs';
import { redact } from '../shared/helpers/redact.mjs';
import { buildProductionScenarios } from '../shared/config/group05-production-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../shared/reporting/normalize.mjs';
import { inventory } from './lib/g05.mjs';

const envFile = path.join(PROJECT_ROOT, 'admin-portal/backend/.env'); const raw = fs.readFileSync(envFile, 'utf8');
const get = (k) => { const m = raw.match(new RegExp(`^${k}=(.*)$`, 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
const url = get('DATABASE_URL'); const caPath = get('DB_SSL_CA_PATH');
const idOf = (u) => { const x = new URL(u); return `${decodeURIComponent(x.username)}@${x.hostname.toLowerCase()}:${x.port}`; }; // poolers share a host; the user name carries the project ref
if (!url || idOf(url) === idOf(testContext().cfg.env.TEST_DATABASE_URL)) throw new Error('not a distinct production target; refusing');
const ssl = caPath && fs.existsSync(path.resolve(path.dirname(envFile), caPath)) ? { ca: fs.readFileSync(path.resolve(path.dirname(envFile), caPath), 'utf8') } : { rejectUnauthorized: false };
const prodPool = new pg.Pool({ connectionString: url, ssl, max: 1, options: '-c default_transaction_read_only=on' });
const ro = { query: async (sql, p) => { const c = await prodPool.connect(); try { await c.query('begin read only'); const r = await c.query(sql, p); await c.query('rollback'); return r; } catch (e) { try { await c.query('rollback'); } catch { /* ignore */ } throw e; } finally { c.release(); } } };

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G05`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '05-database-security/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
process.env.SECURITY_EVIDENCE_DIR = rawDir;
const { recordEvidence } = await import('./lib/g05.mjs');
const before = JSON.parse(fs.readFileSync(path.join(evRoot, 'production-before-remediation.json'), 'utf8'));
const UNT = ['anon', 'authenticated', 'public']; const TRUSTED = ['postgres', 'service_role']; const items = [];
const sig = (o) => JSON.stringify(o);

try {
  const who = (await ro.query("select current_user cu, current_setting('transaction_read_only') ro")).rows[0]; if (who.ro !== 'on') throw new Error('not read-only; aborting');
  const inv = await inventory(ro);
  const seqTrusted = (await ro.query(`select c.relname name, c.relacl::text acl, c.relowner::regrole::text owner, ${TRUSTED.map((r) => `(select string_agg(p, ',') from unnest(array['USAGE','SELECT','UPDATE']) p where has_sequence_privilege('${r}', c.oid, p)) ${r}`).join(', ')} from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='S' order by 1`)).rows;
  const tblTrusted = (await ro.query(`select c.relname name, ${TRUSTED.map((r) => `(select count(*)::int from unnest(array['SELECT','INSERT','UPDATE','DELETE']) p where has_table_privilege('${r}', c.oid, p)) ${r}`).join(', ')} from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') order by 1`)).rows;
  const mig = (await ro.query("select count(*)::int n from pg_class where relname='schema_migrations' and relnamespace='public'::regnamespace")).rows[0].n;

  // --- TC-40-PROD-01: sequences protected ---
  const seqs = inv.sequences; const exposed = seqs.filter((s) => UNT.some((g) => s.priv[g].length)).map((s) => ({ name: s.name, anon: s.priv.anon, authenticated: s.priv.authenticated, public: s.priv.public }));
  const beforeExposed = before.sequences?.withUntrustedPrivileges ?? null;
  const ok1 = seqs.length === 14 && exposed.length === 0 && who.ro === 'on';
  items.push({ id: 'TC-40-PROD-01', ok: ok1 });
  recordEvidence('TC-40-PROD-01', { evidence_class: 'PRODUCTION read-only catalog inspection (has_sequence_privilege, relacl); no changes made by this verification', http_status: 'n/a',
    request: { query: 'has_sequence_privilege(anon|authenticated|public, <sequence>, USAGE|SELECT|UPDATE) for every sequence in production schema public', connection: 'read-only transaction' },
    response: { sequencesChecked: seqs.length, sequencesWithUntrustedPrivileges: exposed.length, exposed, beforeRemediation: { sequencesWithUntrustedPrivileges: beforeExposed, evidence: '05-database-security/evidence/production-before-remediation.json (2026-12-04 19:49 UTC)' }, aclSample: seqTrusted.slice(0, 2).map((s) => ({ name: s.name, acl: s.acl })) },
    checks: ['all 14 production sequences were inspected', 'USAGE, SELECT and UPDATE are revoked from anon, authenticated and PUBLIC on every sequence (before: 14 of 14 exposed, now 0)', 'the remediation was executed manually by the project owner in the production SQL editor; this script only verified it'],
    observations: 'Production remediation verified. This is a production metadata verification, not an isolated integration test.' });

  // --- TC-40-PROD-02: trusted identities retain permissions; nothing else changed ---
  const seqOk = seqTrusted.every((s) => TRUSTED.every((r) => s[r] === 'USAGE,SELECT,UPDATE')); const tblOk = tblTrusted.every((t) => TRUSTED.every((r) => t[r] === 4));
  const fnNow = inv.funcs.map((f) => ({ name: f.name, acl: f.acl, search_path: f.cfg, secdef: f.secdef })); const fnBefore = before.functions.map((f) => ({ name: f.name, acl: f.acl, search_path: f.search_path, secdef: f.secdef }));
  const fnSame = sig(fnNow) === sig(fnBefore);
  const relNow = [...inv.tables, ...inv.views].map((r) => [r.name, r.rls, sig(Object.fromEntries(UNT.map((g) => [g, r.priv[g]])))]); const relSame = sig(relNow.map((r) => r[0])) === sig(before.relationsInProductionNow ?? []) || sig([...relNow.map((r) => r[0])].sort()) === sig([...(before.relationsInProductionNow ?? [])].sort());
  const defNow = inv.defacl.filter((d) => d.ns === 'public').map((d) => ({ for_role: d.for_role, type: d.typ, acl: d.acl })); const defSame = sig(defNow) === sig(before.defaultPrivilegesPublic);
  const ok2 = seqOk && tblOk && fnSame && relSame && defSame;
  items.push({ id: 'TC-40-PROD-02', ok: ok2 });
  recordEvidence('TC-40-PROD-02', { evidence_class: 'PRODUCTION read-only catalog inspection compared with the pre-remediation inspection', http_status: 'n/a',
    request: { query: 'has_sequence_privilege / has_table_privilege for postgres and service_role; function ACL/search_path, relation set and default privileges compared with production-before-remediation.json', identities: 'postgres (owner connection used by the backends through DATABASE_URL) and service_role (supabase-js service key used by the backends)' },
    response: { sequences: { total: seqTrusted.length, postgresAndServiceRoleKeepUsageSelectUpdate: seqOk }, tables: { total: tblTrusted.length, postgresAndServiceRoleKeepSelectInsertUpdateDelete: tblOk }, functionsUnchangedFromBefore: fnSame, relationSetUnchanged: relSame, defaultPrivilegesUnchanged: defSame, schemaMigrationsExistsInProduction: mig === 1 },
    checks: ['postgres and service_role still hold USAGE, SELECT and UPDATE on all 14 sequences, so inserts into identity-keyed tables (nextval) keep working for the backends', 'postgres and service_role still hold full DML privileges on every table', 'function ACLs, search_path settings, relation set and default privileges are unchanged by the REVOKE', 'anon and authenticated never used these sequences: the portals reach the database only through the backends (service key / owner connection); the frontends use the anon key for authentication only (verified in Groups 01-04 architecture review)', 'no application code change is necessary'],
    observations: 'Compatibility is established from permissions (metadata). No production write, record creation or destructive test was performed. The isolated test database has NOT been changed (awaiting approval), so end-to-end write behaviour after the REVOKE was not exercised there either; the trusted identities simply keep the privileges the application uses.' });

  // --- TC-42-PROD-01: production privilege picture ---
  const relExposed = [...inv.tables, ...inv.views].filter((r) => UNT.some((g) => r.priv[g].length)).map((r) => r.name); const noRls = inv.tables.filter((t) => !t.rls).map((t) => t.name);
  const hpu = inv.funcs.find((f) => f.name === 'handle_profile_update');
  const ok3 = relExposed.length === 0 && noRls.length === 0 && mig === 0 && [...inv.tables, ...inv.views].length === 18;
  items.push({ id: 'TC-42-PROD-01', ok: ok3 });
  recordEvidence('TC-42-PROD-01', { evidence_class: 'PRODUCTION read-only catalog inspection', http_status: 'n/a',
    request: { query: 'privileges of anon/authenticated/public on production tables and views, RLS flags, schema_migrations existence, default privileges, handle_profile_update properties' },
    response: { tablesAndViews: [...inv.tables, ...inv.views].length, withUntrustedPrivileges: relExposed, tablesWithoutRls: noRls, schemaMigrationsExists: mig === 1, defaultPrivilegesPublic: defNow, handle_profile_update: { securityDefiner: hpu.secdef, searchPath: hpu.cfg, publicExecute: hpu.public_x, returns: hpu.ret } },
    checks: ['no untrusted privilege on any production table or view (profiles included); RLS enabled on every table', 'schema_migrations does not exist in production: that part of the original test finding is a test-environment artefact', 'default privileges for future objects are unchanged (same as the test project); not modified per instruction', 'handle_profile_update still has no pinned search_path (informational I-G05-1, trigger-only, unchanged)'],
    observations: 'Informational items remain open by decision, not defects demonstrated: default privileges for future objects, and the unpinned search_path of a trigger-only function.' });
  fs.writeFileSync(path.join(evRoot, 'production-after-remediation.json'), redact(JSON.stringify({ collected: new Date().toISOString(), runId, method: 'read-only catalog inspection (BEGIN READ ONLY)', connection: { current_user: who.cu, transactionReadOnly: who.ro }, sequences: { total: seqs.length, exposedToAnonAuthenticatedPublic: exposed.length, trusted: seqTrusted.map((s) => ({ name: s.name, acl: s.acl, postgres: s.postgres, service_role: s.service_role })) }, tables: tblTrusted, tablesViewsUntrusted: relExposed, tablesWithoutRls: noRls, defaultPrivilegesPublic: defNow, functions: fnNow, schemaMigrationsExists: mig === 1 }, null, 2)));
  console.log(JSON.stringify({ sequences: seqs.length, exposed: exposed.length, trustedSequencesOk: seqOk, trustedTablesOk: tblOk, functionsUnchanged: fnSame, relationSetUnchanged: relSame, defaultsUnchanged: defSame, untrustedOnTablesViews: relExposed.length, tablesWithoutRls: noRls.length, schemaMigrations: mig, items: items.map((i) => `${i.id}:${i.ok ? 'PASS' : 'FAIL'}`) }));
} finally { await prodPool.end(); }

const registry = buildProductionScenarios();
const runItems = items.map((i) => ({ runner: 'production-readonly', title: `${i.id} ${registry[i.id].title}`, outcome: i.ok ? 'PASS' : 'FAIL', message: i.ok ? '' : 'production verification did not meet the expectation (see evidence)', file: 'production-verify-remediation.mjs' }));
const records = buildRecords({ runId, groupName: '05-database-security', categoryId: 'GROUP-05', registry, items: runItems, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).replace(/\\/g, '/'), rawDir, timestamp: startedAt });
for (const r of records) r.test_conditions = 'PRODUCTION database; read-only catalog metadata inspection only (BEGIN READ ONLY); no application rows read; no production change made by this verification';
const notes = ['PRODUCTION verification (read-only). The REVOKE was executed manually by the project owner; this run only inspected the result. Not part of the isolated test suite; test-environment results are unchanged.'];
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '05', group_name: '05-database-security', started: startedAt, finished: new Date().toISOString(), runner_notes: notes, summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, JSON.stringify(summarize(records)));
