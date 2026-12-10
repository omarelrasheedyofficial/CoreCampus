// FIX-04 (approved): applies migration 005 to the verified TEST project only (assertSafeTarget via loadVerifiedTestConfig).
// Usage: node fixes/apply-fix04-db.mjs [--rollback]
import fs from 'node:fs';
import { loadVerifiedTestConfig } from '../shared/launch/servers.mjs';
import { testContext } from '../shared/helpers/supa.mjs';
const rollback = process.argv.includes('--rollback');
const file = rollback ? 'D:/LLMs_system/security-tests/fixes/fix04-rollback.sql' : 'D:/LLMs_system/admin-portal/database/migrations/005_otp_total_failed_attempts.sql';
loadVerifiedTestConfig();
const pool = testContext().pool();
const c = await pool.connect();
try { await c.query('BEGIN'); await c.query(fs.readFileSync(file, 'utf8')); await c.query('COMMIT'); console.log(`${rollback ? 'rolled back' : 'applied'}: ${file.split('/').pop()} (test project only)`); }
catch (e) { await c.query('ROLLBACK'); console.error('FAILED, transaction rolled back:', e.message); process.exitCode = 1; }
finally { c.release(); await pool.end(); }
