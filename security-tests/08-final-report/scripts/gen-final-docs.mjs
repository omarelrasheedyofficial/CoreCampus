// Generates TEST-COVERAGE-SUMMARY.md and ROLE-PERMISSION-MATRIX.md from the ACTUAL data (results.json, the route sources). Nothing here is typed by hand.
// Run: node 08-final-report/scripts/gen-final-docs.mjs     (read-only on the application source)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)); const ROOT = path.resolve(HERE, '..', '..', '..');
const R = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'results.json'), 'utf8')); const recs = R.records ?? R;

// ---- latest record per scenario (same rule as the report) ----
const latest = {}; for (const x of recs) { if (x.excluded_from_latest) continue; const id = x.scenario_id; if (!latest[id] || x.timestamp > latest[id].timestamp) latest[id] = x; }
const L = Object.values(latest); const OUT = ['PASS', 'FAIL', 'BLOCKED', 'SKIPPED', 'NOT APPLICABLE'];
const grp = (x) => (x.run_id.match(/G(\d+)/) || [])[1] ?? '??';
const table = (rows, keyName, keyFn) => { const m = {}; for (const x of rows) { const k = keyFn(x); m[k] ??= Object.fromEntries(OUT.map((o) => [o, 0])); m[k][x.outcome] = (m[k][x.outcome] ?? 0) + 1; }
  const keys = Object.keys(m).sort(); const lines = [`| ${keyName} | Scenarios | PASS | FAIL | BLOCKED | SKIPPED | N/A |`, '|---|---:|---:|---:|---:|---:|---:|'];
  for (const k of keys) { const v = m[k]; lines.push(`| ${k} | ${OUT.reduce((a, o) => a + v[o], 0)} | ${v.PASS} | ${v.FAIL} | ${v.BLOCKED} | ${v.SKIPPED} | ${v['NOT APPLICABLE']} |`); }
  const tot = Object.fromEntries(OUT.map((o) => [o, rows.filter((x) => x.outcome === o).length])); lines.push(`| **Total** | **${rows.length}** | **${tot.PASS}** | **${tot.FAIL}** | **${tot.BLOCKED}** | **${tot.SKIPPED}** | **${tot['NOT APPLICABLE']}** |`); return lines.join('\n'); };

const portalOf = (x) => { const p = x.portal || ''; if (/^Admin/.test(p)) return 'Admin'; if (/^Student/.test(p)) return 'Student'; if (/^Lecturer/.test(p)) return 'Lecturer'; if (/^Lab/.test(p)) return 'Lab Teacher'; if (/production/i.test(p)) return 'All portals (production)'; return 'All portals / database / not portal-specific'; };
const METHOD = (x) => { const e = x.evidence_type || ''; const env = x.environment || '';
  if (/^production/.test(e) || /PRODUCTION/i.test(env) && /production/.test(e)) return 'Production verification (read-only)';
  if (/browser/.test(e)) return 'Browser automation (Playwright)'; if (/source-inspection|unit-source/.test(e)) return 'Static code analysis / source inspection / unit-level';
  if (/catalog|db-level|live-sql|database/.test(e)) return 'Database security testing (catalog and role-scoped SQL)'; if (/infrastructure/.test(e)) return 'Infrastructure validation (not evidence of control effectiveness)';
  if (/preflight/.test(e)) return 'Preflight checks'; if (/blocked/.test(e)) return 'Blocked (not executed)'; return 'Isolated integration testing (real backends, test project)'; };

const nonPass = L.filter((x) => x.outcome !== 'PASS').sort((a, b) => a.scenario_id.localeCompare(b.scenario_id));
const allRuns = {}; for (const x of recs) { allRuns[x.outcome] = (allRuns[x.outcome] ?? 0) + 1; }
const historicalFails = recs.filter((x) => x.outcome === 'FAIL'); const histIds = new Set(historicalFails.map((x) => x.scenario_id));
const fixedAfterFail = [...histIds].filter((id) => latest[id].outcome === 'PASS');

let md = `# Test coverage summary (generated from results.json)\n\nGenerated: ${new Date().toISOString()}. Source: \`08-final-report/results.json\` (${recs.length} execution records, ${L.length} distinct scenarios). **Rule: the latest record per scenario counts; every earlier record, including failures, stays in the run files and in results.json.** Counts below are computed by \`08-final-report/scripts/gen-final-docs.mjs\`, not typed.\n\n`;
md += `## 1. Overall (latest result per scenario)\n\n${table(L, 'All groups', () => 'All')}\n\n`;
const UN = L.filter((x) => String(x.scenario_id).startsWith('UNREGISTERED:')); const unc = Object.fromEntries(OUT.map((o) => [o, UN.filter((x) => x.outcome === o).length]));
const REG = L.filter((x) => !UN.includes(x)); const regc = Object.fromEntries(OUT.map((o) => [o, REG.filter((x) => x.outcome === o).length]));
md += `**Reconciliation with \`results.json\` / \`report.html\`.** The table above counts every latest record (${L.length}). The report summary (\`summary_latest_per_scenario\`) leaves out the ${UN.length} records whose scenario ID is not in the registry (${unc.PASS} PASS: five Group 00 setup checks and one Group 04 source inspection; ${unc.FAIL} FAIL: the historical Group 03 runner-error record, a test-side defect), so it shows ${REG.length} registered scenarios: ${regc.PASS} PASS, ${regc.FAIL} FAIL, ${regc.BLOCKED} BLOCKED, ${regc['NOT APPLICABLE']} N/A. Both views are correct; they differ only by those ${UN.length} records.\n\n`;
md += `## 2. By group\n\n${table(L, 'Group', (x) => 'G' + grp(x))}\n\nGroup 00 is the harness/provisioning validation (infrastructure, not control evidence).\n\n`;
md += `## 3. By portal\n\n${table(L, 'Portal', portalOf)}\n\n`;
md += `## 4. By testing method / evidence class\n\n${table(L, 'Method', METHOD)}\n\nProduction verification is read-only (GET/OPTIONS, catalog reads). Everything else ran against the isolated \`campuscore-test\` Supabase project and loopback backends. Unit-level and source-inspection results are not production verification.\n\n`;
md += `## 5. Every scenario that is not PASS (latest record)\n\n| Scenario | Outcome | Run | Note |\n|---|---|---|---|\n`;
for (const x of nonPass) md += `| ${x.scenario_id} | ${x.outcome} | ${x.run_id} | ${String(x.actual || '').replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, 150)} |\n`;
md += `\n## 6. History kept\n\n- All execution records by outcome: ${Object.entries(allRuns).map(([k, v]) => `${k} ${v}`).join(', ')}.\n- Scenarios that failed at least once: ${histIds.size}; of these ${fixedAfterFail.length} have a later PASS (fixed and retested or a test-side error corrected). The original FAIL records are still present in the run files under each group's \`evidence/execution-logs\` folder and in results.json.\n- A record with the id \`UNREGISTERED:[runner-error]\` (Group 03) is a runner syntax error in a test file that was corrected afterwards (see GROUP-03-REPORT.md section 7); it is kept, not hidden.\n`;
fs.writeFileSync(path.join(HERE, '..', '02-final-assessment', 'TEST-COVERAGE-SUMMARY.md'), md);

// ---- role / permission matrix from the route sources ----
const PORTALS = [['Admin', 'admin-portal'], ['Student', 'student-portal'], ['Lecturer', 'lecturer-portal'], ['Lab Teacher', 'lab-teacher-portal']];
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r/g, '');
const rows = [];
for (const [name, dir] of PORTALS) {
  const be = path.join(ROOT, dir, 'backend', 'src'); const app = read(path.join(be, 'app.js'));
  const imports = {}; for (const m of app.matchAll(/import (\w+) from '(\.\/modules\/[^']+)'/g)) imports[m[1]] = path.join(be, m[2]);
  const mounts = []; for (const m of app.matchAll(/app\.use\('(\/api[^']*)'(?:, ([^)]*?))?, (\w+Routes)\)/g)) mounts.push({ mount: m[1], pre: m[2] ?? '', file: imports[m[3]] });
  for (const mt of mounts) {
    if (!mt.file || !fs.existsSync(mt.file)) continue; const src = read(mt.file); const routerLevel = (/router\.use\(([^;]*)\);/.exec(src) || [])[1] ?? '';
    const roleList = (s) => [...s.matchAll(/ROLES\.(\w+)/g)].map((m) => m[1]); const lvlAuth = /authenticate/.test(routerLevel + mt.pre); const lvlRoles = roleList(routerLevel + mt.pre);
    for (const m of src.matchAll(/router\.(get|post|put|patch|delete)\('([^']*)',([^;]*)\);/g)) {
      const args = m[3]; const roles = [...new Set([...lvlRoles, ...roleList(args)])]; const auth = lvlAuth || /authenticate/.test(args);
      const lim = [...args.matchAll(/(authLimiter|uploadLimiter)/g)].map((x) => x[1]).join(', ');
      rows.push({ portal: name, method: m[1].toUpperCase(), path: (mt.mount + m[2]).replace(/\/+$/, '') || '/', auth, roles: roles.length ? roles.join(', ') : (auth ? 'any authenticated user' : '-'), lim });
    }
  }
}
let rm = `# Role and permission matrix (generated from the route sources)\n\nGenerated: ${new Date().toISOString()} by \`08-final-report/scripts/gen-final-docs.mjs\`, by reading each portal's \`app.js\` and \`*.routes.js\`. It lists which role the route middleware requires (\`requireRole\`) and whether \`authenticate\` is applied. It shows what the code declares; whether the declaration holds at runtime is established by the authorization tests of Groups 01-03 (see TEST-COVERAGE-SUMMARY.md and FINAL-SECURITY-ASSESSMENT.md). Ownership checks inside controllers (IDOR) are not visible here.\n\n`;
rm += `## 1. Roles per portal\n\n| Portal | Role required for its own routes |\n|---|---|\n| Admin Portal | ADMIN |\n| Student Portal | STUDENT |\n| Lecturer Portal | LECTURER |\n| Lab Teacher Portal | LAB_TEACHER |\n\nEach backend serves one role; a token of another role gets 403 on that portal's role-protected routes (verified in Groups 01 and 02).\n\n## 2. Declared routes\n\n`;
for (const [name] of PORTALS) { const r = rows.filter((x) => x.portal === name); rm += `### ${name} Portal (${r.length} routes found)\n\n| Method | Path | Authentication | Role required | Extra limiter |\n|---|---|---|---|---|\n`; for (const x of r) rm += `| ${x.method} | \`${x.path}\` | ${x.auth ? 'yes' : 'no'} | ${x.roles} | ${x.lim || '-'} |\n`; rm += '\n'; }
rm += `Public routes (no \`authenticate\`) are expected to be limited to \`/api/health\` and the authentication helper routes; the health route is defined in \`app.js\` and is not listed above.\n`;
fs.writeFileSync(path.join(HERE, '..', '02-final-assessment', 'ROLE-PERMISSION-MATRIX.md'), rm);
console.log('written', L.length, 'scenarios;', rows.length, 'routes');
