// Group 00 infrastructure smoke checks. These validate TOOLING, not CampusCore security controls.
import { describe, test, expect, beforeAll, afterAll, vi } from 'vitest';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { startFixture } from '../../shared/helpers/fixture-server.mjs';
import { assessTarget, assertSafeTarget, productionFingerprints } from '../../shared/config/guard.mjs';
import { buildRecords, readVitest, summarize } from '../../shared/reporting/normalize.mjs';
import { redact } from '../../shared/helpers/redact.mjs';

describe('infrastructure', () => {
  test('SETUP-01 node and dependencies load', async () => {
    expect(Number(process.versions.node.split('.')[0])).toBeGreaterThanOrEqual(22);
    for (const m of ['supertest', 'pg', 'express', '@playwright/test']) {
      await expect(import(m)).resolves.toBeTruthy();
    }
  });

  test('SETUP-02 vitest trivial assertion', () => {
    expect(1 + 1).toBe(2);
  });

  describe('fixture', () => {
    let fx;
    beforeAll(async () => { fx = await startFixture(); });
    afterAll(async () => { await fx.close(); });

    test('SETUP-03 supertest communicates with the synthetic fixture', async () => {
      expect(fx.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const health = await request(fx.app).get('/api/health');
      expect(health.status).toBe(200);
      expect(health.body.message).toContain('SYNTHETIC FIXTURE');
      const echo = await request(fx.app).post('/api/echo').send({ ping: 'pong' });
      expect(echo.body.received).toEqual({ ping: 'pong' });
    });
  });

  test('SETUP-04 guard rejects production, unknown and invalid targets without contacting them', () => {
    const spy = vi.spyOn(net.Socket.prototype, 'connect');
    const prod = productionFingerprints();
    expect(prod.set.size).toBeGreaterThan(0); // the app configs were actually read (fingerprints only)

    // Re-derive a real production URL in memory from the portal .env and prove it is rejected.
    const envText = fs.readFileSync(path.resolve(import.meta.dirname, '../../../admin-portal/.env'), 'utf8');
    const prodUrl = envText.match(/^VITE_SUPABASE_URL\s*=\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, '');
    expect(prodUrl).toBeTruthy();
    const r = assessTarget(prodUrl);
    expect(r).toMatchObject({ allowed: false, classification: 'PRODUCTION' });
    // Even when someone allowlists the production host, it stays rejected.
    expect(assessTarget(prodUrl, { allowlist: [new URL(prodUrl).hostname] }).allowed).toBe(false);

    expect(assessTarget('https://example.org/').classification).toBe('UNKNOWN');
    expect(assessTarget('not a url').classification).toBe('INVALID');
    expect(assessTarget('http://127.0.0.1:5001').allowed).toBe(true);
    expect(assessTarget('https://staging.test-only.example', { allowlist: ['staging.test-only.example'] }).classification).toBe('ALLOWLISTED');
    expect(() => assertSafeTarget(prodUrl)).toThrow(/UNSAFE_TARGET/);

    expect(spy).not.toHaveBeenCalled(); // no socket was opened by any guard decision
    spy.mockRestore();
  });

  test('SETUP-07 report pipeline preserves FAIL, BLOCKED and missing statuses', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-norm-'));
    const f = path.join(tmp, 'v.json');
    fs.writeFileSync(f, JSON.stringify({ testResults: [{ name: 'a.test.mjs', status: 'failed', assertionResults: [
      { fullName: 'X-01 failing case', title: 'X-01 failing case', status: 'failed', failureMessages: ['expected 1 to be 2'] },
      { fullName: 'X-02 [BLOCKED] needs env', title: 'X-02 [BLOCKED] needs env', status: 'skipped', failureMessages: [] },
      { fullName: 'X-03 passing case', title: 'X-03 passing case', status: 'passed', failureMessages: [] },
    ] }] }));
    const { items } = readVitest(f);
    const registry = { 'X-01': { title: 'a' }, 'X-02': { title: 'b' }, 'X-03': { title: 'c' }, 'X-04': { title: 'never ran' } };
    const recs = buildRecords({ runId: 'T', groupName: 'g', categoryId: 'INFRA', registry, items, evidenceDir: 'x' });
    const by = Object.fromEntries(recs.map((r) => [r.scenario_id, r.outcome]));
    expect(by).toEqual({ 'X-01': 'FAIL', 'X-02': 'BLOCKED', 'X-03': 'PASS', 'X-04': 'BLOCKED' });
    expect(summarize(recs).PASS).toBe(1);
    // unreadable result file => nothing inferred
    expect(readVitest(path.join(tmp, 'nope.json')).missing).toBe(true);
    // redaction smoke
    expect(redact('Authorization: Bearer abcdefghij1234567890')).not.toContain('abcdefghij1234567890');
    expect(redact('postgresql://u:p4ss@host:5432/db')).not.toContain('p4ss');
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
