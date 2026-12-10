import fs from 'node:fs'; import pg from 'pg';
import { loadVerifiedTestConfig } from '../shared/launch/servers.mjs';
import { assessTarget } from '../shared/config/guard.mjs';
const cfg = loadVerifiedTestConfig(); const v = assessTarget(cfg.env.TEST_DATABASE_URL);
if (!v.allowed || v.classification === 'PRODUCTION') throw new Error('not an allowed test target');
const P = JSON.parse(fs.readFileSync(new URL('./production-snapshot.json', import.meta.url), 'utf8'));
const def = P.functions.find((f) => f.name === 'handle_profile_update').definition.trim();
const pool = new pg.Pool({ connectionString: cfg.env.TEST_DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
const c = await pool.connect();
try { await c.query('BEGIN'); await c.query(def); await c.query('COMMIT'); console.log('handle_profile_update re-applied verbatim on', v.classification); }
catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); await pool.end(); }
