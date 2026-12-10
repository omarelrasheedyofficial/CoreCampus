// SETUP-05: harmless connectivity check, ONLY against an explicitly verified isolated database.
// Without a verified target it is recorded BLOCKED (never PASS, never a connection to an unverified host).
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { assessTarget, parseEnvFile } from '../../shared/config/guard.mjs';

const env = parseEnvFile(path.resolve(import.meta.dirname, '../../.env')) ?? {};
const url = process.env.TEST_DATABASE_URL || env.TEST_DATABASE_URL || '';
const verdict = url ? assessTarget(url, { allowlist: (env.TEST_ALLOWED_HOSTS || process.env.TEST_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) }) : null;
const ready = !!verdict?.allowed;

if (ready) {
  test('SETUP-05 database client connects to isolated database (SELECT 1)', async () => {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 8000 });
    await client.connect();
    try { expect((await client.query('select 1 as ok')).rows[0].ok).toBe(1); } finally { await client.end(); }
  });
} else {
  // Skipped (never executed, never a PASS); the normalizer maps "[BLOCKED]" skips to BLOCKED.
  test.skip(`SETUP-05 [BLOCKED] ${url ? `target rejected by guard (${verdict?.classification})` : 'no TEST_DATABASE_URL configured'}`, () => {});
}
