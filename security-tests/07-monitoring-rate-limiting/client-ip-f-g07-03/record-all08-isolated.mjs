// Records TC-53-ALL-08 (counter isolation per portal and per limiter) from the key-event log of the isolated run against the Redis TEST DOUBLE
// (evidence/isolated-redis/key-events.jsonl). PASS is derived from the log; it can return FAIL. Evidence class: isolated integration (test double) + source (config/redis.js:62).
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const all = buildScenarios(); const id = 'TC-53-ALL-08';
const logRel = '07-monitoring-rate-limiting/evidence/isolated-redis/key-events.jsonl';
const ev = fs.readFileSync(path.join(WORKSPACE, logRel), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.key.startsWith('cc:rl:') && !e.key.includes(':smoke:'));
const groups = {}; const bad = [];
for (const e of ev) { const [, , portal, limiter, ...rest] = e.key.split(':'); const g = `${portal}:${limiter}`; (groups[g] ??= { events: 0, max: 0, ttl: 0 }); const o = groups[g]; o.events++; o.max = Math.max(o.max, e.value ?? 0); o.ttl = Math.max(o.ttl, e.pttlMs); if (!rest.length || e.pttlMs > 900000 || !['admin', 'student', 'lecturer', 'lab-teacher'].includes(portal) || !['api', 'auth', 'upload', 'otp'].includes(limiter)) bad.push(e.key); }
const expected = ['admin:api', 'admin:auth', 'admin:otp', 'student:api', 'student:auth', 'student:upload', 'lecturer:api', 'lecturer:auth', 'lecturer:upload', 'lab-teacher:api', 'lab-teacher:auth', 'lab-teacher:upload'];
const missing = expected.filter((g) => !groups[g]); const extra = Object.keys(groups).filter((g) => !expected.includes(g));
const limits = { api: 600, auth: 10, upload: 40, otp: 15 };
// every limiter counted beyond its own limit only through its own key (max counts show each bucket moved independently: e.g. upload ~41, auth ~15, api ~744)
const ok = !bad.length && !missing.length && !extra.length && Object.entries(groups).every(([g, o]) => o.max >= limits[g.split(':')[1]] && o.ttl <= 900000);
const msg = `${ev.length} counter events from the isolated run: 12 key families (3 limiters per portal, Admin api/auth/otp, others api/auth/upload), every key under cc:rl:<portal>:<limiter>:<client>, TTL <= 900 s, each bucket reached its own limit independently (${Object.entries(groups).map(([g, o]) => `${g}=${o.max}`).join(', ')}); missing: ${missing.join(',') || 'none'}; unexpected: ${extra.join(',') || 'none'}. Test double, not real Redis.`;
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ request: { environment: 'isolated: Redis TEST DOUBLE (not real Redis)', evidenceLog: logRel, source: 'config/redis.js:62 (prefix), emailOtp.routes.js:13-18 (otp key = user id)' }, response: { groups, unexpectedKeys: bad, missing, extra }, observations: 'Isolation per portal and per limiter shown on the test double; production observed only api and auth keys (TC-53-PROD-ALL-01, TC-54-PROD-*-01).' }, null, 2));
const items = [{ runner: 'isolated-redis-log', title: `${id} ${all[id].title}`, outcome: ok ? 'PASS' : 'FAIL', message: msg, file: 'record-all08-isolated.mjs' }];
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry: { [id]: all[id] }, items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) { r.environment = 'isolated: real backends + Redis TEST DOUBLE (not real Redis); production observation only for api/auth keys'; r.test_conditions = 'synthetic data; loopback test double; no production contact'; }
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['TC-53-ALL-08 derived from the isolated run key-event log (Redis test double).'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, ok ? 'PASS' : 'FAIL', msg);
