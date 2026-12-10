// TC-54-PROD-<c>-01: authentication limiter Redis storage in production. Executed portals get PASS/FAIL from the evidence below; the others stay BLOCKED (not executed).
import fs from 'node:fs'; import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const all = buildScenarios();
const file = path.join(WORKSPACE, '07-monitoring-rate-limiting/auth-rate-limit/tc54-executed.json'); const doneAll = JSON.parse(fs.readFileSync(file, 'utf8')); const done = doneAll.filter((d) => !d.recorded);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
const ids = done.map((d) => `TC-54-PROD-${d.code}-01`); const items = [];
for (const d of done) {
  const id = `TC-54-PROD-${d.code}-01`;
  const expiryReq = Date.parse(d.requestAt) + 900000; const expiryRead = Date.parse(d.readAt) + d.authTtl * 1000; const gap = Math.abs(expiryReq - expiryRead) / 1000;
  const ok = d.status === 401 && d.limitHeader === 'limit=10' && d.policy === '10;w=900' && d.baselineEmpty && d.authValue === 1 && d.apiValue === 1 && d.authTtl > 0 && d.authTtl <= 900 && gap <= 2;
  const msg = `HTTP ${d.status}, RateLimit ${d.limitHeader}, policy ${d.policy}. Baseline ${d.baselineAt}: no keys. After ${d.readAt}: auth key value ${d.authValue} TTL ${d.authTtl}; api key value ${d.apiValue} TTL ${d.apiTtl}. Expiry from the reading (${new Date(expiryRead).toISOString()}) equals request time + 900 s (${new Date(expiryReq).toISOString()}) within ${gap} s. Redis storage of the authentication counter only: enforcement (429 after 10) NOT tested (TC-54-${d.code}-03 stays BLOCKED). Cost: one unattributed UNAUTHENTICATED_ACCESS audit row.`;
  fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ request: { environment: 'PRODUCTION (existing Railway Redis)', portal: d.portal, call: 'POST /api/auth/password, no Authorization, no body', at: d.requestAt, requestId: d.requestId }, response: d, checks: ['401 Authentication required', 'RateLimit limit=10, policy 10;w=900', 'baseline empty', 'auth key value 1, TTL <= 900', 'api key value 1', 'expiry = request + 900 s'], evidence: d.evidence, observations: msg }, null, 2));
  items.push({ runner: 'tc54-auth-storage', title: `${id} ${all[id].title}`, outcome: ok ? 'PASS' : 'FAIL', message: msg, file: 'record-tc54-auth-storage.mjs' });
}
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-54', registry: Object.fromEntries(ids.map((i) => [i, all[i]])), items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) r.environment = 'PRODUCTION (Railway Redis)';
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['TC-54 production authentication limiter Redis storage, one portal at a time.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
for (const d of done) d.recorded = true; fs.writeFileSync(file, JSON.stringify(doneAll, null, 1));
console.log(runId, JSON.stringify(summarize(records)));
