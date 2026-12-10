// TC-26-ALL-01: source inspection of the four portals (no server started). A positive control proves the scanner would find a sink.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from 'vitest';
import { PROJECT_ROOT } from '../../shared/config/paths.mjs';
import { PORTAL_DEFS } from '../../shared/launch/servers.mjs';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';

const S = buildScenarios();
// Patterns are assembled from fragments so that this file does not match its own positive-control scan by accident.
const FRONT_SINKS = {
  dangerouslySetInnerHTML: new RegExp('dangerously' + 'SetInnerHTML'),
  innerHTML: /\.innerHTML\s*=|\bto_inner\b/,
  outerHTML: /\.outerHTML\s*=/,
  insertAdjacentHTML: new RegExp('insertAdjacent' + 'HTML'),
  documentWrite: /document\.write\s*\(/,
  eval: /\beval\s*\(|new Function\s*\(/,
  vHtml: new RegExp('v-' + 'html'),
  srcdoc: /srcDoc\s*=|srcdoc\s*=/,
};
const BACK_SINKS = {
  htmlContentType: /res\.(?:type|set|contentType)\(\s*['"](?:text\/html|html)/,
  htmlTemplateSend: /res\.send\(\s*`[^`]*<[a-z]/i,
  htmlLiteralSend: /res\.send\(\s*['"]<[a-z]/i,
};
const walk = (d, ext, out = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'certs'].includes(e.name)) continue;
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f, ext, out); else if (ext.test(e.name)) out.push(f);
  }
  return out;
};
const rel = (f) => path.relative(PROJECT_ROOT, f).split('\\').join('/');
const scan = (files, sinks) => Object.fromEntries(Object.keys(sinks).map((k) => [k, files.filter((f) => sinks[k].test(fs.readFileSync(f, 'utf8'))).map(rel)]));

test(`TC-26-ALL-01 ${S['TC-26-ALL-01'].title}`, () => {
  // positive control: a temporary file that contains sink-like text must be detected by the same scanner
  const tmp = path.join(PROJECT_ROOT, 'security-tests/.runtime', 'sink-control.tmp.js');
  fs.mkdirSync(path.dirname(tmp), { recursive: true }); // the release worktree has no security-tests/.runtime folder
  fs.writeFileSync(tmp, 'el.innerHTML = x; res.type("text/html"); document.write(y);');
  const control = { front: scan([tmp], FRONT_SINKS), back: scan([tmp], BACK_SINKS) };
  fs.rmSync(tmp, { force: true });
  const result = {};
  for (const [code, def] of Object.entries(PORTAL_DEFS)) {
    const front = walk(path.join(PROJECT_ROOT, def.folder, 'src'), /\.(jsx?|tsx?)$/);
    const back = walk(path.join(PROJECT_ROOT, def.folder, 'backend/src'), /\.js$/);
    result[code] = { frontendFilesScanned: front.length, backendFilesScanned: back.length, frontendSinks: scan(front, FRONT_SINKS), backendSinks: scan(back, BACK_SINKS) };
  }
  const hits = Object.entries(result).flatMap(([c, r]) => [...Object.entries(r.frontendSinks), ...Object.entries(r.backendSinks)].filter(([, f]) => f.length).map(([k, f]) => `${c}:${k}:${f.join(',')}`));
  recordEvidence('TC-26-ALL-01', {
    evidence_class: 'source inspection (no server started)', request: { sinks: Object.keys(FRONT_SINKS).concat(Object.keys(BACK_SINKS)) }, response: { scanned: Object.fromEntries(Object.entries(result).map(([c, r]) => [c, { frontendFiles: r.frontendFilesScanned, backendFiles: r.backendFilesScanned, sinkHits: Object.values(r.frontendSinks).concat(Object.values(r.backendSinks)).flat().length }])), controlDetected: { innerHTML: control.front.innerHTML.length, documentWrite: control.front.documentWrite.length, htmlContentType: control.back.htmlContentType.length } },
    checks: ['no raw-HTML or eval sink in any portal frontend source (React text interpolation only)', 'no backend route builds or returns text/html from input', 'scanner positive control: the same scanner flags a file that contains sink-like text'],
    observations: 'Source inspection only: it shows the sinks are absent today, not that none can be added later. Third-party libraries (React, router, Supabase client) are not audited here.',
  });
  expect(control.front.innerHTML).toHaveLength(1); expect(control.front.documentWrite).toHaveLength(1); expect(control.back.htmlContentType).toHaveLength(1);
  expect(hits).toEqual([]);
});
