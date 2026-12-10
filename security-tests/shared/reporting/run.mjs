// Orchestrator. Usage:
//   node shared/reporting/run.mjs --group 00|01      (npm run security:setup / security:test -- --group 01)
//   node shared/reporting/run.mjs --all              (runs ONLY approved groups; refuses the rest)
// Runs Vitest and Playwright separately, preserves raw output, normalizes, never infers PASS from missing results.
// Live groups (!= 00): preflight gate -> runners with egress guard -> cleanup of synthetic test data -> normalized run.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { WORKSPACE, GROUPS } from '../config/paths.mjs';
import { redact } from '../helpers/redact.mjs';
import { inspectIsolation } from '../config/guard-cli.mjs';
import { readVitest, readPlaywright, buildRecords, summarize, rollupCategories } from './normalize.mjs';

const args = process.argv.slice(2);
const approved = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'shared/config/approved-groups.json'), 'utf8')).approved;
let requested = [];
// --only ID[,ID...]: targeted retest. Only those scenarios (plus the preflight ids the preflight produced) are executed and recorded under a new run ID;
// the consolidated report keeps the latest record per scenario, so earlier passing results and their run IDs stay in place.
const oi = args.indexOf('--only');
const only = oi >= 0 ? String(args[oi + 1] ?? '').split(',').map((s) => s.trim()).filter(Boolean) : null;
const onlyRe = only ? '(?:' + only.join('|') + ')\\s' : null; // scenario ids contain only [A-Z0-9-]
const gi = args.indexOf('--group');
if (gi >= 0) requested = [String(args[gi + 1] ?? '').padStart(2, '0')];
else if (args.includes('--all')) requested = Object.keys(GROUPS).filter((g) => !['08'].includes(g)).sort();
else { console.error('Specify --group NN or --all'); process.exit(64); }

const toRun = [];
for (const g of requested) {
  if (!GROUPS[g]) { console.error(`Unknown group "${g}"`); process.exit(64); }
  if (!approved.includes(g)) { console.warn(`REFUSED group ${g} (${GROUPS[g]}): not approved. Recorded as NOT RUN.`); continue; }
  const reg = path.join(WORKSPACE, `shared/config/scenarios-${g}.json`);
  if (!fs.existsSync(reg)) { console.warn(`REFUSED group ${g}: no scenario registry (not implemented).`); continue; }
  toRun.push(g);
}
if (toRun.length === 0) { console.error('No approved groups to run.'); process.exit(78); }

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
let worst = 0;

for (const g of toRun) {
  const groupName = GROUPS[g];
  const runId = `RUN-${stamp}-G${g}`;
  const startedAt = new Date().toISOString();
  const evidenceRoot = path.join(WORKSPACE, groupName, 'evidence');
  const rawDir = path.join(evidenceRoot, 'execution-logs', runId);
  fs.mkdirSync(path.join(rawDir, 'scenarios'), { recursive: true });
  const registry = JSON.parse(fs.readFileSync(path.join(WORKSPACE, `shared/config/scenarios-${g}.json`), 'utf8')).scenarios;
  const notes = [];
  const live = g !== '00';
  const items = [];
  let preflightAbort = false;
  let extraEnv = {};

  if (live) {
    // ---- preflight gate (fail closed) ----
    const pre = await import(pathToFileURL(path.join(WORKSPACE, groupName, 'preflight.mjs')).href);
    const results = await pre.preflight();
    fs.writeFileSync(path.join(rawDir, 'preflight.json'), redact(JSON.stringify(results, null, 2)));
    for (const r of results) {
      items.push({ runner: 'preflight', title: `${r.id} ${r.message.slice(0, 0)}preflight`, outcome: r.outcome, message: r.outcome === 'PASS' ? '' : r.message, file: 'preflight.mjs' });
      fs.writeFileSync(path.join(rawDir, 'scenarios', `${r.id}.json`), redact(JSON.stringify({ actual: r.message, observations: r.evidence, checks: [] }, null, 2)));
      console.log(`  preflight ${r.outcome.padEnd(7)} ${r.id} ${r.message.slice(0, 110)}`);
    }
    const failedHard = pre.HARD_REQUIRED.filter((id) => results.find((x) => x.id === id)?.outcome !== 'PASS');
    if (failedHard.length) { preflightAbort = true; notes.push(`Preflight failed (${failedHard.join(', ')}); live tests NOT executed.`); }
    const { loadVerifiedTestConfig } = await import(pathToFileURL(path.join(WORKSPACE, 'shared/launch/servers.mjs')).href);
    if (!preflightAbort) {
      const cfg = loadVerifiedTestConfig();
      extraEnv = {
        NODE_OPTIONS: `--import=${pathToFileURL(path.join(WORKSPACE, 'shared/launch/egress-guard.mjs')).href}`,
        SECURITY_EGRESS_ALLOW: cfg.egressAllow.join(','),
        SECURITY_EGRESS_LOG: path.join(rawDir, 'egress.log'),
      };
    }
  }

  const preIds = new Set(items.filter((i) => i.runner === 'preflight').map((i) => i.title.split(' ')[0]));
  const registryRun = only ? Object.fromEntries(Object.entries(registry).filter(([id]) => only.includes(id) || preIds.has(id))) : registry;
  if (only) notes.push('Targeted retest (--only ' + only.join(',') + '); other scenarios were not executed in this run and keep their earlier results and run IDs.');
  const run = (label, script, scriptArgs, env = {}) => {
    const r = spawnSync(process.execPath, [script, ...scriptArgs], { cwd: WORKSPACE, encoding: 'utf8', env: { ...process.env, ...extraEnv, ...env }, timeout: 1500000, maxBuffer: 64 * 1024 * 1024 });
    fs.writeFileSync(path.join(rawDir, `${label}.stdout.log`), redact(r.stdout || ''));
    fs.writeFileSync(path.join(rawDir, `${label}.stderr.log`), redact(r.stderr || ''));
    fs.writeFileSync(path.join(rawDir, `${label}.exit`), String(r.status ?? `signal:${r.signal ?? r.error?.code}`));
    if (r.status !== 0) notes.push(`${label} exited ${r.status ?? r.signal ?? r.error?.code}.`);
    return r;
  };

  const testsRel = `${groupName}/tests`;
  const vOut = path.join(rawDir, 'vitest.json');
  const pOut = path.join(rawDir, 'playwright.json');
  const testsDir = path.join(WORKSPACE, testsRel);
  const hasFiles = (re) => fs.existsSync(testsDir) && fs.readdirSync(testsDir).some((f) => re.test(f));
  const runnerEnv = { SECURITY_RUN_ID: runId, SECURITY_EVIDENCE_DIR: rawDir, SECURITY_GROUP: g };

  if (!preflightAbort) {
    if (hasFiles(/\.test\.mjs$/)) run('vitest', path.join(WORKSPACE, 'node_modules/vitest/vitest.mjs'), ['run', testsRel, ...(only ? ['-t', onlyRe] : []), '--reporter=json', `--outputFile=${vOut}`], runnerEnv);
    if (hasFiles(/\.pw\.spec\.mjs$/) && (!only || only.some((s) => /-UI-/.test(s)))) run('playwright', path.join(WORKSPACE, 'node_modules/@playwright/test/cli.js'), ['test', '--config', 'playwright.config.mjs', testsRel, ...(only ? ['-g', onlyRe] : []), '--reporter=json'], { ...runnerEnv, PLAYWRIGHT_JSON_OUTPUT_NAME: pOut });
  }

  const v = fs.existsSync(vOut) ? readVitest(vOut) : { items: [], missing: true };
  const p = fs.existsSync(pOut) ? readPlaywright(pOut) : { items: [], missing: true };
  if (!preflightAbort) {
    if (v.missing && hasFiles(/\.test\.mjs$/)) notes.push('vitest produced no result file.');
    if (p.missing && hasFiles(/\.pw\.spec\.mjs$/) && (!only || only.some((s) => /-UI-/.test(s)))) notes.push('playwright produced no result file.');
  }

  let cleanupInfo = null;
  let egressSummary = null;
  if (live) {
    // egress review: any BLOCKED line means something tried to leave the allowlist
    const egLog = path.join(rawDir, 'egress.log');
    const lines = fs.existsSync(egLog) ? fs.readFileSync(egLog, 'utf8').split('\n').filter(Boolean) : [];
    const { loadVerifiedTestConfig: lc } = await import(pathToFileURL(path.join(WORKSPACE, 'shared/launch/servers.mjs')).href);
    const tcfg = lc();
    const label = (h) => (h === tcfg.apiHost ? 'test-project-api-host' : h === tcfg.dbHost ? 'shared-supabase-pooler-host (test project DB user)' : h);
    egressSummary = { allowedHosts: [...new Set(lines.filter((l) => / allowed /.test(l)).map((l) => label(l.split(' allowed ')[1])))], blockedAttempts: lines.filter((l) => / BLOCKED /.test(l)).length };
    fs.writeFileSync(path.join(rawDir, 'egress-summary.json'), JSON.stringify(egressSummary, null, 2));
    fs.writeFileSync(egLog, lines.map((l) => { const [ts, kind, host] = l.split(' '); return `${ts} ${kind} ${host ? label(host.trim()) : ''}`; }).join('\n') + '\n');
    if (egressSummary.blockedAttempts > 0) {
      notes.push(`Egress guard blocked ${egressSummary.blockedAttempts} connection attempt(s); review egress.log.`);
      const pf03 = items.find((i) => i.title.startsWith('PF-03'));
      if (pf03) { pf03.outcome = 'FAIL'; pf03.message = `Guard works, but ${egressSummary.blockedAttempts} unexpected outbound attempt(s) were blocked during the run (see egress.log).`; }
    }
    // cleanup of synthetic data created by this run
    try {
      const cl = await import(pathToFileURL(path.join(WORKSPACE, groupName, 'cleanup.mjs')).href);
      cleanupInfo = await cl.cleanup(startedAt);
    } catch (e) { cleanupInfo = { error: redact(e.message) }; notes.push(`cleanup problem: ${redact(e.message)}`); }
    fs.writeFileSync(path.join(rawDir, 'cleanup.json'), redact(JSON.stringify(cleanupInfo, null, 2)));
  }

  const iso = g === '00' ? inspectIsolation() : null;
  if (iso) fs.writeFileSync(path.join(evidenceRoot, 'isolation-report.json'), redact(JSON.stringify(iso, null, 2)));
  const selected = (i) => !only || i.runner === 'preflight' || only.some((id) => i.title.includes(id + ' '));
  const allItems = [...items, ...v.items.filter(selected), ...p.items.filter(selected)];
  if (iso) allItems.push({ runner: 'inspector', title: 'SETUP-08 isolation inspection', outcome: iso.status === 'VERIFIED' ? 'PASS' : 'BLOCKED', message: iso.status === 'VERIFIED' ? '' : iso.summary, file: 'isolation-report.json' });

  const records = buildRecords({
    runId, groupName, categoryId: g === '00' ? 'INFRA' : `GROUP-${g}`, registry: registryRun, items: allItems, runnerNotes: notes,
    evidenceDir: path.relative(WORKSPACE, rawDir).replace(/\\/g, '/'), rawDir, timestamp: startedAt,
  });
  const normDir = path.join(evidenceRoot, 'normalized');
  fs.mkdirSync(normDir, { recursive: true });
  const summary = summarize(records);
  const categories = rollupCategories(records);
  fs.writeFileSync(path.join(normDir, `${runId}.json`), JSON.stringify({ run_id: runId, group: g, group_name: groupName, started: startedAt, finished: new Date().toISOString(), runner_notes: notes, summary, categories, cleanup: cleanupInfo, egress: egressSummary, records }, null, 2));

  console.log(`\n${runId} (${groupName}): subtests ${Object.entries(summary).map(([k, n]) => `${k}=${n}`).join(' ')}`);
  if (live) for (const [id, c] of Object.entries(categories)) console.log(`  ${id}: ${c.status.padEnd(8)} PASS=${c.PASS} FAIL=${c.FAIL} BLOCKED=${c.BLOCKED} SKIPPED=${c.SKIPPED}`);
  else for (const r of records) console.log(`  ${r.outcome.padEnd(8)} ${r.scenario_id.padEnd(10)} ${r.expected}`);
  for (const n of notes) console.log(`  note: ${n}`);
  if (summary.FAIL > 0) worst = Math.max(worst, 1);
  if (summary.BLOCKED > 0) worst = Math.max(worst, 3);
}

// Always regenerate the consolidated report from actual normalized runs.
spawnSync(process.execPath, [path.join(WORKSPACE, 'shared/reporting/report.mjs')], { cwd: WORKSPACE, stdio: 'inherit' });
process.exit(worst); // 0 all pass, 1 any FAIL, 3 any BLOCKED
