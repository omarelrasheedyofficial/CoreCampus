// F-G05-01 remediation on the ISOLATED TEST project only (guard enforced by init()): revoke default grants of anon/authenticated on schema_migrations and sequences.
// Production already has the sequences revoked by the owner (schema_migrations does not exist there). Rollback: fixes/g05-testdb-revoke-rollback.sql
import fs from 'node:fs'; import path from 'node:path';
import { init } from '../05-database-security/lib/g05.mjs';
import { WORKSPACE } from '../shared/config/paths.mjs';
const { pool } = init();
const countSql = `select (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='S' and (has_sequence_privilege('anon',c.oid,'USAGE') or has_sequence_privilege('authenticated',c.oid,'USAGE') or has_sequence_privilege('authenticated',c.oid,'UPDATE'))) as seq_exposed,
 (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='schema_migrations' and (has_table_privilege('anon',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('authenticated',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE'))) as mig_exposed`;
const before = (await pool.query(countSql)).rows[0];
await pool.query('REVOKE ALL ON public.schema_migrations FROM anon, authenticated');
await pool.query('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated');
const after = (await pool.query(countSql)).rows[0];
const out = { when: new Date().toISOString(), environment: 'isolated TEST project (not production)', before, after };
fs.mkdirSync(path.join(WORKSPACE, '05-database-security/evidence'), { recursive: true });
fs.writeFileSync(path.join(WORKSPACE, '05-database-security/evidence/g08-testdb-revoke.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out)); await pool.end();
