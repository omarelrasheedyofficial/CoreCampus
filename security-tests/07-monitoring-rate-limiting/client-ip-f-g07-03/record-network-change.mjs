// Re-records TC-53-PROD-ALL-04 from the owner-described network-change sequence (redis-console-evidence.json). Reads a file only.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const ev = JSON.parse(fs.readFileSync(path.join(WORKSPACE, '08-final-report/ADMIN-REDIS-DEPLOY/production-verification-all-portals/redis-console-evidence.json'), 'utf8')).networkChangeSequence;
const all = buildScenarios(); const id = 'TC-53-PROD-ALL-04';
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ request: { sequence: ev.steps }, response: { sameKeyAcrossNetworkChange: 'cc:rl:admin:api:79.127.178.81', value: '4 then 6' }, checks: ['a change of the caller\'s network produces a different counter key'], observations: `OBSERVED (owner-supplied): ${ev.observed}. NOT ESTABLISHED: ${ev.notEstablished}. Combined with my own requests (third network, public address never in the key; key part .82 and .81) the key behaves like an infrastructure address, not a client identity. One client, two networks: a second, different person has still not been observed.` }, null, 2));
const items = [{ runner: 'production-evidence', title: `${id} ${all[id].title}`, outcome: 'FAIL', message: 'After a network change (mobile data to Wi-Fi) the same Redis key cc:rl:admin:api:79.127.178.81 was incremented from 4 to 6: a different network did not get a different counter. Cause not yet established (infrastructure address expected; identical public egress address judged implausible). Evidence owner-supplied.', file: 'record-network-change.mjs' }];
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry: { [id]: all[id] }, items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) r.test_conditions = 'PRODUCTION; sequence described and Redis readings supplied by the owner; nothing contacted by me';
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['Network-change evidence recorded; supersedes the BLOCKED record of TC-53-PROD-ALL-04 (history kept).'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, JSON.stringify(summarize(records)));
