// Production retest of TC-53-PROD-ALL-02 / -04 on Admin (deployment 9d6520d5, CLIENT_IP_SOURCE=x-real-ip). NEW records; original FAIL records are not edited.
// Owner-supplied Redis console screenshots (full client addresses visible there, so the screenshots are NOT copied into the workspace). Addresses masked to /24 here.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const all = buildScenarios(); const ids = ['TC-53-PROD-ALL-02', 'TC-53-PROD-ALL-04'];
const keys = [
  { key: 'cc:rl:admin:api:197.134.192.x', network: 'PC / Wi-Fi (client /24 197.134.192.0/24)', value: 1, ttl: 847 },
  { key: 'cc:rl:admin:api:196.154.52.x', network: 'mobile data (client /24 196.154.52.0/24)', value: 2, ttl: 682 },
  { key: 'cc:rl:admin:api:100.64.0.1', network: 'Railway deployment healthcheck (no X-Real-IP, peer address used)', value: 3, ttl: 27 },
];
const obs = 'Admin deployment 9d6520d5 (CLIENT_IP_SOURCE=x-real-ip), owner one GET /api/health per network plus a repeat on mobile, read-only Redis scan + GET + TTL by the owner. Keys: ' + JSON.stringify(keys) + '. ADMIN ASSESSMENT against the original objectives: (1) limiter key is the caller address: MET; (2) two networks have separate buckets: MET (two keys); (3) no edge address (79.127.178.x) used as a client key: MET; (4) TTLs <= 900: MET. The mobile value 2 is explained by the owner: the first Redis scan showed no public mobile key, so the mobile health request was sent a second time (owner statement; the double delivery is not independently confirmed by logs). It is a test-procedure effect, not a security failure. Limitation: counter value 2 is consistent with the owner statement, not proven by server logs. SCOPE: production verified on Admin only; Student, Lecturer and Lab Teacher run the same source but are not yet activated, so the ALL scenarios stay BLOCKED (partial: Admin PASS) until each portal is retested. The healthcheck key (3) is the peer-address fallback (no X-Real-IP), not a client key.';
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
const items = [];
for (const id of ids) {
  fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ request: { environment: 'production Admin, owner-sent GET /api/health from two networks' }, response: { keys }, observations: obs }, null, 2));
  items.push({ runner: 'owner-evidence', title: `${id} ${all[id].title}`, outcome: 'BLOCKED', message: obs, file: 'record-admin-xrealip-retest.mjs' });
}
const reg = Object.fromEntries(ids.map((i) => [i, all[i]]));
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry: reg, items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) { r.environment = 'production Admin, deployment 9d6520d5 (candidate 959f573, CLIENT_IP_SOURCE=x-real-ip); owner-supplied Redis output'; r.test_conditions = 'retest of the earlier FAIL; read-only; no request sent by the assistant'; }
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['Admin X-Real-IP production retest recorded; mobile counter 2 unexplained.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, records.map((r) => r.outcome));
