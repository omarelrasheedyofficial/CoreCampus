// TC-31 unauthorized file extension (live). TC-32 content/MIME/signature (live). Valid-PDF bytes + application/pdf are used wherever only
// the extension is under test, so a rejection is attributable to the extension rule and not to the signature or MIME rule.
import { test, expect } from 'vitest';
import { buildScenarios } from '../../../shared/config/group04-scenarios.mjs';
import { recordEvidence, makePdf, sha, storageTree, uuidKey } from '../g04.mjs';
import { sendUpload, rejectBatch, stateOf, targetFor, prefixOf, bin } from '../up.mjs';
import { addAssignment } from '../g04.mjs';

const S = buildScenarios();
const D = (id) => `${id} ${S[id].title}`;
const EV = (id, o) => recordEvidence(id, { evidence_class: 'live API + DB + Storage (Supertest, pg, Storage API read-only)', ...o });
const tokenFor = (sh, code) => ({ LEC: sh.T.lec, LAB: sh.T.lab, STU: sh.T.stu1 }[code]);

export function register(sh) {
  for (const code of ['LEC', 'LAB', 'STU']) {
    test(D(`TC-31-${code}-01`), async () => {
      const { id } = await targetFor(sh, code, addAssignment); const tok = tokenFor(sh, code);
      const pdf = makePdf(600, `tc31 ${code}`);
      const bad = ['notes.txt', 'run.exe', 'shell.php', 'page.html', 'image.svg', 'script.js', 'doc.docx', 'archive.zip', 'file.pdf.exe', 'file.pdfx', 'noextension', 'file.', 'file.pdf.', 'macro.pdf.docm', 'x.pdf%00.exe', 'x.PDF.TXT'].map((filename) => ({ name: filename, opts: { filename, content: pdf, contentType: 'application/pdf' } }));
      const rej = await rejectBatch(sh, code, id, tok, bad);
      // positive controls: the same bytes with a .pdf / .PDF name are accepted, so the rejections above are due to the extension rule
      const okLower = await sendUpload(sh, code, tok, id, { filename: 'control.pdf', content: pdf }); const okUpper = await sendUpload(sh, code, tok, id, { filename: 'CONTROL.PDF', content: pdf });
      const after = await stateOf(sh, code, id);
      EV(`TC-31-${code}-01`, {
        http_status: '400 for every disallowed name; 2xx for .pdf and .PDF', preconditions: 'file bytes are a valid PDF-shaped file and the declared MIME is application/pdf in every case, so only the extension varies',
        request: { cases: bad.map((b) => b.name), controls: ['control.pdf', 'CONTROL.PDF'] },
        response: { rejections: rej.rows, stateBeforeRejections: { rows: rej.before.rows, objects: rej.before.objects }, stateAfterRejections: { rows: rej.after.rows, objects: rej.after.objects }, controls: [okLower.status, okUpper.status], stateAfterControls: { rows: after.rows, objects: after.objects } },
        checks: ['every disallowed extension returns 400 with a safe JSON message', 'no row and no object created by any rejection (state signature identical)', 'positive controls (.pdf, .PDF) succeed, so the rejections are attributable to the extension rule'],
        observations: 'The rule is "the cleaned name ends with .pdf (case-insensitive)". Names such as evil.exe.pdf are accepted by design; the stored object key never contains the filename, so the double extension has no effect on storage.',
      });
      expect(rej.problems).toEqual([]); expect(rej.unchanged).toBe(true);
      expect([okLower.status, okUpper.status].every((s) => s === 201 || s === 200)).toBe(true);
    });
  }
}
