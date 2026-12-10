// Normalizes raw Vitest / Playwright JSON into the common result record.
// Rules: never infer PASS from a missing result; keep FAIL; map "[BLOCKED]" skips to BLOCKED.
import fs from 'node:fs';
import path from 'node:path';
import { redact } from '../helpers/redact.mjs';

export const OUTCOMES = ['PASS', 'FAIL', 'BLOCKED', 'SKIPPED', 'NOT APPLICABLE'];
const ID_RE = /^\[?([A-Z]+(?:-[A-Z0-9]+)+)\]?\s/;

function readJson(file) {
  try { return { ok: true, data: JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { return { ok: false, error: e.code || e.message }; }
}

function mapVitest(status, title) {
  if (status === 'passed') return 'PASS';
  if (status === 'failed') return 'FAIL';
  if (/\[BLOCKED\]/i.test(title)) return 'BLOCKED';
  if (/\[NOT APPLICABLE\]/i.test(title)) return 'NOT APPLICABLE';
  return 'SKIPPED'; // skipped / pending / todo
}

function mapPlaywright(status, title) {
  if (status === 'expected') return 'PASS';
  if (status === 'unexpected' || status === 'flaky') return 'FAIL'; // flaky is NOT a clean pass
  if (/\[BLOCKED\]/i.test(title)) return 'BLOCKED';
  if (/\[NOT APPLICABLE\]/i.test(title)) return 'NOT APPLICABLE';
  return 'SKIPPED';
}

export function readVitest(file) {
  const r = readJson(file);
  if (!r.ok) return { items: [], missing: true, reason: `vitest result file unreadable (${r.error})` };
  const items = [];
  for (const tf of r.data.testResults ?? []) {
    for (const a of tf.assertionResults ?? []) {
      // Scenario ID must be at the start of the test's own title (not the describe-prefixed fullName).
      const title = a.title || a.fullName;
      items.push({ runner: 'vitest', title, outcome: mapVitest(a.status, title), message: (a.failureMessages || []).join('\n'), file: tf.name });
    }
    if ((tf.assertionResults ?? []).length === 0 && tf.status === 'failed') {
      items.push({ runner: 'vitest', title: `[suite-error] ${tf.name}`, outcome: 'FAIL', message: tf.message || 'test file failed to load', file: tf.name });
    }
  }
  return { items, missing: false };
}

export function readPlaywright(file) {
  const r = readJson(file);
  if (!r.ok) return { items: [], missing: true, reason: `playwright result file unreadable (${r.error})` };
  const items = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const last = (t.results ?? []).at(-1) ?? {};
        items.push({
          runner: 'playwright', title: spec.title, outcome: mapPlaywright(t.status, spec.title),
          message: last.error?.message || (last.errors ?? []).map((e) => e.message).join('\n') || '',
          file: spec.file, attachments: (last.attachments ?? []).map((a) => a.path).filter(Boolean),
        });
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of r.data.suites ?? []) walk(s);
  for (const e of r.data.errors ?? []) items.push({ runner: 'playwright', title: '[runner-error]', outcome: 'FAIL', message: e.message, file: '' });
  return { items, missing: false };
}

/**
 * buildRecords: merges runner items with the scenario registry and per-scenario evidence files.
 * Any registered scenario with no result becomes BLOCKED (never PASS).
 */
export function buildRecords({ runId, groupName, categoryId, registry, items, runnerNotes = [], evidenceDir, rawDir, timestamp = new Date().toISOString() }) {
  const records = [];
  const seen = new Set();
  const readEvidence = (id) => {
    if (!rawDir) return null;
    try { return JSON.parse(fs.readFileSync(path.join(rawDir, 'scenarios', `${id.replace(/[^A-Za-z0-9._-]/g, '_')}.json`), 'utf8')); } catch { return null; }
  };
  const base = (id, meta) => ({
    run_id: runId, category_id: meta.category ? (meta.category === 'PF' ? 'PREFLIGHT' : meta.category) : categoryId, scenario_id: id, timestamp,
    portal: meta.portal ?? 'N/A', role: meta.role ?? 'N/A', environment: meta.environment ?? 'unspecified',
    method: meta.method ?? 'N/A', endpoint: meta.endpoint ?? 'N/A',
    test_conditions: 'synthetic data only; isolated test project; no production target contacted', http_status: null,
    test_kind: meta.kind ?? 'infrastructure',
    evidence_type: categoryId === 'INFRA' ? 'infrastructure-validation (NOT evidence of CampusCore control effectiveness)' : `${meta.kind ?? 'test'}`,
    source_location: meta.source ?? '', evidence_ref: evidenceDir,
  });
  const enrich = (rec, id) => {
    const ev = readEvidence(id);
    if (!ev) return;
    if (ev.http_status !== undefined) rec.http_status = ev.http_status;
    for (const k of ['preconditions', 'request', 'response', 'observations', 'severity_note', 'source_refs']) if (ev[k] !== undefined) rec[k] = ev[k];
    if (ev.checks?.length) rec.assertions = ev.checks;
    if (ev.expected) rec.expected = ev.expected;
    if (ev.actual) rec.actual = ev.actual;
  };

  for (const it of items) {
    const m = it.title.match(ID_RE);
    const id = m ? m[1] : `UNREGISTERED:${it.title.slice(0, 40)}`;
    const meta = registry[id] ?? {};
    seen.add(id);
    const rec = base(id, meta);
    rec.expected = meta.title ?? it.title;
    rec.actual = redact(it.message ? it.message.slice(0, 600) : it.outcome === 'PASS' ? 'assertions passed' : it.outcome === 'BLOCKED' ? (meta.blocked ? meta.blocked.reason : 'precondition not met (see note)') : 'no assertion executed');
    if (it.outcome === 'BLOCKED' && meta.blocked) rec.requires_to_unblock = meta.blocked.requires;
    rec.assertion_result = it.outcome;
    rec.outcome = it.outcome;
    rec.runner = it.runner;
    rec.source_location = redact(`${meta.source ?? ''} ${it.file ? `[${String(it.file).replace(/\\/g, '/').split('/').slice(-3).join('/')}]` : ''}`.trim());
    enrich(rec, id);
    if (it.outcome === 'FAIL' && it.message) rec.actual = redact(it.message.slice(0, 600));
    if (!registry[id]) rec.note = 'scenario ID not in registry';
    records.push(rec);
  }

  for (const [id, meta] of Object.entries(registry)) {
    if (seen.has(id)) continue;
    const rec = base(id, meta);
    rec.expected = meta.title;
    rec.actual = `No result produced. ${runnerNotes.join(' ')}`.trim();
    rec.assertion_result = 'BLOCKED';
    rec.outcome = 'BLOCKED';
    rec.runner = 'none';
    rec.note = 'missing result is never inferred as PASS';
    records.push(rec);
  }
  return records;
}
export function summarize(records) {
  const s = Object.fromEntries(OUTCOMES.map((o) => [o, 0]));
  for (const r of records) s[r.outcome] = (s[r.outcome] ?? 0) + 1;
  return s;
}


// ---- category roll-up (subtests are never double counted: each scenario ID appears once per run) ----
export function categoryStatus(c) {
  if (c.FAIL || c.controls.FAIL) return 'FAIL';
  if (c.PASS && (c.BLOCKED || c.SKIPPED)) return 'PARTIAL';
  if (c.PASS) return 'PASS';
  if (c.BLOCKED) return 'BLOCKED';
  if (c.SKIPPED) return 'SKIPPED';
  return 'NOT RUN';
}

const isControl = (id) => /-C\d+$/.test(id);

export function rollupCategories(records) {
  const cats = {};
  for (const r of records) {
    if (r.category_id === 'INFRA' || r.category_id === 'PREFLIGHT' || String(r.scenario_id).startsWith('UNREGISTERED:')) continue;
    const c = (cats[r.category_id] ??= { subtests: 0, PASS: 0, FAIL: 0, BLOCKED: 0, SKIPPED: 0, 'NOT APPLICABLE': 0, controls: { PASS: 0, FAIL: 0, BLOCKED: 0, SKIPPED: 0, 'NOT APPLICABLE': 0 } });
    if (isControl(r.scenario_id)) c.controls[r.outcome] += 1;
    else { c.subtests += 1; c[r.outcome] += 1; }
  }
  for (const c of Object.values(cats)) c.status = categoryStatus(c);
  return cats;
}
