// TC-11-ADM-X2: owner-confirmed MANUAL verification (2026-12-06). Not an automated result: no tool was run and no screenshot has been supplied yet.
// The original automated attempt stays BLOCKED in its own run; this adds a NEW record (history untouched).
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../shared/config/paths.mjs';
import { buildScenarios } from '../shared/config/group01-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../shared/reporting/normalize.mjs';
const ID = 'TC-11-ADM-X2'; const all = buildScenarios();
const msg = 'OWNER-CONFIRMED MANUAL VERIFICATION (not an automated PASS). The owner reported (2026-12-06) that they personally tested the administrative password reset with their own real e-mail address and confirmed that the e-mail was delivered and the password reset completed successfully. Differences from the original scenario: the recipient was a real address, not a synthetic one; the environment of the manual test was not stated in the report; no screenshot, log or e-mail copy has been supplied, so the claim rests on the owner statement alone. The original automated attempt remains BLOCKED in RUN-20261204T162415Z-G01 (the test project rejected the reserved synthetic domain).';
const facts = { type: 'owner statement', date: '2026-12-06', claim: 'administrative password reset e-mail delivered and reset completed with a real e-mail address', automated: false, screenshot_supplied: false, environment_stated: false, recipient: 'real address (not recorded)' };
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G01`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '01-authentication/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
fs.writeFileSync(path.join(rawDir, 'scenarios', `${ID}.json`), JSON.stringify({ request: { note: 'manual test performed by the owner; no request recorded by the framework' }, response: facts, observations: msg }, null, 2));
const items = [{ runner: 'owner-evidence', title: `${ID} ${all[ID].title}`, outcome: 'PASS', message: msg, file: 'record-tc11-owner-confirmed.mjs' }];
const records = buildRecords({ runId, groupName: '01-authentication', categoryId: 'TC-11', registry: { [ID]: all[ID] }, items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) { r.environment = 'OWNER-CONFIRMED MANUAL (environment not stated; real e-mail address; no screenshot supplied)'; r.test_conditions = 'manual test by the owner; evidence = owner statement'; }
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '01', group_name: '01-authentication', started: startedAt, finished: new Date().toISOString(), runner_notes: ['TC-11-ADM-X2 owner-confirmed manual verification (no automated execution).'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, records[0].outcome);
