// READ-ONLY verification of the PRODUCTION database security metadata, requested explicitly by the user (2026-12-04).
// Safety: connection opened with default_transaction_read_only=on and every query runs inside BEGIN READ ONLY; only catalog functions/views are queried
// (pg_class, pg_proc, pg_default_acl, has_*_privilege). No application rows, no auth.users rows, no function bodies are stored, no credential is printed.
// It never executes TRUNCATE, INSERT, UPDATE, DELETE, GRANT or REVOKE. The harness guard (which refuses production) is intentionally not used here;
// instead the script refuses to run against the isolated test project's host.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { PROJECT_ROOT, WORKSPACE } from '../shared/config/paths.mjs';
import { testContext } from '../shared/helpers/supa.mjs';
import { redact } from '../shared/helpers/redact.mjs';
import { inventory, production } from './lib/g05.mjs';

const envFile = path.join(PROJECT_ROOT, 'admin-portal/backend/.env');
const raw = fs.readFileSync(envFile, 'utf8');
const get = (k) => { const m = raw.match(new RegExp(`^${k}=(.*)$`, 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
const url = get('DATABASE_URL'); const caPath = get('DB_SSL_CA_PATH');
// Supabase poolers share a host across projects; the project is identified by the user name (postgres.<project-ref>) plus the host
const hostOf = (u) => { const x = new URL(u); return `${decodeURIComponent(x.username)}@${x.hostname.toLowerCase()}:${x.port}`; };
const test = testContext();
if (!url) throw new Error('no production DATABASE_URL configured');
if (hostOf(url) === hostOf(test.cfg.env.TEST_DATABASE_URL)) throw new Error('this is the TEST database; refusing (use the group tests)');
const ssl = caPath && fs.existsSync(path.resolve(path.dirname(envFile), caPath)) ? { ca: fs.readFileSync(path.resolve(path.dirname(envFile), caPath), 'utf8') } : { rejectUnauthorized: false };

const prodPool = new pg.Pool({ connectionString: url, ssl, max: 1, options: '-c default_transaction_read_only=on' });
// every pool.query becomes a read-only transaction
const roPool = { query: async (sql, p) => { const c = await prodPool.connect(); try { await c.query('begin read only'); const r = await c.query(sql, p); await c.query('rollback'); return r; } catch (e) { try { await c.query('rollback'); } catch { /* ignore */ } throw e; } finally { c.release(); } } };

try {
  const who = (await roPool.query("select current_user cu, current_database() db, current_setting('transaction_read_only') ro, (select count(*)::int from pg_class where relname='schema_migrations' and relnamespace='public'::regnamespace) has_mig")).rows[0];
  if (who.ro !== 'on') throw new Error('connection is not read-only; aborting');
  const inv = await inventory(roPool);
  const prod = production(); const UNT = ['anon', 'authenticated', 'public'];
  const mig = inv.tables.find((t) => t.name === 'schema_migrations');
  const trunc = mig ? Object.fromEntries(UNT.map((g) => [g, mig.priv[g].includes('TRUNCATE')])) : null; // has_table_privilege(..., 'TRUNCATE') from the inventory
  const seqs = inv.sequences.map((s) => ({ name: s.name, acl: s.acl, anon: s.priv.anon, authenticated: s.priv.authenticated, public: s.priv.public }));
  const seqExcess = seqs.filter((s) => UNT.some((g) => s[g].length));
  const rels = [...inv.tables, ...inv.views].map((r) => ({ name: r.name, kind: r.kind === 'v' ? 'view' : 'table', rls: r.rls, untrusted: Object.fromEntries(UNT.map((g) => [g, r.priv[g]])) }));
  const relExcess = rels.filter((r) => UNT.some((g) => r.untrusted[g].length));
  const hpu = inv.funcs.find((f) => f.name === 'handle_profile_update'); const rae = inv.funcs.find((f) => f.name === 'rls_auto_enable');
  const defaults = inv.defacl.filter((d) => d.ns === 'public').map((d) => ({ for_role: d.for_role, type: d.typ, acl: d.acl }));
  const out = {
    collected: new Date().toISOString(), method: 'read-only catalog inspection (BEGIN READ ONLY, default_transaction_read_only=on); no rows read, no function bodies stored',
    connection: { current_user: who.cu, database: who.db, transactionReadOnly: who.ro, isTestProject: false },
    schemaMigrations: { exists: Boolean(mig), rls: mig?.rls ?? null, acl: mig?.acl ?? null, privileges: mig ? Object.fromEntries(UNT.map((g) => [g, mig.priv[g]])) : null, truncateByRole: mig ? trunc : null },
    sequences: { total: seqs.length, withUntrustedPrivileges: seqExcess.length, excess: seqExcess.map((s) => ({ name: s.name, anon: s.anon, authenticated: s.authenticated, public: s.public })), sample: seqs.slice(0, 2) },
    tablesAndViews: { total: rels.length, withUntrustedPrivileges: relExcess.map((r) => r.name), withoutRls: rels.filter((r) => r.kind === 'table' && !r.rls).map((r) => r.name) },
    defaultPrivilegesPublic: defaults,
    functions: inv.funcs.map((f) => ({ name: f.name, secdef: f.secdef, search_path: f.cfg, acl: f.acl, anon: f.anon_x, authenticated: f.auth_x, public: f.public_x })),
    handle_profile_update: hpu ? { securityDefiner: hpu.secdef, searchPathConfig: hpu.cfg, publicExecute: hpu.public_x, returns: hpu.ret } : null,
    comparisonWithArchivedSnapshotDefaults: (() => { const p = prod.default_privileges.filter((d) => d.schema === 'public').map((d) => `${d.for_role}|${d.object_type}|${d.acl}`).sort(); const c = defaults.map((d) => `${d.for_role}|${d.type}|${d.acl}`).sort(); return JSON.stringify(p) === JSON.stringify(c) ? 'identical' : 'DIFFERENT'; })(),
    relationsInProductionNow: rels.map((r) => r.name).sort(),
  };
  fs.writeFileSync(path.join(WORKSPACE, '05-database-security/evidence/production-readonly-verification.json'), redact(JSON.stringify(out, null, 2)));
  console.log(JSON.stringify({ ...out, sequences: { total: out.sequences.total, withUntrustedPrivileges: out.sequences.withUntrustedPrivileges }, functions: undefined, relationsInProductionNow: undefined }, null, 1));
} finally { await prodPool.end(); }
