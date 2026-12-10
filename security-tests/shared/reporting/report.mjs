// Builds results.json / results.csv / report.html ONLY from normalized records of actual executions.
// Coverage comes from coverage-matrix.csv (planning state) overlaid with real results; absent results stay NOT RUN.
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE, GROUPS } from '../config/paths.mjs';
import { redact } from '../helpers/redact.mjs';
import { summarize, OUTCOMES, rollupCategories } from './normalize.mjs';

const outDir = path.join(WORKSPACE, '08-final-report');
fs.mkdirSync(outDir, { recursive: true });

const runs = [];
for (const name of Object.values(GROUPS)) {
  const dir = path.join(WORKSPACE, name, 'evidence', 'normalized');
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    try { runs.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { /* unreadable run file is reported below */ runs.push({ run_id: f, corrupt: true, records: [] }); }
  }
}
// Invalid-run manifest: flagged records stay in every output but never decide the latest status.
const manifestPath = path.join(outDir, 'invalid-run-records.json');
const excl = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')).exclusions : [];
const isExcluded = (r) => excl.some((e) => e.run_id === r.run_id && e.scenario_ids.includes(r.scenario_id));
const records = runs.flatMap((r) => r.records).map((r) => (isExcluded(r) ? { ...r, excluded_from_latest: true } : r));
const corrupt = runs.filter((r) => r.corrupt).map((r) => r.run_id);

// Latest run per scenario drives the summary; every run stays in results.json (failed runs are never overwritten).
const latest = new Map();
for (const r of records.filter((x) => !x.excluded_from_latest)) {
  const prev = latest.get(r.scenario_id);
  if (!prev || r.timestamp >= prev.timestamp) latest.set(r.scenario_id, r);
}
// Records whose scenario ID is not in the registry (e.g. an early run with a parsing defect) stay in results.json but do not count.
const latestRecords = [...latest.values()].filter((r) => !String(r.scenario_id).startsWith('UNREGISTERED:'));

// Coverage matrix overlay (35 categories). INFRA records are excluded: they are not security categories.
const matrixLines = fs.readFileSync(path.join(WORKSPACE, 'coverage-matrix.csv'), 'utf8').trim().split(/\r?\n/);
const header = matrixLines[0].split(',');
const matrix = matrixLines.slice(1).map((l) => {
  const c = l.split(',');
  return Object.fromEntries(header.map((h, i) => [h, c[i]]));
}).map((row) => {
  const hits = latestRecords.filter((r) => r.category_id === row.category_id);
  return { ...row, status: hits.length ? (rollupCategories(hits)[row.category_id]?.status ?? 'NOT RUN') : 'NOT RUN', ...(hits.length ? (({ subtests, PASS, FAIL, BLOCKED, SKIPPED, controls }) => ({ subtests, PASS, FAIL, BLOCKED, SKIPPED, controls }))(rollupCategories(hits)[row.category_id] ?? {}) : {}), scenarios_executed: hits.length };
});
const generatedAt = new Date().toISOString();
const doc = {
  generated_at: generatedAt,
  label: records.length ? 'Generated from actual executions' : 'EMPTY TEMPLATE: no executions recorded',
  note: 'INFRA records validate tooling only; they are not evidence of CampusCore security control effectiveness.',
  corrupt_run_files: corrupt,
  summary_latest_per_scenario: summarize(latestRecords),
  categories_not_run: matrix.filter((m) => m.status === 'NOT RUN').length,
  categories_total: matrix.length,
  coverage: matrix,
  runs: runs.map((r) => ({ run_id: r.run_id, group: r.group, summary: r.summary, runner_notes: r.runner_notes })),
  records,
};
fs.writeFileSync(path.join(outDir, 'results.json'), redact(JSON.stringify(doc, null, 2)));

const cols = ['run_id', 'category_id', 'scenario_id', 'timestamp', 'portal', 'role', 'environment', 'method', 'endpoint', 'test_conditions', 'expected', 'actual', 'http_status', 'assertion_result', 'outcome', 'evidence_type', 'evidence_ref', 'source_location'];
const esc = (v) => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
fs.writeFileSync(path.join(outDir, 'results.csv'), [cols.join(','), ...records.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n');

const h = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const color = { PASS: '#1a7f37', FAIL: '#cf222e', BLOCKED: '#9a6700', SKIPPED: '#57606a', 'NOT RUN': '#57606a', PARTIAL: '#9a6700', 'NOT APPLICABLE': '#57606a' };
const badge = (s) => `<b style="color:${color[s] ?? '#000'}">${h(s)}</b>`;
const sum = doc.summary_latest_per_scenario;
const html = `<!doctype html><meta charset="utf-8"><title>CampusCore Security Test Report</title>
<style>body{font:14px system-ui;margin:2rem;color:#1f2328}table{border-collapse:collapse;width:100%;margin:1rem 0}td,th{border:1px solid #d0d7de;padding:4px 8px;text-align:left;vertical-align:top}th{background:#f6f8fa}.warn{background:#fff8c5;padding:8px;border:1px solid #d4a72c}</style>
<h1>CampusCore Automated Security Testing: Report</h1>
<p>Generated ${h(generatedAt)}. ${h(doc.label)}.</p>
<p class="warn">${h(doc.note)} Unexecuted categories are NOT RUN, never PASS.</p>
<h2>Execution summary (latest run per scenario)</h2>
<p>${OUTCOMES.map((o) => `${badge(o)}: ${sum[o] ?? 0}`).join(' &nbsp; ')}</p>
<h2>Coverage (35 categories): ${doc.categories_not_run} of ${doc.categories_total} NOT RUN</h2>
<table><tr><th>Category</th><th>Group</th><th>Title</th><th>Status</th></tr>${matrix.map((m) => `<tr><td>${h(m.category_id)}</td><td>${h(m.group)}</td><td>${h(m.title)}</td><td>${badge(m.status)}</td></tr>`).join('')}</table>
<h2>Per-portal results (latest run per scenario, controls excluded)</h2>
${(() => { const rows = latestRecords.filter((x) => /^TC-/.test(x.category_id) && !/-C\d+$/.test(x.scenario_id)); const ports = [...new Set(rows.map((x) => x.portal))]; const cats = [...new Set(rows.map((x) => x.category_id))].sort(); if (!rows.length) return '<p>No live-group executions recorded.</p>'; return `<table><tr><th>Category</th>${ports.map((p) => `<th>${h(p)}</th>`).join('')}</tr>${cats.map((c) => `<tr><td>${h(c)}</td>${ports.map((p) => { const hit = rows.filter((x) => x.category_id === c && x.portal === p); const s = summarize(hit); return `<td>${hit.length ? ['PASS', 'FAIL', 'BLOCKED', 'SKIPPED'].filter((k) => s[k]).map((k) => `${badge(k)} ${s[k]}`).join(' ') : '-'}</td>`; }).join('')}</tr>`).join('')}</table>`; })()}
<h2>Preflight</h2>
<table><tr><th>ID</th><th>Outcome</th><th>Detail</th></tr>${latestRecords.filter((x) => x.category_id === 'PREFLIGHT').map((x) => `<tr><td>${h(x.scenario_id)}</td><td>${badge(x.outcome)}</td><td>${h(x.actual)}</td></tr>`).join('') || '<tr><td colspan="3">none</td></tr>'}</table>
<h2>Failures and candidate findings</h2>
<table><tr><th>Scenario</th><th>Expected</th><th>Actual / observation</th></tr>${latestRecords.filter((x) => x.outcome === 'FAIL').map((x) => `<tr><td>${h(x.scenario_id)}</td><td>${h(x.expected)}</td><td>${h(x.observations || x.actual)}</td></tr>`).join('') || '<tr><td colspan="3">none</td></tr>'}</table><h2>All execution records</h2>
<table><tr><th>Run</th><th>Category</th><th>Scenario</th><th>Outcome</th><th>Environment</th><th>Expected</th><th>Actual</th><th>Evidence</th></tr>
${records.map((r) => `<tr><td>${h(r.run_id)}</td><td>${h(r.category_id)}</td><td>${h(r.scenario_id)}</td><td>${badge(r.outcome)}</td><td>${h(r.environment)}</td><td>${h(r.expected)}</td><td>${h(r.actual)}</td><td>${h(r.evidence_ref)}</td></tr>`).join('') || '<tr><td colspan="8">No executions recorded.</td></tr>'}</table>`;
fs.writeFileSync(path.join(outDir, 'report.html'), redact(html));
console.log(`report: ${path.relative(WORKSPACE, outDir)}/results.json, results.csv, report.html (${records.length} records, ${corrupt.length} corrupt run files)`);


