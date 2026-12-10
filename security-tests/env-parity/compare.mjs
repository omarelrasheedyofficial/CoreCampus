import fs from 'node:fs';
const old = JSON.parse(fs.readFileSync('08-final-report/archive/run-1-pre-parity/results.json', 'utf8')).records;
const cur = JSON.parse(fs.readFileSync('08-final-report/results.json', 'utf8')).records;
const runs1 = [...new Set(old.filter((r) => /-G01$/.test(r.run_id)).map((r) => r.run_id))].sort();
const first = runs1.at(-1); const lastCur = [...new Set(cur.filter((r) => /-G01$/.test(r.run_id)).map((r) => r.run_id))].sort().at(-1);
const pick = (a, id) => new Map(a.filter((r) => r.run_id === id).map((r) => [r.scenario_id, r]));
const A = pick(old, first), B = pick(cur, lastCur);
const tally = (m) => [...m.values()].reduce((t, r) => (t[r.outcome] = (t[r.outcome] || 0) + 1, t), {});
const rows = []; const trans = {};
for (const id of [...new Set([...A.keys(), ...B.keys()])].sort()) {
  const a = A.get(id)?.outcome ?? '(absent)', b = B.get(id)?.outcome ?? '(absent)';
  const k = `${a} -> ${b}`; trans[k] = (trans[k] || 0) + 1;
  if (a !== b) rows.push({ id, a, b, why: String(typeof (B.get(id)?.observations ?? B.get(id)?.actual) === 'object' ? JSON.stringify(B.get(id)?.observations ?? B.get(id)?.actual) : (B.get(id)?.observations ?? B.get(id)?.actual ?? '')).slice(0, 160).replace(/\s+/g, ' ') });
}
let md = `# Group 01: run 1 (pre-parity) vs retest (post-parity)\n\n- Run 1: \`${first}\` (original results preserved in 08-final-report/archive/run-1-pre-parity/)\n- Retest: \`${lastCur}\`\n\n| | PASS | FAIL | BLOCKED | SKIPPED |\n|---|---|---|---|---|\n`;
for (const [n, m] of [['Run 1', A], ['Retest', B]]) { const t = tally(m); md += `| ${n} | ${t.PASS || 0} | ${t.FAIL || 0} | ${t.BLOCKED || 0} | ${t.SKIPPED || 0} |\n`; }
md += `\n## Transitions\n` + Object.entries(trans).sort().map(([k, v]) => `- ${k}: ${v}`).join('\n') + `\n\n## Scenarios whose outcome changed\n| Scenario | Run 1 | Retest | Retest note |\n|---|---|---|---|\n` + rows.map((r) => `| ${r.id} | ${r.a} | ${r.b} | ${r.why.replace(/\|/g, '/')} |`).join('\n') + '\n';
fs.writeFileSync('08-final-report/01-group-reports/comparison-group01-run1-vs-retest.md', md);
console.log(md.split('\n').slice(0, 24).join('\n'));
const ev = JSON.parse(fs.readFileSync(`01-authentication/evidence/execution-logs/${lastCur}/scenarios/TC-09-STU-03.json`, 'utf8').replace(/^\uFEFF/, ''));
console.log(JSON.stringify(ev.response, null, 1));

