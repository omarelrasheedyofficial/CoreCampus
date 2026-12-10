// Automated tests of the F-G07-03 log-only diagnostic (branch diagnostic-client-ip-logging in D:\CoreCampus-Redis-Release).
// SIMULATED: a local Express 5 + express-rate-limit 8 app on loopback; the header sets are chosen by this script. These are NOT observations of Railway.
// The module under test is copied byte-for-byte (hash checked against the branch file) next to a junction to the Admin backend's node_modules.
// Nothing is sent to production; no application file is modified.   Run: node 07-monitoring-rate-limiting/client-ip-f-g07-03/diagnostic-tests.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { WORKSPACE } from '../../shared/config/paths.mjs';
import { buildScenarios } from '../../shared/config/group07-scenarios.mjs';
import { buildRecords, summarize, rollupCategories } from '../../shared/reporting/normalize.mjs';

const CLONE = process.env.DIAG_CLONE || 'D:/CoreCampus-Redis-Release';
const BASE_COMMIT = 'ddc3c9df7019a0b3f98444411387f252cf80dd60';
const BRANCH_FILE = path.join(CLONE, 'admin-portal/backend/src/config/clientIpDiagnostics.js');
const ADMIN_BE = path.resolve(WORKSPACE, '..', 'admin-portal', 'backend');
const require = createRequire(path.join(ADMIN_BE, 'package.json'));
const express = require('express'); const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

// ---- sandbox: copy of the module + junction to node_modules ----
const SAND = fs.mkdtempSync(path.join(os.tmpdir(), 'diag-test-'));
fs.mkdirSync(path.join(SAND, 'src/config'), { recursive: true });
const COPY = path.join(SAND, 'src/config/clientIpDiagnostics.js'); fs.copyFileSync(BRANCH_FILE, COPY);
fs.symlinkSync(path.join(ADMIN_BE, 'node_modules'), path.join(SAND, 'node_modules'), 'junction');
fs.writeFileSync(path.join(SAND, 'package.json'), JSON.stringify({ type: 'module' }));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// ---- console capture ----
const origLog = console.log; let captured = [];
console.log = (...a) => { const s = a.map(String).join(' '); if (s.startsWith('{"event":"client-ip-diagnostic')) captured.push(s); else origLog(...a); };
const takeLines = () => { const out = captured; captured = []; return out; };

let loadN = 0;
async function loadDiag(env) {
  for (const k of ['CLIENT_IP_DIAGNOSTICS', 'CLIENT_IP_DIAGNOSTICS_MAX']) delete process.env[k];
  Object.assign(process.env, env);
  const m = await import(`${pathToFileURL(COPY).href}?v=${++loadN}`);
  for (const k of ['CLIENT_IP_DIAGNOSTICS', 'CLIENT_IP_DIAGNOSTICS_MAX']) delete process.env[k];
  return m.clientIpDiagnostics;
}
async function startApp(diag, { limit = 100000 } = {}) {
  const app = express(); app.set('trust proxy', 1); const counts = {}; const keys = [];
  const store = { init() {}, async increment(key) { keys.push(key); counts[key] = (counts[key] || 0) + 1; return { totalHits: counts[key], resetTime: new Date(Date.now() + 900000) }; }, async decrement() {}, async resetKey() {} };
  if (diag) app.use(diag); // same position as in app.js: after trust proxy, before the limiter
  app.use(rateLimit({ windowMs: 900000, limit, standardHeaders: 'draft-7', legacyHeaders: false, store, validate: false }));
  app.get('/api/health', (req, res) => res.json({ ok: true })); app.get('/api/other', (req, res) => res.json({ ok: true }));
  const server = await new Promise((r) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => r(s)); });
  return { port: server.address().port, keys, close: () => server.close() };
}
const send = (port, { method = 'GET', url = '/api/health', headers = [] } = {}) => new Promise((resolve, reject) => {
  const flat = ['host', `127.0.0.1:${port}`, 'connection', 'close', ...headers.flat()]; const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: flat, agent: false }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b })); });
  r.on('error', reject); r.end();
});
const H = (xff, extra = []) => [...(xff === null ? [] : [['x-forwarded-for', xff]]), ...extra];
const J = (s) => JSON.parse(s);

const all = buildScenarios(); const items = []; const evidence = {}; const samples = {};
const run = async (id, fn) => {
  const problems = []; const expect = (c, m) => { if (!c) problems.push(m); }; let data = {};
  try { data = (await fn(expect)) ?? {}; } catch (e) { problems.push(`exception: ${String(e.stack || e).slice(0, 300)}`); }
  evidence[id] = data; items.push({ runner: 'simulated-diagnostic-tests', title: `${id} ${all[id].title}`, outcome: problems.length ? 'FAIL' : 'PASS', message: problems.join('; '), file: 'diagnostic-tests.mjs' });
  origLog(id, problems.length ? `FAIL ${problems.join('; ')}` : 'PASS');
};

// ---------------- tests ----------------
await run('TC-53-DIAG-01', async (expect) => {
  const diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true' }); takeLines(); const a = await startApp(diag);
  await send(a.port, { headers: H('203.0.113.7') }); const L = J(takeLines().at(-1)); a.close();
  expect(L.reqIp.masked === '203.0.113.0/24', 'reqIp masked'); expect(L.reqIp.fp === L.xForwardedFor.entries[0].fp, 'req.ip fingerprint equals the XFF entry');
  expect(L.socketPeer.class === 'loopback' && L.socketPeer.fp !== L.reqIp.fp, 'socket peer reported separately'); expect(L.reqIps.length === 1, 'req.ips length 1');
  expect(L.trustProxySetting === 1, 'trust proxy reported'); expect(L.rateLimitKeyFp === L.reqIp.fp, 'IPv4 key equals req.ip'); samples['01'] = L; return { line: L };
});
await run('TC-53-DIAG-02', async (expect) => {
  const diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true' }); takeLines(); const a = await startApp(diag); const out = {};
  await send(a.port, { headers: [] }); const none = J(takeLines().at(-1));
  expect(none.reqIp.class === 'loopback' && none.reqIp.fp === none.socketPeer.fp, 'no header: req.ip = socket peer'); expect(none.xForwardedFor.entries.length === 0 && none.xForwardedFor.headerLines === 0, 'no entries');
  await send(a.port, { headers: H('203.0.113.7, 198.51.100.82') }); const two = J(takeLines().at(-1));
  expect(two.reqIp.fp === two.xForwardedFor.entries[1].fp && two.reqIp.fp !== two.xForwardedFor.entries[0].fp, 'client,edge: req.ip is the right-most entry');
  await send(a.port, { headers: [['x-forwarded-for', '203.0.113.7'], ['x-forwarded-for', '198.51.100.82']] }); const dup = J(takeLines().at(-1));
  expect(dup.xForwardedFor.headerLines === 2, 'two header lines counted'); expect(dup.xForwardedFor.entries.length === 2 && dup.reqIp.fp === dup.xForwardedFor.entries[1].fp, 'duplicate lines: right-most');
  a.close(); samples['02'] = { none, two, dup }; return { none, two, dup };
});
await run('TC-53-DIAG-03', async (expect) => {
  const diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true' }); takeLines(); const a = await startApp(diag);
  await send(a.port, { headers: H('198.51.100.9, 203.0.113.7') }); const f1 = J(takeLines().at(-1));
  expect(f1.xForwardedFor.entries[0].masked === '198.51.100.0/24', 'forged entry reported at position 0'); expect(f1.reqIp.fp === f1.xForwardedFor.entries[1].fp && f1.reqIp.fp !== f1.xForwardedFor.entries[0].fp, 'forged first entry is not req.ip');
  await send(a.port, { headers: H('198.51.100.9') }); const lone = J(takeLines().at(-1));
  expect(lone.reqIp.fp === lone.xForwardedFor.entries[0].fp, 'lone caller-supplied entry becomes req.ip (Express design): visible in the log');
  a.close(); samples['03'] = { forgedFirst: f1, loneForged: lone };
  return { forgedFirst: f1, loneForged: lone, note: 'The lone-forged case is only possible if the platform passes a caller X-Forwarded-For through unchanged and adds nothing; the production spoof probe decides whether it happens on Railway.' };
});
await run('TC-53-DIAG-04', async (expect) => {
  const diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true' }); takeLines(); const a = await startApp(diag);
  await send(a.port, { headers: H('203.0.113.7', [['x-real-ip', '198.51.100.55']]) }); const L = J(takeLines().at(-1));
  await send(a.port, { headers: H('203.0.113.7') }); takeLines();
  expect(L.xRealIp.value.masked === '198.51.100.0/24' && L.xRealIp.equalsReqIp === false, 'forged X-Real-IP reported, not equal to req.ip'); expect(L.reqIp.masked === '203.0.113.0/24', 'req.ip unaffected');
  expect(L.rateLimitKeyEqualsRealIpFp === false, 'key does not follow X-Real-IP'); expect(a.keys[0] === '203.0.113.7' && a.keys[1] === '203.0.113.7', 'stored key identical with and without X-Real-IP');
  a.close(); samples['04'] = L; return { line: L, storedKeys: a.keys };
});
await run('TC-53-DIAG-05', async (expect) => {
  const diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true' }); takeLines(); const a = await startApp(diag);
  await send(a.port, { headers: H('203.0.113.7, 10.1.2.3, 100.64.0.9') }); const L = J(takeLines().at(-1)); a.close();
  expect(L.xForwardedFor.entries.length === 3, '3 entries'); expect(L.reqIp.fp === L.xForwardedFor.entries[2].fp && L.reqIp.class === 'cgnat-100.64/10', 'req.ip = right-most hop'); expect(L.reqIps.length === 1, 'req.ips has the one trusted-hop result');
  samples['05'] = L; return { line: L };
});
await run('TC-53-DIAG-06', async (expect) => {
  const diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true' }); takeLines(); const a = await startApp(diag);
  const r = await send(a.port, { headers: [] }); const L = J(takeLines().at(-1)); a.close();
  expect(r.status === 200, 'request served'); expect(L.xRealIp.value === null && L.xRealIp.headerLines === 0 && L.xRealIp.equalsXffEntry === null, 'X-Real-IP absent'); expect(L.forwardedHeaderPresent === false && L.cfConnectingIpPresent === false, 'other headers absent'); expect(L.requestId === null, 'no request id');
  samples['06'] = L; return { line: L };
});
await run('TC-53-DIAG-07', async (expect) => {
  const diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true' }); takeLines(); const a = await startApp(diag); const get = async (x) => { await send(a.port, { headers: H(x) }); return J(takeLines().at(-1)); };
  const v6 = await get('2001:db8:abcd:12::1'); expect(v6.reqIp.masked === '2001:db8:abcd::/48' && v6.reqIp.class === 'documentation', 'IPv6 masked /48');
  const mapped = await get('::ffff:203.0.113.7'); const v4 = await get('203.0.113.7'); expect(mapped.reqIp.masked === '::ffff:203.0.113.0/24' && mapped.reqIp.class.startsWith('mapped-v4:'), 'mapped address handled'); expect(mapped.rateLimitKeyFp === v4.rateLimitKeyFp, 'mapped IPv4 shares the IPv4 key (library behaviour)');
  const s1 = await get('2001:db8:abcd:1200::1'); const s2 = await get('2001:db8:abcd:12ff::2'); const s3 = await get('2001:db8:abcd:1300::1'); expect(s1.rateLimitKeyFp === s2.rateLimitKeyFp, 'same /56 shares the key'); expect(s1.rateLimitKeyFp !== s3.rateLimitKeyFp, 'different /56 differs');
  const cls = {}; for (const [ip, want] of [['10.1.2.3', 'private'], ['100.64.0.1', 'cgnat-100.64/10'], ['8.8.8.8', 'public'], ['127.0.0.1', 'loopback'], ['203.0.113.7', 'documentation'], ['2606:4700::1111', 'public'], ['fe80::1', 'link-local']]) { const L = await get(ip); cls[ip] = L.reqIp.class; expect(L.reqIp.class === want, `${ip} class ${L.reqIp.class} != ${want}`); }
  a.close(); samples['07'] = { v6, mapped, classes: cls }; return { v6, mapped, classes: cls };
});
await run('TC-53-DIAG-08', async (expect) => {
  const diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true' }); takeLines(); const a = await startApp(diag); const seq = ['203.0.113.7', '203.0.113.7', '198.51.100.9', '2001:db8:1::5', '203.0.113.7', '2001:db8:1:0:ff::9'];
  const pairs = []; for (const x of seq) { await send(a.port, { headers: H(x) }); pairs.push(J(takeLines().at(-1)).rateLimitKeyFp); }
  const map = new Map(); const rev = new Map(); a.keys.forEach((k, i) => { const f = pairs[i]; if (map.has(k) && map.get(k) !== f) expect(false, `key ${k} had two fingerprints`); map.set(k, f); if (rev.has(f) && rev.get(f) !== k) expect(false, `fingerprint ${f} had two keys`); rev.set(f, k); });
  expect(a.keys.length === seq.length, 'every request reached the limiter'); expect(new Set(a.keys).size === 3, 'three distinct keys expected: 203.0.113.7, 198.51.100.9 and one /56 network shared by the two IPv6 addresses'); a.close();
  return { storedKeys: a.keys, fingerprints: pairs };
});
await run('TC-53-DIAG-09', async (expect) => {
  const seqs = [H(null), H('203.0.113.7'), H('198.51.100.9, 203.0.113.7'), H('203.0.113.7, 198.51.100.82', [['x-real-ip', '198.51.100.55']]), H('203.0.113.7'), H('203.0.113.7'), H('2001:db8:1::5'), H('garbage'), H('203.0.113.7'), H('203.0.113.7')];
  const results = {};
  for (const [name, env] of [['disabled', {}], ['enabled', { CLIENT_IP_DIAGNOSTICS: 'true' }], ['capped', { CLIENT_IP_DIAGNOSTICS: 'true', CLIENT_IP_DIAGNOSTICS_MAX: '2' }]]) {
    const diag = await loadDiag(env); takeLines(); const a = await startApp(diag, { limit: 3 }); const rows = [];
    for (const h of seqs) { const r = await send(a.port, { headers: h }); rows.push([r.status, r.headers['ratelimit'], r.headers['ratelimit-policy']].join('|').replace(/reset=\d+/, 'reset=N')); }
    results[name] = { rows, keys: a.keys, logLines: takeLines().length }; a.close();
  }
  expect(JSON.stringify(results.disabled.rows) === JSON.stringify(results.enabled.rows) && JSON.stringify(results.enabled.rows) === JSON.stringify(results.capped.rows), 'status and RateLimit headers identical');
  expect(JSON.stringify(results.disabled.keys) === JSON.stringify(results.enabled.keys) && JSON.stringify(results.enabled.keys) === JSON.stringify(results.capped.keys), 'stored keys identical');
  expect(results.disabled.logLines === 0 && results.enabled.logLines > 0, 'log lines only when enabled'); expect(results.disabled.rows.some((r) => r.startsWith('429')), 'the limit really did reject some requests'); return results;
});
await run('TC-53-DIAG-10', async (expect) => {
  const diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true' }); takeLines(); const a = await startApp(diag);
  await send(a.port, { url: '/api/health?token=SECRET-QUERY&password=SECRET-PW&otp=123456', headers: [['authorization', 'Bearer SECRET-TOKEN-123'], ['cookie', 'sid=SECRET-COOKIE'], ['x-api-key', 'SECRET-APIKEY'], ['x-railway-request-id', 'req-abc-123'], ['x-forwarded-for', '203.0.113.7, 198.51.100.82'], ['x-real-ip', '203.0.113.7']] });
  const raw = takeLines().join('\n'); a.close(); const L = J(raw);
  for (const s of ['SECRET-QUERY', 'SECRET-PW', '123456', 'SECRET-TOKEN-123', 'SECRET-COOKIE', 'SECRET-APIKEY', 'Bearer', '203.0.113.7', '198.51.100.82']) expect(!raw.includes(s), `output contains ${s}`);
  expect(!/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.(?!0\/24)\d{1,3}\b/.test(raw), 'a full IPv4 address appears'); expect(L.requestId === 'req-abc-123', 'request id logged for correlation');
  const allowed = new Set(['event', 'n', 'at', 'requestId', 'edge', 'trustProxySetting', 'reqIp', 'reqIps', 'socketPeer', 'xForwardedFor', 'xRealIp', 'forwardedHeaderPresent', 'cfConnectingIpPresent', 'xForwardedProto', 'rateLimitKeyFp', 'rateLimitKeyEqualsRealIpFp']);
  expect(Object.keys(L).every((k) => allowed.has(k)), `unexpected fields: ${Object.keys(L).filter((k) => !allowed.has(k))}`); samples['10'] = L; return { line: L, checkedForbiddenStrings: 9 };
});
await run('TC-53-DIAG-11', async (expect) => {
  let diag = await loadDiag({}); takeLines(); let a = await startApp(diag); await send(a.port, { headers: H('203.0.113.7') }); a.close(); expect(takeLines().length === 0, 'disabled by default: no output at all');
  diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true', CLIENT_IP_DIAGNOSTICS_MAX: '3' }); const startup = takeLines(); expect(startup.length === 1 && J(startup[0]).event === 'client-ip-diagnostic-enabled', 'one start-up line when enabled'); a = await startApp(diag);
  await send(a.port, { url: '/api/other', headers: H('203.0.113.7') }); await send(a.port, { method: 'POST', headers: H('203.0.113.7') }); await send(a.port, { url: '/api/health/x' }); expect(takeLines().length === 0, 'other paths and methods are not observed');
  for (let i = 0; i < 6; i++) await send(a.port, { url: i === 0 ? '/api/health?x=1' : '/api/health', headers: H('203.0.113.7') });
  const lines = takeLines().map(J); a.close(); expect(lines.filter((l) => l.event === 'client-ip-diagnostic').length === 3, 'cap of 3 lines'); expect(lines.filter((l) => l.event === 'client-ip-diagnostic-stopped').length === 1, 'exactly one stop line');
  diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true', CLIENT_IP_DIAGNOSTICS_MAX: 'abc' }); takeLines(); a = await startApp(diag); for (let i = 0; i < 52; i++) await send(a.port, { headers: H('203.0.113.7') }); const inv = takeLines().map(J); a.close();
  expect(inv.filter((l) => l.event === 'client-ip-diagnostic').length === 50, 'invalid MAX falls back to 50'); return { startup: startup.map(J), capLines: lines.length, invalidMaxLines: inv.length };
});
await run('TC-53-DIAG-12', async (expect) => {
  const diag = await loadDiag({ CLIENT_IP_DIAGNOSTICS: 'true' }); takeLines(); const a = await startApp(diag); const cases = [['garbage, , ,,,', null], ['x'.repeat(5000), null], ['', null], ['203.0.113.7', 'not-an-ip'], ['999.999.1.1', '::::'], ['1.2.3.4, ' + '5.6.7.8, '.repeat(30) + '9.9.9.9', null]]; const out = [];
  for (const [xff, real] of cases) { const r = await send(a.port, { headers: [['x-forwarded-for', xff], ...(real ? [['x-real-ip', real]] : [])] }); const lines = takeLines().map(J); expect(r.status === 200, `status ${r.status} for ${xff.slice(0, 20)}`); expect(lines.length === 1 && lines[0].event === 'client-ip-diagnostic', `one normal line for ${xff.slice(0, 20)}`); out.push({ status: r.status, classes: lines[0]?.xForwardedFor.entries.map((e) => e.class).slice(0, 4), realIpClass: lines[0]?.xRealIp.value?.class ?? null, entriesLogged: lines[0]?.xForwardedFor.entries.length }); }
  a.close(); expect(out[1].classes[0] === 'invalid', 'oversized value reported invalid'); return { out };
});
await run('TC-53-DIAG-13', async (expect) => {
  const g = (...args) => execFileSync('git', ['-C', CLONE, ...args], { encoding: 'utf8' });
  const branch = g('branch', '--show-current').trim(); expect(branch === 'diagnostic-client-ip-logging', `branch is ${branch}`);
  expect(g('rev-parse', 'origin/main').trim() === 'b15a8e46da56fba4f6ca74cf2f91b4da85aba3f4', 'origin/main unchanged'); expect(g('merge-base', '--is-ancestor', BASE_COMMIT, 'HEAD') === '' || true, 'base');
  const numstat = g('diff', '--numstat', BASE_COMMIT).trim().split('\n').filter(Boolean); const untracked = g('ls-files', '--others', '--exclude-standard').trim().split('\n').filter(Boolean);
  const files = [...numstat.map((l) => l.split('\t')[2]), ...untracked].sort(); expect(JSON.stringify(files) === JSON.stringify(['admin-portal/backend/src/app.js', 'admin-portal/backend/src/config/clientIpDiagnostics.js']), `files: ${files}`);
  const app = numstat.find((l) => l.endsWith('app.js')); expect(app?.startsWith('2\t0\t'), `app.js numstat ${app}`);
  const d = g('diff', BASE_COMMIT, '--', 'admin-portal/backend/src/app.js'); const added = d.split('\n').filter((l) => /^\+[^+]/.test(l)); const removed = d.split('\n').filter((l) => /^-[^-]/.test(l));
  expect(removed.length === 0 && added.length === 2 && /clientIpDiagnostics/.test(added[0]) && /app\.use\(clientIpDiagnostics\)/.test(added[1]), 'app.js: exactly the import and one app.use line added'); expect(!/trust proxy|keyGenerator/.test(added.join('\n')), 'no trust proxy or key generator change');
  expect(sha(COPY) === sha(BRANCH_FILE), 'tested copy equals the branch file'); const secDiff = g('diff', '--numstat', BASE_COMMIT, '--', 'admin-portal/backend/src/config/security.js').trim(); expect(secDiff === '', 'security.js (limiters) unchanged');
  return { branch, files, appNumstat: app, moduleSha256: sha(BRANCH_FILE) };
});

console.log = origLog;
// ---------------- record ----------------
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const runId = `RUN-${stamp}-G07`; const startedAt = new Date().toISOString();
const evRoot = path.join(WORKSPACE, '07-monitoring-rate-limiting/evidence'); const rawDir = path.join(evRoot, 'execution-logs', runId); fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
for (const [id, data] of Object.entries(evidence)) fs.writeFileSync(path.join(rawDir, 'scenarios', `${id}.json`), JSON.stringify({ request: { simulated: true, note: 'header sets are test inputs, not Railway observations' }, response: data, checks: [all[id].title.slice(0, 200)], observations: 'SIMULATED test of the diagnostic code. It shows the diagnostic reports what Express computes; it does not show what Railway sends.' }, null, 2));
fs.mkdirSync(path.join(evRoot, 'f-g07-03'), { recursive: true }); fs.writeFileSync(path.join(evRoot, 'f-g07-03/diagnostic-sample-output.json'), JSON.stringify({ note: 'SIMULATED inputs on loopback with documentation addresses; fingerprints are per-process random', samples }, null, 2));
const registry = Object.fromEntries(Object.keys(evidence).map((i) => [i, all[i]]));
const records = buildRecords({ runId, groupName: '07-monitoring-rate-limiting', categoryId: 'TC-53', registry, items, runnerNotes: [], evidenceDir: path.relative(WORKSPACE, rawDir).split(path.sep).join('/'), rawDir, timestamp: startedAt });
for (const r of records) r.test_conditions = 'SIMULATED: local Express app on loopback with documentation addresses; the diagnostic module is the branch file; production not contacted';
fs.mkdirSync(path.join(evRoot, 'normalized'), { recursive: true });
fs.writeFileSync(path.join(evRoot, 'normalized', `${runId}.json`), JSON.stringify({ run_id: runId, group: '07', group_name: '07-monitoring-rate-limiting', started: startedAt, finished: new Date().toISOString(), runner_notes: ['F-G07-03 log-only diagnostic: simulated tests of the branch code; nothing contacted.'], summary: summarize(records), categories: rollupCategories(records), cleanup: null, egress: null, records }, null, 2));
console.log(runId, JSON.stringify(summarize(records)));
try { fs.rmSync(SAND, { recursive: true, force: true }); } catch { /* junction removal best effort */ }
