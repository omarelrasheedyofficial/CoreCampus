import fs from 'node:fs';
const A = JSON.parse(fs.readFileSync('08-final-report/archive/run-3-before-policy-fix/results.json', 'utf8')).records;
const B = JSON.parse(fs.readFileSync('08-final-report/results.json', 'utf8')).records;
const lastRun = (rs) => [...new Set(rs.filter((r) => /-G01$/.test(r.run_id)).map((r) => r.run_id))].sort().at(-1);
const ra = lastRun(A), rb = lastRun(B);
const pick = (rs, id) => new Map(rs.filter((r) => r.run_id === id).map((r) => [r.scenario_id, r]));
const a = pick(A, ra), b = pick(B, rb);
const tally = (m) => [...m.values()].reduce((t, r) => (t[r.outcome] = (t[r.outcome] || 0) + 1, t), {});
const trans = {}; const newRows = []; const regress = [];
for (const id of [...new Set([...a.keys(), ...b.keys()])].sort()) {
  const x = a.get(id)?.outcome ?? '(new)', y = b.get(id)?.outcome ?? '(absent)';
  trans[`${x} -> ${y}`] = (trans[`${x} -> ${y}`] || 0) + 1;
  if (x === 'PASS' && y !== 'PASS') regress.push(id);
  if (x === '(new)') newRows.push({ id, y });
}
const blocked = [...b.values()].filter((r) => r.outcome === 'BLOCKED').map((r) => r.scenario_id);
let md = `# Group 01: before vs after FIX-01/02/03\n\n- Before: \`${ra}\` (archived in 08-final-report/archive/run-3-before-policy-fix/)\n- After: \`${rb}\`\n\n| | PASS | FAIL | BLOCKED | SKIPPED |\n|---|---|---|---|---|\n`;
for (const [n, m] of [['Before', a], ['After', b]]) { const t = tally(m); md += `| ${n} | ${t.PASS || 0} | ${t.FAIL || 0} | ${t.BLOCKED || 0} | ${t.SKIPPED || 0} |\n`; }
md += `\n## Transitions\n${Object.entries(trans).sort().map(([k, v]) => `- ${k}: ${v}`).join('\n')}\n\n## Regressions (PASS before, not PASS now)\n${regress.length ? regress.join(', ') : 'none'}\n\n## New scenarios\n${newRows.map((r) => `- ${r.id}: ${r.y}`).join('\n')}\n\n## Remaining BLOCKED\n${blocked.map((id) => `- ${id}: ${(b.get(id).observations?.reason ?? b.get(id).observations ?? b.get(id).actual ?? '').toString().slice(0, 230).replace(/\s+/g, ' ')}`).join('\n')}\n`;
fs.writeFileSync('08-final-report/01-group-reports/comparison-group01-before-after-fixes.md', md); console.log(md);
