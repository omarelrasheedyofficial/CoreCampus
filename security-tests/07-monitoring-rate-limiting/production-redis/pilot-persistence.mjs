// Persistence check for one portal: node pilot-persistence.mjs <admin|student|lecturer|lab-teacher> <before|after>. Phase "before": exactly 3 sequential GET /api/health. Phase "after": exactly 1. One portal only. No credentials, no body, no retries.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const portal = process.argv[2]; if (!['admin','student','lecturer','lab-teacher'].includes(portal)) throw new Error('portal'); 
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '..', '..', '08-final-report/ADMIN-REDIS-DEPLOY/pilot-persistence-' + portal); fs.mkdirSync(OUT, { recursive: true });
const phase = process.argv[3]; const count = phase === 'before' ? 3 : phase === 'after' ? 1 : 0; if (!count) throw new Error('phase must be before|after');
const url = `https://campuscore-${portal}-production.up.railway.app/api/health`;
const KEEP = ['ratelimit', 'ratelimit-policy', 'retry-after', 'date', 'x-railway-request-id', 'x-railway-edge'];
const rows = [];
for (let i = 1; i <= count; i++) {
  const at = new Date().toISOString();
  try { const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'campuscore-security-verify/1' }, redirect: 'manual' }); const t = await r.text(); const h = {}; for (const k of KEEP) { const v = r.headers.get(k); if (v != null) h[k] = v; } rows.push({ n: i, at, status: r.status, headers: h, bodyHead: t.slice(0, 120) }); }
  catch (e) { rows.push({ n: i, at, error: String(e.message || e) }); }
  if (i < count) await new Promise((r) => setTimeout(r, 1500));
}
fs.writeFileSync(path.join(OUT, `${phase}.json`), JSON.stringify({ phase, url, rows }, null, 2));
for (const r of rows) console.log(r.error ? `${r.n} ERROR ${r.error}` : `${r.n} ${r.at} HTTP ${r.status} RateLimit: ${r.headers.ratelimit} | ${r.headers['ratelimit-policy']} | req-id ${r.headers['x-railway-request-id']}`);
