// Records the F-G07-03 investigation results (source inspection, local spoofing model, production observation status). Contacts nothing.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const APPS = path.resolve(WORKSPACE, '..');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
const all = buildScenarios(); const ids = ['TC-53-SRC-ALL-01', 'TC-53-ALL-11', 'TC-53-PROD-ALL-04'];
const items = []; const put = (id, outcome, message, data) => { fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify(data, null, 2)); items.push({ runner: 'investigation', title: `${id} ${all[id].title}`, outcome, message, file: 'record-f-g07-03.mjs' }); console.log(id, outcome, message.slice(0, 160)); };
const read = (p) => fs.readFileSync(path.join(APPS, p), 'utf8').replace(/\r/g, '');
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);
// ---- source ----
const PORTALS = ['admin-portal', 'student-portal', 'lecturer-portal', 'lab-teacher-portal']; const probs = []; const rows = [];
const secHashes = new Set();
for (const p of PORTALS) {
  const app = read(`${p}/backend/src/app.js`); const sec = read(`${p}/backend/src/config/security.js`); secHashes.add(sha(sec));
  const tp = /if \(env\.isProduction\) app\.set\('trust proxy', 1\);/.test(app); if (!tp) probs.push(`${p}: trust proxy is not "1 in production"`);
  const defaultKey = !/keyGenerator/.test(sec); if (!defaultKey) probs.push(`${p}: custom keyGenerator in security.js`);
  const realIp = /x-real-ip|forwarded/i.test(sec + app); if (realIp) probs.push(`${p}: reads a forwarded header directly`);
  const ipUse = [...(read(`${p}/backend/src/modules/auth/auth.controller.js`).match(/req\.ip/g) ?? []), ...(read(`${p}/backend/src/middleware/error.middleware.js`).match(/req\.ip/g) ?? [])].length;
  rows.push({ portal: p, trustProxy1InProduction: tp, defaultKeyGenerator: defaultKey, readsForwardedHeaders: realIp, reqIpUsedForAuditAndErrorLog: ipUse });
}
if (secHashes.size !== 1) probs.push('config/security.js differs between portals');
const otp = /keyGenerator: \(req\) => req\.auth\.authUserId/.test(read('admin-portal/backend/src/modules/auth/emailOtp.routes.js')); if (!otp) probs.push('Admin OTP limiter key changed');
put('TC-53-SRC-ALL-01', probs.length ? 'FAIL' : 'PASS', probs.join('; '), { response: { perPortal: rows, securityJsHash16: [...secHashes], adminOtpKeyedByAuthUserId: otp }, checks: ['trust proxy 1 in production x4', 'default key (req.ip) x4', 'no direct read of forwarded headers', 'security.js identical x4', 'OTP key = authUserId'], observations: 'Informational result: this establishes how the key is derived; it does not say whether req.ip is the real client address in production (that is TC-53-PROD-ALL-02, FAIL).' });
// ---- local model ----
const exp = JSON.parse(fs.readFileSync(path.join(evRoot, 'f-g07-03/client-ip-experiment.json'), 'utf8'));
const s1 = exp.B.filter((b) => b.strategy.startsWith('S1')); const bad = s1.filter((b) => b.verdict.bypassedByForgedHeaders);
put('TC-53-ALL-11', bad.length ? 'FAIL' : 'PASS', bad.length ? `bypass under: ${bad.map((b) => b.edgeModel).join('; ')}` : '', { request: { limit: 5, requests: 20, forged: 'rotating X-Forwarded-For and X-Real-IP' }, response: { current: s1.map((b) => ({ edgeModel: b.edgeModel, attackerServed: b.attackerRotatingForgedHeadersServed, perClientKey: b.verdict.perClientKey })), alternatives: exp.B.filter((b) => !b.strategy.startsWith('S1')).map((b) => ({ strategy: b.strategy, edgeModel: b.edgeModel, bypassed: b.verdict.bypassedByForgedHeaders })) }, checks: ['attacker served <= limit in all three edge models'], observations: 'PASS means: the current setting cannot be bypassed with forged headers in these models. Same models show it is NOT per-client when the edge adds a second hop (perClientKey=false). Every alternative that trusts more forwarded data (trust proxy true or 2, leftmost X-Forwarded-For, X-Real-IP) is bypassable if the edge only appends and does not overwrite.', source_refs: ['07-monitoring-rate-limiting/investigate-client-ip.mjs', 'evidence/f-g07-03/client-ip-experiment.json'] });
put('TC-53-PROD-ALL-04', 'BLOCKED', '', { response: { sameCallerKeyParts: ['79.127.178.82 (Admin, Student)', '79.127.178.81 (Lecturer, Lab Teacher)', 'later Admin key 79.127.178.81, value 4 (requester not identified)'] }, checks: ['second client observed with its own key'], observations: 'Sharing between users is an inference only.' });
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry: Object.fromEntries(ids.map((i) => [i, all[i]])), items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) r.test_conditions = r.scenario_id.includes('PROD') ? 'PRODUCTION evidence supplied by the owner; nothing contacted' : 'local only: source files read, local Express app on loopback with documentation addresses; production not contacted';
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['F-G07-03 investigation: source inspection and local model; no production traffic.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, JSON.stringify(summarize(records)));
