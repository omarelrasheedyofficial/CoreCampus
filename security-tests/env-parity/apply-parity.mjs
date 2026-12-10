// Applies parity-test-project.sql to the VERIFIED TEST project only.
// node env-parity/apply-parity.mjs --dry-run   (executes, then ROLLBACK)
// node env-parity/apply-parity.mjs --apply     (dry-run first, then commits)
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { WORKSPACE } from '../shared/config/paths.mjs';
import { loadVerifiedTestConfig } from '../shared/launch/servers.mjs';
import { assessTarget } from '../shared/config/guard.mjs';

const mode = process.argv.includes('--apply') ? 'apply' : 'dry-run';
const cfg = loadVerifiedTestConfig();                       // fail closed: guard + preflight identity
const url = cfg.env.TEST_DATABASE_URL;
const verdict = assessTarget(url);
if (verdict.kind === 'production' || verdict.allowed === false) throw new Error('Target is not an allowed test database: ' + JSON.stringify({ kind: verdict.kind }));
const raw = fs.readFileSync(path.join(WORKSPACE, 'env-parity', 'parity-test-project.sql'), 'utf8');
const stripped = raw.replace(/--.*$/gm, '');
const forbidden = stripped.match(/\b(DROP|TRUNCATE|DELETE\s+FROM|ALTER\s+(ROLE|SYSTEM|USER)|CREATE\s+(ROLE|USER)|COPY|DO\s+\$)/gi);
if (forbidden) throw new Error('Patch contains forbidden statement(s): ' + [...new Set(forbidden)].join(', '));
const body = raw.replace(/^\s*BEGIN;\s*/im, '').replace(/\s*COMMIT;\s*$/im, ''); // keep comments inside function bodies: exact production text

const pool = new pg.Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 1 });
const c = await pool.connect();
const log = [];
try {
  const pre = (await c.query(`select current_database() db, (select count(*)::int from public.users) users,
    to_regclass('public.session_activity') sa, to_regprocedure('public.check_session_activity(uuid,uuid)') f`)).rows[0];
  log.push({ step: 'target', ...pre, classification: verdict.kind ?? verdict });
  for (const phase of mode === 'apply' ? ['dry-run', 'apply'] : ['dry-run']) {
    await c.query('BEGIN');
    try {
      await c.query(body);
      if (phase === 'dry-run') { await c.query('ROLLBACK'); log.push({ phase, result: 'executed cleanly, rolled back' }); }
      else { await c.query('COMMIT'); log.push({ phase, result: 'committed' }); }
    } catch (e) { await c.query('ROLLBACK'); log.push({ phase, error: e.message }); throw e; }
  }
} finally { c.release(); await pool.end(); console.log(JSON.stringify(log, null, 1)); }

