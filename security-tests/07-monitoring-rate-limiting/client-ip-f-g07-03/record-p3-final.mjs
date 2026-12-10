// TC-53-PROD-DIAG-P3 (forged X-Forwarded-For) closed after the owner supplied the Postman request Headers tab. Earlier BLOCKED records stay in RUN-20261205T180249Z/T181053Z.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const all = buildScenarios(); const id = 'TC-53-PROD-DIAG-P3';
const msg = 'Evidence set: (1) Postman response headers screenshot with X-Railway-Request-Id k5f7xKBRQnCkxTrKqmzx2A (saved earlier), identical to requestId of log line n=3 (17:54:55.696Z); (2) Postman request Headers tab (owner-supplied later): X-Forwarded-For, enabled, value 192.0.2.10; (3) log n=3: X-Forwarded-For = [client (fp 8d4d037fece6), edge (fp a23b758f4691)], X-Real-IP = client; 192.0.2.10 appears nowhere. Conclusion: the forged value was sent and the edge discarded or overwrote it; it did not reach the application and did not influence req.ip or the rate-limit key. Limitation: the Headers-tab image shows no URL, time or request ID, so its link to request k5f7 rests on the owner\'s statement that it is the same request (it is consistent with, but not independently bound to, the response screenshot). One probe, one edge (cdg1).';
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ request: { environment: 'PRODUCTION Admin, diagnostic build', call: 'GET /api/health with X-Forwarded-For: 192.0.2.10 (owner, Postman)' }, response: { logLine: 'n=3', requestId: 'k5f7xKBRQnCkxTrKqmzx2A', forgedValueSeenByApplication: false }, observations: msg }, null, 2));
const items = [{ runner: 'fg0703-diagnostic', title: `${id} ${all[id].title}`, outcome: 'PASS', message: msg, file: 'record-p3-final.mjs' }];
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry: { [id]: all[id] }, items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) { r.environment = 'PRODUCTION Admin (log-only diagnostic build)'; r.test_conditions = 'one GET /api/health; owner-supplied Postman and Railway screenshots'; }
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['P3 closed with the Postman request Headers tab.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, records[0].outcome);
