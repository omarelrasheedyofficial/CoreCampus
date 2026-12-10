// Targeted Redis retest of the 12 pre-Redis FAIL scenarios (F-G07-01). Pre-checks were done read-only on the repository (see evidence file);
// the scenarios as written need an exhausted production limit, a restart and a second instance, none of which is approved or safe now, so they are recorded BLOCKED.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const all = buildScenarios(); const C = { ADM: 'admin', STU: 'student', LEC: 'lecturer', LAB: 'lab-teacher' };
const COMMIT = { ADM: '19343f0ba4bcb8ed940c97448880f45c2d772104 (admin-redis-rate-limiting)', STU: 'ddc3c9df7019a0b3f98444411387f252cf80dd60 (redis-rate-limiting-all-portals)', LEC: 'ddc3c9df7019a0b3f98444411387f252cf80dd60', LAB: 'ddc3c9df7019a0b3f98444411387f252cf80dd60' };
const ids = []; for (const c of Object.keys(C)) ids.push(`TC-53-${c}-03`, `TC-53-${c}-04`, `TC-54-${c}-03`);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
const why = { '03': 'Needs: exhaust the production API limit (600), restart the production service, then see 429. Exhausting a production limit would throttle real users and a restart needs approval.', '04': 'Needs: exhaust the production limit on one replica and see 429 on another. The replica count was not supplied (probably 1) and adding a replica needs approval.', 'T54': 'Needs: 10 failed-login reports (each writes an audit row and exhausts the production authentication limit for the shared client key, and the key is probably a shared infrastructure address, F-G07-03), then a restart and a second replica.' };
const items = []; const pre = {
  checkedReadOnly: ['all four backends use createRateLimitStore() for the API, upload and auth limiters (config/security.js identical)', 'Admin OTP limiter uses createRateLimitStore("otp")', 'key prefix cc:rl:<portal>:<limiter>: derived from package.json name; four distinct portals', 'start-up guard RATE_LIMIT_REQUIRE_REDIS present', 'GitHub: origin/admin-redis-rate-limiting = 19343f0, origin/redis-rate-limiting-all-portals = ddc3c9d'],
  ownerReported: { variables: 'REDIS_URL=${{Redis.REDIS_URL}} and RATE_LIMIT_REQUIRE_REDIS=true on all four services', adminLog: 'Redis connected + PONG (earlier)', branches: 'Admin on admin-redis-rate-limiting, other three on redis-rate-limiting-all-portals' },
  productionEvidenceAlready: 'TC-53-PROD-{ADM,STU,LEC,LAB}-03/04/05 PASS: key per portal prefix, value 3, TTL 530-550 s (owner-supplied console output)',
  notSupplied: ['Railway deployed commit SHA per service', 'Railway "Redis connected" log lines for Student/Lecturer/Lab Teacher', 'replica count per service'] };
for (const id of ids) {
  const c = id.split('-')[2]; const kind = id.startsWith('TC-54') ? 'T54' : id.endsWith('-03') ? '03' : '04';
  const msg = `BLOCKED, not run. ${why[kind]} Original FAIL (RUN-20261204T211301Z-G07, in-memory store) kept. Safe variant proposed in F-G07-01 retest plan; needs owner approval.`;
  fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ request: { environment: 'PRODUCTION (existing Railway Redis); nothing sent', portal: C[c], intendedCommit: COMMIT[c], deployedCommitConfirmedByRailway: false, replicaCount: 'not supplied' }, response: { redisConnectionEvidence: pre.productionEvidenceAlready, preChecks: pre }, checks: ['original assertions unchanged (exhausted limit survives restart / applies on second instance)'], observations: msg }, null, 2));
  items.push({ runner: 'redis-retest', title: `${id} ${all[id].title}`, outcome: 'BLOCKED', message: msg, file: 'record-redis-retest.mjs' });
}
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry: Object.fromEntries(ids.map((i) => [i, all[i]])), items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) { r.test_conditions = 'PRODUCTION Redis; no request sent; read-only repository checks'; r.environment = 'PRODUCTION (Railway Redis), not executed'; }
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['Targeted Redis retest: 12 scenarios BLOCKED pending approval of a safe restart / second-instance procedure. Original FAIL records preserved.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, JSON.stringify(summarize(records)));
