// Turns the 12-request production health run (production-verify-redis.mjs summary.json) into Group 07 records.
// -01 is evaluated from the observed headers; -02 (Redis log / console evidence) stays BLOCKED until the owner supplies it.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { redact } from '../../shared/helpers/redact.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const SRC = path.resolve(WORKSPACE, process.argv[2] || '08-final-report/ADMIN-REDIS-DEPLOY/production-verification-all-portals', 'summary.json');
const sum = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const CODE = { admin: 'ADM', student: 'STU', lecturer: 'LEC', 'lab-teacher': 'LAB' };
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
const registry = Object.fromEntries(Object.entries(buildScenarios()).filter(([id]) => /^TC-53-PROD-/.test(id)));
const items = [];
for (const p of sum.portals) {
  const c = CODE[p.portal]; const id = `TC-53-PROD-${c}-01`; const r = p.requests; const problems = [];
  if (r.length !== 3 || r.some((x) => x.error)) problems.push('not three successful requests');
  if (r.some((x) => x.status !== 200)) problems.push(`status ${r.map((x) => x.status)}`);
  if (r.some((x) => x.limit !== 600)) problems.push('limit is not 600');
  if (r.some((x) => !/^600;\s*w=900$/.test(x.policy))) problems.push(`policy ${r.map((x) => x.policy)}`);
  for (let i = 1; i < r.length; i++) { if (r[i].remaining !== r[i - 1].remaining - 1) problems.push(`remaining ${r.map((x) => x.remaining)} does not decrease by 1`); if (r[i].reset > r[i - 1].reset) problems.push('reset increased'); }
  if (r.some((x) => !(x.reset > 0 && x.reset <= 900))) problems.push(`reset outside 1..900: ${r.map((x) => x.reset)}`);
  if (r.some((x) => !/no-store/i.test(x.headers?.['cache-control'] ?? ''))) problems.push('Cache-Control is not no-store');
  fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ http_status: r.map((x) => x.status).join(','), request: { method: 'GET', url: p.url, count: 3, spacingSeconds: 1.5, auth: 'none' }, response: { perRequest: r.map((x) => ({ n: x.n, at: x.at, status: x.status, limit: x.limit, remaining: x.remaining, resetSeconds: x.reset, policy: x.policy, cacheControl: x.headers?.['cache-control'] })) }, checks: ['3 x HTTP 200', 'limit 600, policy 600;w=900', 'remaining decreases by 1 per request', '0 < reset <= 900 and not increasing', 'Cache-Control no-store'], observations: 'Production, read-only. The RateLimit headers are also sent by the previous in-memory store, so this scenario does NOT prove the Redis store; see TC-53-PROD-*-02.' }, null, 2));
  items.push({ runner: 'production-readonly', title: `${id} ${registry[id].title}`, outcome: problems.length ? 'FAIL' : 'PASS', message: problems.length ? redact(problems.join('; ')) : '', file: 'production-verify-redis.mjs' });
  items.push({ runner: 'production-readonly', title: `TC-53-PROD-${c}-02 ${registry[`TC-53-PROD-${c}-02`].title}`, outcome: 'BLOCKED', message: '', file: 'record-production-redis.mjs' });
  console.log(id, problems.length ? 'FAIL ' + problems.join('; ') : 'PASS');
}
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry: Object.fromEntries(items.map((i) => i.title.split(' ')[0]).map((id) => [id, registry[id]])), items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) r.test_conditions = 'PRODUCTION (Railway public origins); read-only GET /api/health, 3 sequential requests per portal, no token, no state change';
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['PRODUCTION verification, read-only: 12 GET /api/health requests (3 per portal). Test-environment results unchanged.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, JSON.stringify(summarize(records)));
