// TC-54-ALL-SUP-03: Supabase Auth rate-limit CONFIGURATION from two owner-supplied dashboard screenshots (no setting modified). Configuration evidence only.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const all = buildScenarios(); const id = 'TC-54-ALL-SUP-03';
const cfg = { emailsPerHour: 30, smsPerHour: '30 (field greyed out, not editable)', tokenRefreshesPer5MinPerIp: '150 (1800 per hour)', tokenVerificationsPer5MinPerIp: '30 (360 per hour; OTP and magic-link verifications)', anonymousSignInsPerHourPerIp: '30 (greyed out)', signUpsAndSignInsPer5MinPerIp: '30 (360 per hour; excludes anonymous users)', web3Per5MinPerIp: '30 (greyed out)', minimumIntervalPerUserSeconds: '60 (only applies when custom SMTP is configured)' };
const more = { signUps: 'allowed (ON)', manualLinking: 'OFF', anonymousSignIns: 'OFF', confirmEmail: 'OFF', providers: 'Email ENABLED; Phone, SAML, Web3, Apple, Azure, Bitbucket, Discord, Facebook DISABLED (rest of list not seen)', captcha: 'DISABLED', leakedPasswordProtection: 'DISABLED' };
const msg = 'Supabase Auth configuration (owner screenshots, nothing modified; the Attack Protection screenshot shows the project header "main" with the PRODUCTION badge): rate limits ' + JSON.stringify(cfg) + '; sign-in/providers and attack protection ' + JSON.stringify(more) + '. CONFIGURATION evidence only: runtime enforcement is not demonstrated by it (the provider throttle was observed separately in the test project by TC-54-ALL-SUP-01) and it says nothing about e-mail enumeration (TC-54-ALL-SUP-02 stays BLOCKED). The earlier rate-limit screenshots do not themselves name the project (assumed the same production project, owner to confirm). Risk review: SUPABASE-AUTH-CONFIGURATION-REVIEW.md.';
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ request: { environment: 'Supabase dashboard (read-only owner screenshots)' }, response: { rateLimits: cfg, signInAndProviders: more }, observations: msg }, null, 2));
const items = [{ runner: 'owner-evidence', title: `${id} ${all[id].title}`, outcome: 'PASS', message: msg, file: 'record-sup03.mjs' }];
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-54', registry: { [id]: all[id] }, items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) { r.environment = 'Supabase dashboard, production project (badge visible on the Attack Protection screenshot; owner-supplied)'; r.test_conditions = 'read-only evidence; no setting modified; no request sent'; }
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['Supabase Auth rate-limit configuration recorded.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, records[0].outcome);
