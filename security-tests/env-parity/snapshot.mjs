// Runs env-parity/snapshot.sql on the verified TEST project inside a READ ONLY transaction and stores the result.
// (Production is snapshotted by the USER in the Supabase SQL editor; this script refuses to touch anything but the test DB.)
// Usage: node env-parity/snapshot.mjs            -> env-parity/test-project-snapshot.json
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { WORKSPACE } from '../shared/config/paths.mjs';
import { loadVerifiedTestConfig } from '../shared/launch/servers.mjs';
import { redact } from '../shared/helpers/redact.mjs';

const cfg = loadVerifiedTestConfig(); // fail closed: only the verified test project
const sql = fs.readFileSync(path.join(WORKSPACE, 'env-parity', 'snapshot.sql'), 'utf8');
if (/\b(insert|update|delete|drop|alter|create|grant|revoke|truncate)\b/i.test(sql.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''"))) {
  throw new Error('snapshot.sql contains a write keyword; refusing to run.');
}
const pool = new pg.Pool({ connectionString: cfg.env.TEST_DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
const client = await pool.connect();
try {
  await client.query('BEGIN READ ONLY');
  const { rows } = await client.query(sql);
  await client.query('ROLLBACK');
  const out = Object.fromEntries(rows.map((r) => [r.section, r.data]));
  fs.writeFileSync(path.join(WORKSPACE, 'env-parity', (process.argv[2] ?? 'test-project-snapshot.json')), redact(JSON.stringify(out, null, 2)));
  console.log('sections:', Object.entries(out).map(([k, v]) => `${k}=${Array.isArray(v) ? v.length : 1}`).join(' '));
} finally { client.release(); await pool.end(); }

