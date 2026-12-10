// Records the four production restart-persistence checks (TC-53-PROD-*-06) and the two unexplained post-restart requests (TC-53-PROD-ADM/STU-07, BLOCKED).
// Evidence: owner-supplied Redis console screenshots (Admin, Student, Lecturer) and owner-reported readings (Lab Teacher: screenshot not supplied).
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const all = buildScenarios();
const P = 'evidence/persistence';
const cases = {
  ADM: { portal: 'admin', before: ['2026-12-05T16:21:40Z', 3, 826], after: ['2026-12-05T16:22:46Z', 3, 760], shots: ['TC-53-ADM-03_admin_before-restart_redacted.png', 'TC-53-ADM-03_admin_after-restart_redacted.png'], quality: 'owner-supplied Redis console screenshots with date -u; restart stated by the owner (Railway restart time stamp not supplied)', req: 'pilot-persistence-admin' },
  STU: { portal: 'student', before: ['2026-12-05T16:29:32Z', 3, 873], after: ['2026-12-05T16:30:22Z', 3, 823], shots: ['TC-53-STU-03_student_before-restart_redacted.png', 'TC-53-STU-03_student_after-restart_redacted.png'], quality: 'owner-supplied Redis console screenshots with date -u; restart stated by the owner (Railway restart time stamp not supplied)', req: 'pilot-persistence-student' },
  LEC: { portal: 'lecturer', before: ['2026-12-05T16:32:41Z', 3, 863], after: ['2026-12-05T16:33:20Z', 3, 824], shots: ['TC-53-LEC-03_lecturer_before-restart_redacted.png', 'TC-53-LEC-03_lecturer_after-restart_redacted.png'], quality: 'owner-supplied Redis console screenshots with date -u; owner confirmed which screenshot is before and after the restart (Railway restart time stamp not supplied)', req: 'pilot-persistence-lecturer' },
  LAB: { portal: 'lab-teacher', before: [null, 4, 108], after: [null, 4, 44], shots: [], quality: 'WEAKER: readings reported by the owner in chat only; no screenshot and no time stamps supplied, so the TTL decrease cannot be checked against the wall clock. Replica count 1 and a successful Railway restart were also reported by the owner', req: 'pilot-lab-teacher-persistence' },
};
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
const ids = []; const items = [];
for (const [c, k] of Object.entries(cases)) {
  const id = `TC-53-PROD-${c}-06`; ids.push(id);
  const dttl = k.before[2] - k.after[2]; let wall = null;
  if (k.before[0] && k.after[0]) wall = (Date.parse(k.after[0]) - Date.parse(k.before[0])) / 1000;
  const ok = k.before[1] === k.after[1] && dttl > 0 && (wall === null || Math.abs(dttl - wall) <= 2);
  const msg = `Counter ${k.before[1]} before and ${k.after[1]} after the restart on the same key; TTL ${k.before[2]} s to ${k.after[2]} s (decrease ${dttl} s${wall === null ? ', wall-clock not verifiable' : `, wall-clock ${wall} s`}). Evidence quality: ${k.quality}. Counter persistence only: no limit was exhausted, so enforcement after the restart is not shown.`;
  fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ request: { environment: 'PRODUCTION (existing Railway Redis)', portal: k.portal, requestsSent: `3 sequential GET /api/health before the restart (${k.req}/before.json)`, deployedCommit: 'UNRESOLVED (Railway shows 38dc74c9 for Lab Teacher, which is not in the repository; intended ddc3c9d / 19343f0)' }, response: { before: { at: k.before[0], counter: k.before[1], ttl: k.before[2] }, after: { at: k.after[0], counter: k.after[1], ttl: k.after[2] }, ttlDecrease: dttl, wallClockSeconds: wall, screenshots: k.shots.map((s) => `${P}/${s}`) }, checks: ['same key', 'counter equal before and after', 'TTL decreased by about the elapsed time (window not reset)'], observations: msg }, null, 2));
  items.push({ runner: 'redis-persistence', title: `${id} ${all[id].title}`, outcome: ok ? 'PASS' : 'FAIL', message: msg, file: 'record-persistence.mjs' });
}
for (const c of ['ADM', 'STU']) ids.push(`TC-53-PROD-${c}-07`);
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry: Object.fromEntries(ids.map((i) => [i, all[i]])), items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) { r.environment = 'PRODUCTION (Railway Redis)'; r.test_conditions = 'one owner-approved restart per portal; 3 requests before; counters 3 to 4; no limit exhausted'; }
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['Production restart persistence of the Redis counters, four portals, one at a time.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, JSON.stringify(summarize(records))); for (const r of records) console.log(r.test_id, r.status);
