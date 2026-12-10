// Records the owner-supplied production Redis console evidence (redis-console-evidence.json) as Group 07 records. Reads the file only; contacts nothing.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const DIR = path.join(WORKSPACE, '08-final-report/ADMIN-REDIS-DEPLOY/production-verification-all-portals');
const ev = JSON.parse(fs.readFileSync(path.join(DIR, 'redis-console-evidence.json'), 'utf8'));
const CODE = { admin: 'ADM', student: 'STU', lecturer: 'LEC', 'lab-teacher': 'LAB' };
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
const all = buildScenarios(); const registry = Object.fromEntries(Object.entries(all).filter(([id]) => /^TC-53-PROD-/.test(id) || id === 'TC-53-ALL-08'));
const items = []; const put = (id, outcome, message, data) => { fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify(data, null, 2)); items.push({ runner: 'production-evidence', title: `${id} ${registry[id].title}`, outcome, message, file: 'record-production-redis-evidence.mjs' }); console.log(id, outcome, message.slice(0, 120)); };
const ms = (t) => new Date(t).getTime();
const implied = [];
for (const k of ev.keys) {
  const c = CODE[k.portal]; const prefix = `cc:rl:${k.portal}:api:`;
  const readAt = ms(k.myFirstRequestAt) + 900000 - k.ttlSeconds * 1000; implied.push(readAt);
  put(`TC-53-PROD-${c}-02`, 'BLOCKED', '', { checks: ['deploy log line, commit SHA and replica count supplied'], observations: 'Not supplied. The Redis connection is evidenced by TC-53-PROD-*-03.' });
  put(`TC-53-PROD-${c}-03`, k.key.startsWith(prefix) ? 'PASS' : 'FAIL', k.key.startsWith(prefix) ? '' : `key ${k.key} lacks prefix ${prefix}`, { request: { source: 'owner-supplied Redis console output', command: 'SCAN 0 MATCH cc:rl:* then GET/TTL' }, response: { key: k.key, prefix }, checks: [`a key with prefix ${prefix} exists after my 3 requests`], observations: 'Owner-supplied evidence; not read by me. Only this backend writes this prefix.' });
  put(`TC-53-PROD-${c}-04`, k.value === 3 ? 'PASS' : 'FAIL', k.value === 3 ? '' : `value ${k.value}, expected 3`, { response: { key: k.key, value: k.value, requestsSent: 3 }, checks: ['value equals the 3 requests sent'], observations: 'Counter created by the first request (headers showed remaining 599) and incremented twice.' });
  const ok = k.ttlSeconds > 0 && k.ttlSeconds <= 900;
  put(`TC-53-PROD-${c}-05`, ok ? 'PASS' : 'FAIL', ok ? '' : `TTL ${k.ttlSeconds}`, { response: { key: k.key, ttlSeconds: k.ttlSeconds, firstRequestAt: k.myFirstRequestAt, impliedReadingTime: new Date(readAt).toISOString() }, checks: ['0 < TTL <= 900', 'TTL = first request + 900 s - elapsed (implied reading time equal for the four portals within 1 s)'], observations: 'TTL is integer seconds (truncated), so +/- 1 s.' });
}
const spread = (Math.max(...implied) - Math.min(...implied)) / 1000;
const prefixes = ev.keys.map((k) => k.key.split(':')[2]); const distinct = new Set(prefixes).size === 4 && ev.keys.every((k) => k.value === 3);
put('TC-53-PROD-ALL-01', distinct ? 'PASS' : 'FAIL', distinct ? '' : 'prefixes or counters not as expected', { response: { keys: ev.keys.map((k) => ({ key: k.key, value: k.value })), impliedReadingTimeSpreadSeconds: spread }, checks: ['four distinct portal prefixes', 'each counter = 3 (a shared counter would be 12)'], observations: `The four TTLs imply one common reading time within ${spread.toFixed(1)} s, so the readings are one consistent snapshot.` });
const clientParts = [...new Set(ev.keys.map((k) => k.key.split(':').slice(4).join(':')))];
put('TC-53-PROD-ALL-02', 'FAIL', `The client part of the key is ${clientParts.join(' and ')}, not the sending machine's public address (${ev.myPublicAddress.split(' ')[0]}). The limiter appears to be keyed by a Railway infrastructure address, not by the caller; cause not yet confirmed.`, { request: { callerPublicAddress: ev.myPublicAddress }, response: { clientPartsInKeys: clientParts, admin_student: '79.127.178.82', lecturer_labteacher: '79.127.178.81' }, checks: ['client part of the key equals the caller address'], observations: 'HYPOTHESIS (not confirmed): with trust proxy = 1 the application takes the last X-Forwarded-For entry; if the Railway edge adds a second hop the key is the edge address, so all users behind the same edge address would share one bucket (collective throttling instead of per-client limits). The same key function was used before Redis, so this is pre-existing, not caused by Redis. The isolated test TC-53-*-02 passes because its edge emulator appends exactly one client address. To confirm: the raw X-Forwarded-For seen by the app (needs a diagnostic) or the same test from a second network with a known address.' });
put('TC-53-PROD-ALL-03', 'BLOCKED', '', { response: ev.additionalKeys, checks: ['origin of the three 100.64.0.1 keys explained'], observations: '100.64.0.0/10 is shared address space used for provider-internal traffic; a platform healthcheck or internal probe is a likely source (value 1 each) but this is a hypothesis. Key names and TTL needed.' });
put('TC-53-ALL-08', 'BLOCKED', '', { checks: ['portal-level isolation observed in production (see TC-53-PROD-ALL-01)', 'limiter-level isolation (auth, upload, OTP) NOT observed'], observations: 'Partially supported; outcome stays BLOCKED.' });
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry: Object.fromEntries(items.map((i) => i.title.split(' ')[0]).map((id) => [id, registry[id]])), items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) r.test_conditions = 'PRODUCTION; Redis console output supplied by the owner (read-only commands); I accessed neither Redis nor Railway; no code, variable or data changed';
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['Owner-supplied production Redis console evidence recorded. Nothing contacted.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, JSON.stringify(summarize(records)));
