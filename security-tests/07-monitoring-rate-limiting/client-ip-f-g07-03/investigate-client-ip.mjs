// F-G07-03 investigation (LOCAL ONLY, no production traffic, no application file touched).
// Uses the real Express 5 and express-rate-limit 8 installed in the Admin backend (same versions as the four portals) to show:
//  A. how req.ip is derived under `trust proxy 1` for different forwarded-header chains (what an unexpected extra proxy hop does);
//  B. whether an attacker can bypass the limiter by sending forged forwarded headers, for the CURRENT setup and for candidate setups,
//     under two models of the edge: it OVERWRITES forwarded headers (what Railway staff say) or it only APPENDS (worst case).
// Edge models are models: they set the headers a front proxy would send. The real Railway headers are NOT observed here.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(HERE, '../../../admin-portal/backend/package.json'));
const express = require('express'); const { rateLimit } = require('express-rate-limit');
const OUT = path.join(HERE, '..', 'evidence', 'f-g07-03'); fs.mkdirSync(OUT, { recursive: true });

// ---- candidate resolver (REFERENCE MODEL ONLY; not application code) ----
// Use the single value of X-Real-IP only when configured, it is exactly one valid IP address, else fall back to Express req.ip.
function candidateKey(req, { header }) {
  if (header) {
    const v = req.get(header);
    if (typeof v === 'string' && net.isIP(v.trim()) && !/[,\s]/.test(v.trim())) return v.trim();
  }
  return req.ip;
}

function makeApp({ trustProxy, keyMode, limit }) {
  const app = express(); app.set('trust proxy', trustProxy);
  const opts = { windowMs: 60000, limit, standardHeaders: false, legacyHeaders: false, validate: false };
  if (keyMode === 'x-real-ip') opts.keyGenerator = (req) => candidateKey(req, { header: 'x-real-ip' });
  else if (keyMode === 'leftmost-xff') opts.keyGenerator = (req) => String(req.headers['x-forwarded-for'] ?? req.ip).split(',')[0].trim();
  app.use(rateLimit(opts));
  app.get('/who', (req, res) => res.json({ ip: req.ip, ips: req.ips }));
  return app;
}
const listen = (app) => new Promise((r) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => r(s)); });
const get = async (port, headers) => { const r = await fetch(`http://127.0.0.1:${port}/who`, { headers }); const t = await r.text(); return { status: r.status, body: r.status === 200 ? JSON.parse(t) : null }; };

const CLIENT = '203.0.113.7';      // documentation address standing for the real client
const EDGE = '198.51.100.82';      // documentation address standing for the edge/infrastructure address seen in the observed keys
const results = { generatedAt: new Date().toISOString(), note: 'Local experiment with documentation addresses (TEST-NET). Edge models, not Railway observations.', A: [], B: [] };

// ---- A. how req.ip is derived ----
{
  const s = await listen(makeApp({ trustProxy: 1, keyMode: 'default', limit: 1000 })); const port = s.address().port;
  const cases = [
    ['no forwarded header (direct / healthcheck-like request)', {}],
    ['XFF = client  (edge overwrites with one address)', { 'x-forwarded-for': CLIENT }],
    ['XFF = client, edge  (one more hop appends its own address)', { 'x-forwarded-for': `${CLIENT}, ${EDGE}` }],
    ['XFF = forged, client  (caller forged, edge appended client)', { 'x-forwarded-for': `9.9.9.9, ${CLIENT}` }],
    ['XFF = forged, client, edge  (caller forged, two appending hops)', { 'x-forwarded-for': `9.9.9.9, ${CLIENT}, ${EDGE}` }],
  ];
  for (const [name, h] of cases) { const r = await get(port, h); results.A.push({ trustProxy: 1, case: name, headers: h, reqIp: r.body.ip, isRealClient: r.body.ip === CLIENT }); }
  s.close();
}

// ---- B. spoofing / bypass matrix ----
const LIMIT = 5; const N = 20;
const strategies = [
  { name: 'S1 current: trust proxy 1, key = req.ip', trustProxy: 1, keyMode: 'default' },
  { name: 'S2 trust proxy = true (all hops)', trustProxy: true, keyMode: 'default' },
  { name: 'S3 trust proxy 2', trustProxy: 2, keyMode: 'default' },
  { name: 'S4 key = leftmost X-Forwarded-For entry', trustProxy: 1, keyMode: 'leftmost-xff' },
  { name: 'S5 candidate: key = X-Real-IP when it is one valid IP, else req.ip', trustProxy: 1, keyMode: 'x-real-ip' },
];
// edge model: given what the attacker sent and the real client address, return the headers the application would receive
const models = {
  'edge OVERWRITES (X-Real-IP = client, XFF = client)': (att) => ({ 'x-real-ip': CLIENT, 'x-forwarded-for': CLIENT }),
  'edge adds a second hop (XFF = client, edge; X-Real-IP = client)': (att) => ({ 'x-real-ip': CLIENT, 'x-forwarded-for': `${CLIENT}, ${EDGE}` }),
  'edge only APPENDS (worst case: attacker values kept, X-Real-IP not replaced)': (att) => ({ 'x-real-ip': att.realIp ?? CLIENT, 'x-forwarded-for': att.xff ? `${att.xff}, ${CLIENT}` : CLIENT }),
};
for (const st of strategies) for (const [mname, model] of Object.entries(models)) {
  // honest client: N requests, no forging
  let s = await listen(makeApp({ ...st, limit: LIMIT })); let port = s.address().port; let honestOk = 0;
  for (let i = 0; i < N; i++) { const r = await get(port, model({})); if (r.status === 200) honestOk++; } s.close();
  // two different real users behind the same edge: does user B get throttled because user A used the budget? (shared-bucket test)
  s = await listen(makeApp({ ...st, limit: LIMIT })); port = s.address().port; let aOk = 0; let bOk = 0;
  const OTHER = '203.0.113.99';
  const modelFor = (client) => { const base = model({}); const swap = (v) => String(v).split(CLIENT).join(client); return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, swap(v)])); };
  for (let i = 0; i < N; i++) { const r = await get(port, modelFor(CLIENT)); if (r.status === 200) aOk++; }
  for (let i = 0; i < 3; i++) { const r = await get(port, modelFor(OTHER)); if (r.status === 200) bOk++; } s.close();
  // attacker rotating forged headers every request
  s = await listen(makeApp({ ...st, limit: LIMIT })); port = s.address().port; let atkOk = 0;
  for (let i = 0; i < N; i++) { const forged = `10.${i}.${i}.${i + 1}`; const att = { xff: forged, realIp: forged }; const sent = { 'x-forwarded-for': forged, 'x-real-ip': forged }; const received = { ...sent, ...model(att) }; const r = await get(port, st.keyMode === 'x-real-ip' || mname.includes('APPENDS') ? received : { ...received }); if (r.status === 200) atkOk++; } s.close();
  results.B.push({ strategy: st.name, edgeModel: mname, limit: LIMIT, requests: N, honestClientServed: honestOk, userA_served: aOk, userB_served_after_A_exhausted: bOk, attackerRotatingForgedHeadersServed: atkOk,
    verdict: { perClientKey: bOk === 3, bypassedByForgedHeaders: atkOk > LIMIT } });
}
fs.writeFileSync(path.join(OUT, 'client-ip-experiment.json'), JSON.stringify(results, null, 2));
console.log('A. req.ip derivation under trust proxy 1'); for (const a of results.A) console.log(`  ${a.isRealClient ? 'client ' : 'OTHER  '} ${a.reqIp.padEnd(15)} <- ${a.case}`);
console.log('\nB. limit 5, 20 requests. perClient = user B still served after user A used the budget; BYPASS = forged headers served more than the limit');
for (const b of results.B) console.log(`  ${b.strategy.slice(0, 66).padEnd(66)} | ${b.edgeModel.slice(0, 34).padEnd(34)} | perClient=${String(b.verdict.perClientKey).padEnd(5)} BYPASS=${b.verdict.bypassedByForgedHeaders}  (attacker served ${b.attackerRotatingForgedHeadersServed}/${N})`);
