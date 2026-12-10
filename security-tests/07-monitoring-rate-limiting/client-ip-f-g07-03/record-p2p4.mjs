// F-G07-03 production diagnostic probes P4 (forged X-Real-IP) and P2 (second network), Admin, log-only build f3b9e4f. Evidence: owner-supplied Railway Deploy Logs screenshots (not stored as files: the owner must save the originals, see F-G07-03-DIAGNOSTIC-RESULTS.md).
// PASS means: the probe was executed and the logged values show what the scenario states. It does NOT change TC-53-PROD-ALL-02/-04 (still FAIL until the fix is verified in production).
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';
const all = buildScenarios();
const P4 = { at: '2026-12-05T18:17:54.317Z', requestId: 'W2fSiV-tTn-TWRsjBhdwDg', edge: 'cdg1', trustProxySetting: 1, socketPeer: '::ffff:100.64.0.0/24 (mapped-v4, cgnat; fp 11808fd0c8b0)', xForwardedFor: { headerLines: 1, entries: ['client 197.134.192.0/24 (fp 8d4d037fece6)', 'edge 79.127.178.0/24 (fp d8f193db53fd)'] }, xRealIp: { headerLines: 1, valueMasked: '197.134.192.0/24', fp: '8d4d037fece6', equalsXffEntry0: true, equalsReqIp: false }, reqIpFp: 'd8f193db53fd', rateLimitKeyFp: 'd8f193db53fd', rateLimitKeyEqualsRealIpFp: false };
const P2 = { at: '2026-12-05T20:06:44.084Z', requestId: 'Z1BgEMSyREOTaSSac9o55Q', edge: 'cdg1', trustProxySetting: 1, socketPeer: '::ffff:100.64.0.0/24 (mapped-v4, cgnat; fp 4024a1d49acf)', xForwardedFor: { headerLines: 1, entries: ['client 196.154.52.0/24 (fp bd7e6538e6b8)', 'edge 79.127.178.0/24 (fp a23b758f4691)'] }, xRealIp: { headerLines: 1, valueMasked: '196.154.52.0/24', fp: 'bd7e6538e6b8', equalsXffEntry0: true, equalsReqIp: false }, reqIpFp: 'a23b758f4691', rateLimitKeyFp: 'a23b758f4691', rateLimitKeyEqualsRealIpFp: false, sameKeyFpSeenFor: 'n=3 (P3, 17:54:55.696Z, request k5f7xKBRQnCkxTrKqmzx2A) from client fp 8d4d037fece6' };
const msgs = {
  'TC-53-PROD-DIAG-P4': 'Log n=4 (request W2fSiV-tTn-TWRsjBhdwDg, 18:17:54.317Z; sent by me at 18:17:53.863Z with X-Real-IP: 192.0.2.20): X-Real-IP seen by the application is the client (fp 8d4d037fece6, 197.134.192.0/24), equal to X-Forwarded-For entry 0; the forged value 192.0.2.20 appears nowhere, so the edge replaced X-Real-IP (one probe). req.ip and the rate-limit key are the edge address (fp d8f193db53fd), not the client.',
  'TC-53-PROD-DIAG-P2': 'Log n=5 (request Z1BgEMSyREOTaSSac9o55Q, 20:06:44.084Z, owner on mobile data): client fp bd7e6538e6b8 (196.154.52.0/24), different from the first network (8d4d037fece6). X-Real-IP = X-Forwarded-For entry 0. The rate-limit key fingerprint a23b758f4691 is the edge address and is the SAME key fingerprint as the first-network request n=3 (17:54:55.696Z): two distinct client addresses were keyed to one Redis key. Observed directly (same key string by construction); the shared counter itself was not read in Redis.',
};
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
const ids = Object.keys(msgs); const items = [];
for (const id of ids) {
  const data = id.endsWith('P4') ? P4 : P2;
  fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ request: { environment: 'PRODUCTION Admin, diagnostic build f3b9e4f (CLIENT_IP_DIAGNOSTICS=true)', call: id.endsWith('P4') ? 'GET /api/health with X-Real-IP: 192.0.2.20 (sent by the assistant, owner-approved probe)' : 'GET /api/health from the owner\'s mobile network (Postman)' }, response: data, evidenceNote: 'Railway Deploy Logs screenshot supplied by the owner in chat (masked /24 values and fingerprints only); the image file must be saved by the owner next to the other FG0703_* screenshots.', observations: msgs[id] }, null, 2));
  items.push({ runner: 'fg0703-diagnostic', title: `${id} ${all[id].title}`, outcome: 'PASS', message: msgs[id], file: 'record-p2p4.mjs' });
}
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry: Object.fromEntries(ids.map((i) => [i, all[i]])), items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) { r.environment = 'PRODUCTION Admin (log-only diagnostic build)'; r.test_conditions = 'one GET /api/health per probe; owner-supplied Railway log screenshots'; }
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['F-G07-03 diagnostic probes P4 and P2 recorded from owner-supplied Railway logs.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId); for (const r of records) console.log(r.scenario_id, r.outcome);
