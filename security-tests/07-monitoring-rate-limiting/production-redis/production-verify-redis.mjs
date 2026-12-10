// READ-ONLY production verification of the Redis rate-limit store on the four portals.
// Sends exactly 3 sequential GET /api/health requests per portal (12 in total). No credentials, no token, no body, no retries.
// Usage: node 07-monitoring-rate-limiting/production-redis/production-verify-redis.mjs <outDirRelativeToWorkspace>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '..', '..', process.argv[2] || '08-final-report/ADMIN-REDIS-DEPLOY/production-verification-all-portals');
fs.mkdirSync(OUT, { recursive: true });
const PORTALS = [['admin', 'campuscore-admin-production'], ['student', 'campuscore-student-production'], ['lecturer', 'campuscore-lecturer-production'], ['lab-teacher', 'campuscore-lab-teacher-production']];
const parse = (h) => { const m = {}; for (const part of String(h || '').split(',')) { const [k, v] = part.trim().split('='); if (k) m[k] = v; } return m; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KEEP = ['ratelimit', 'ratelimit-policy', 'ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset', 'retry-after', 'cache-control', 'content-type', 'date', 'server', 'x-railway-edge', 'x-railway-request-id', 'strict-transport-security'];
const all = [];
for (const [name, host] of PORTALS) {
  const url = `https://${host}.up.railway.app/api/health`; const rows = [];
  for (let i = 1; i <= 3; i++) {
    const t0 = new Date().toISOString(); let r, body = '';
    try { r = await fetch(url, { method: 'GET', headers: { accept: 'application/json', 'user-agent': 'campuscore-security-verify/1' }, redirect: 'manual' }); body = await r.text(); }
    catch (e) { rows.push({ n: i, at: t0, error: String(e.message || e) }); continue; }
    const hd = {}; for (const k of KEEP) { const v = r.headers.get(k); if (v != null) hd[k] = v; }
    const rl = parse(hd.ratelimit); const pol = String(hd['ratelimit-policy'] || '');
    rows.push({ n: i, at: t0, status: r.status, headers: hd, limit: Number(rl.limit ?? hd['ratelimit-limit']), remaining: Number(rl.remaining ?? hd['ratelimit-remaining']), reset: Number(rl.reset ?? hd['ratelimit-reset']), policy: pol, bodyBytes: body.length, bodyHead: body.slice(0, 160) });
    await sleep(1500);
  }
  all.push({ portal: name, url, requests: rows });
  fs.writeFileSync(path.join(OUT, `${name}-health-3-requests.json`), JSON.stringify(rows, null, 2));
  await sleep(1000);
}
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ at: new Date().toISOString(), totalRequests: all.reduce((a, p) => a + p.requests.length, 0), portals: all }, null, 2));
for (const p of all) { console.log(`\n${p.portal}  ${p.url}`); for (const r of p.requests) console.log(r.error ? `  ${r.n} ERROR ${r.error}` : `  ${r.n} HTTP ${r.status}  limit=${r.limit} remaining=${r.remaining} reset=${r.reset}s policy=${r.policy}  cache=${r.headers['cache-control'] ?? '-'}  ${r.at}`); }
