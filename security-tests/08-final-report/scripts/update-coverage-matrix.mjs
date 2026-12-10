// Recomputes the status column of security-tests/coverage-matrix.csv from the latest per-scenario results (results.json). Titles are kept; for TC-52..54 the note is rewritten.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)); const FILE = path.join(HERE, '..', '..', 'coverage-matrix.csv');
const recs = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'results.json'), 'utf8')).records;
const latest = {}; for (const x of recs) { if (x.excluded_from_latest) continue; if (!latest[x.scenario_id] || x.timestamp > latest[x.scenario_id].timestamp) latest[x.scenario_id] = x; }
const cat = {}; for (const x of Object.values(latest)) { if (!/^TC-\d+/.test(x.category_id || x.scenario_id)) continue; const c = (x.category_id && /^TC-/.test(x.category_id) ? x.category_id : x.scenario_id.match(/^TC-\d+/)[0]); (cat[c] ??= []).push(x.outcome); }
const NOTES = {
  'TC-52': 'Unauthorized audit log access (access paths and DB roles PASS; F-G07-02 forged attributed login_failed rows FIXED and retested in the isolated environment on all four portals; production deployed for Admin only)',
  'TC-53': 'API rate limiting (contract, key, upload, Redis-unreachable policy, start-up guard PASS; original F-G07-01 persistence/shared-counter scenarios (in-memory, FAIL) kept as history, latest result BLOCKED; production: health headers, Redis keys, counters and TTL PASS on all four portals, counter persistence across one restart PASS on all four (TC-53-PROD-*-06; Lab Teacher on weaker evidence), but the limiter key is not the client address (FAIL, F-G07-03), the post-restart request on Admin and Student started a fresh counter (BLOCKED, TC-53-PROD-ADM/STU-07), and Railway SHA, replica counts, enforcement after a restart and multi-instance sharing are NOT VERIFIED; Redis isolation BLOCKED; Admin upload N/A)',
  'TC-54': 'Authentication rate limiting (authLimiter, Admin OTP limiter, Supabase throttle PASS; original F-G07-01 persistence/shared scenarios (FAIL, in-memory) kept as history, latest BLOCKED; auth key creation and enforcement in production NOT VERIFIED; recovery-enumeration and provider limits BLOCKED)',
};
const lines = fs.readFileSync(FILE, 'utf8').replace(/\r/g, '').split('\n').filter(Boolean); const out = [lines[0]];
for (const l of lines.slice(1)) {
  const m = /^(TC-\d+),(\d+),(.*),([A-Z ]+)$/.exec(l); if (!m) { out.push(l); continue; }
  const [, id, grp, rawTitle] = m; const title = rawTitle.replace(/^"(.*)"$/, '$1').replace(/""/g, '"'); const o = cat[id]; let status = 'NOT RUN';
  if (o?.length) status = o.includes('FAIL') ? 'FAIL' : o.includes('BLOCKED') ? 'PARTIAL' : o.every((s) => s === 'NOT APPLICABLE') ? 'NOT APPLICABLE' : 'PASS';
  const text = NOTES[id] ?? title; out.push(`${id},${grp},${/[",]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text},${status}`);
}
fs.writeFileSync(FILE, out.join('\n') + '\n'); console.log(out.slice(1).map((l) => l.replace(/,[^,]*(,[A-Z ]+)$/, ' ...$1')).join('\n'));
