// TC-32: fake PDF, MIME type and signature validation. Extension .pdf and MIME application/pdf are held valid unless that is the variable.
import { test, expect } from 'vitest';
import { buildScenarios } from '../../../shared/config/group04-scenarios.mjs';
import { recordEvidence, makePdf, makeSigOnlyPdf, sha, addAssignment } from '../g04.mjs';
import { sendUpload, rejectBatch, stateOf, targetFor, bin } from '../up.mjs';

const S = buildScenarios();
const D = (id) => `${id} ${S[id].title}`;
const tokenFor = (sh, code) => ({ LEC: sh.T.lec, LAB: sh.T.lab, STU: sh.T.stu1 }[code]);
const T = (s) => Buffer.from(s);

export function register(sh) {
  for (const code of ['LEC', 'LAB', 'STU']) {
    test(D(`TC-32-${code}-01`), async () => {
      const { id } = await targetFor(sh, code, addAssignment); const tok = tokenFor(sh, code); const pdf = makePdf(600, `tc32 ${code}`);
      const pdfName = (name, content, contentType = 'application/pdf') => ({ name, opts: { filename: 'sample.pdf', content, contentType } });
      const list = [
        pdfName('signature: plain text named .pdf (MIME application/pdf)', T('This is plain text, not a PDF.\n')),
        pdfName('signature: HTML+script text named .pdf', T('<html><body><script>window.__g04=1</script></body></html>')),
        pdfName('signature: JavaScript text named .pdf', T('window.__g04 = 1;\n')),
        pdfName('signature: whitespace before %PDF- (not at offset 0)', Buffer.concat([T(' \n'), pdf])),
        pdfName('signature: UTF-8 BOM before %PDF-', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), pdf])),
        pdfName('signature: lowercase %pdf-', Buffer.concat([T('%pdf-'), pdf.subarray(5)])),
        pdfName('signature: truncated %PDF (4 bytes)', T('%PDF')),
        pdfName('MIME: valid PDF declared text/plain', pdf, 'text/plain'),
        pdfName('MIME: valid PDF declared application/octet-stream', pdf, 'application/octet-stream'),
        pdfName('MIME: valid PDF declared image/png', pdf, 'image/png'),
        pdfName('MIME: valid PDF declared application/x-pdf', pdf, 'application/x-pdf'),
        pdfName('empty file (0 bytes) with .pdf and application/pdf', Buffer.alloc(0)),
        { name: 'no file part (title/other fields only)', opts: { noFile: true } },
        { name: 'wrong field name (document instead of file)', opts: { field: 'document', content: pdf } },
        { name: 'two files in the file field', opts: { content: pdf, extra: [{ content: pdf, filename: 'second.pdf', contentType: 'application/pdf' }] } },
      ];
      const rej = await rejectBatch(sh, code, id, tok, list);
      // positive control + documented limitation: signature-only content validation
      const ok = await sendUpload(sh, code, tok, id, { filename: 'control.pdf', content: pdf });
      // F-G04-02 / H-G04-1 (fixed): the signature alone is no longer enough; the content must parse as a PDF document
      const malformed = await rejectBatch(sh, code, id, tok, [
        pdfName('content: %PDF- signature followed by harmless markup', Buffer.concat([T('%PDF-1.4\n'), T('<html><body>g04 harmless markup after a PDF signature</body></html>\n%%EOF\n')])),
        pdfName('content: signature only (5 bytes)', T('%PDF-')),
        pdfName('content: old signature-only synthetic file (no catalog/pages)', makeSigOnlyPdf(600)),
        pdfName('content: valid PDF truncated to half', pdf.subarray(0, Math.floor(pdf.length / 2))),
        pdfName('content: valid PDF header then binary garbage', Buffer.concat([T('%PDF-1.4\n'), Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 37 + 11) & 0xff))])),
      ]);
      const polyRes = await sendUpload(sh, code, tok, id, { filename: 'polyglot.pdf', content: Buffer.concat([T('%PDF-1.4\n'), T('<html>x</html>\n%%EOF\n')]) });
      const polyDownload = null;
      recordEvidence(`TC-32-${code}-01`, {
        evidence_class: 'live API + DB + Storage (Supertest, pg, Storage API read-only)', http_status: '400 for every rejected case; 2xx for the control',
        preconditions: 'extension .pdf and MIME application/pdf unless the case varies them',
        request: { cases: list.map((c) => c.name) },
        response: { rejections: rej.rows, stateBefore: { rows: rej.before.rows, objects: rej.before.objects }, stateAfter: { rows: rej.after.rows, objects: rej.after.objects }, control: ok.status, malformedContent: { rejections: malformed.rows, rowsBefore: malformed.before.rows, rowsAfter: malformed.after.rows, objectsBefore: malformed.before.objects, objectsAfter: malformed.after.objects }, signatureOnlyProbe: { status: polyRes.status, message: polyRes.body?.message } },
        checks: ['signature (first 5 bytes %PDF-), declared MIME (exactly application/pdf) and extension (.pdf) are each enforced on the server', 'no row/object created by any rejection', 'a genuine PDF-shaped file with the same name and MIME is accepted (positive control)'],
        observations: 'F-G04-02 (fixed, previously H-G04-1): content validation is no longer the five-byte signature alone. After the signature, MIME and extension checks the file must parse as a PDF document (pdf.js, parse only). Markup after the signature, a bare signature, the old signature-only synthetic file, a truncated PDF and binary garbage after the header are all rejected with 400 "not a valid PDF document" and nothing is stored; a well-formed PDF is accepted (positive control).',
      });
      expect(rej.problems).toEqual([]); expect(rej.unchanged).toBe(true);
      expect([200, 201]).toContain(ok.status);
      expect(malformed.problems).toEqual([]); expect(malformed.unchanged).toBe(true);
      expect(polyRes.status).toBe(400); expect(String(polyRes.body?.message)).toMatch(/not a valid PDF/i);
    });
  }
  for (const code of ['LEC', 'LAB', 'STU']) {
    test(D(`TC-32-${code}-02`), async () => {
      const { id } = await targetFor(sh, code, addAssignment); const tok = tokenFor(sh, code);
      const part = (head, body = '%PDF-1.4 x') => `--g04b
${head}

${body}`;
      const list = [
        { name: 'multipart without a boundary parameter', opts: { raw: { type: 'multipart/form-data', body: 'x' } }, statuses: [400, 415] },
        { name: 'multipart body truncated before the closing boundary', opts: { raw: { type: 'multipart/form-data; boundary=g04b', body: part('Content-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf') } }, statuses: [400] },
        { name: 'part header line without a colon', opts: { raw: { type: 'multipart/form-data; boundary=g04b', body: part('bad header line', 'data') + '\r\n--g04b--\r\n' } }, statuses: [400] },
        { name: 'NUL byte inside the filename header (valid PDF, MIME application/pdf)', opts: { filename: 'nul\u0000byte.pdf', content: makePdf(500) }, statuses: [200, 201, 400] },
        { name: 'JSON body instead of multipart', opts: { raw: { type: 'application/json', body: '{"title":"x"}' } }, statuses: [400, 415] },
        { name: 'text/plain body instead of multipart', opts: { raw: { type: 'text/plain', body: '%PDF-1.4' } }, statuses: [400, 415] },
      ];
      const rej = await rejectBatch(sh, code, id, tok, list, [400]);
      const control = await sendUpload(sh, code, tok, id, { filename: 'after-malformed.pdf', content: makePdf(500) });
      recordEvidence(`TC-32-${code}-02`, {
        evidence_class: 'live API + DB + Storage (Supertest raw multipart, pg, Storage API read-only)', http_status: '4xx for every malformed envelope (observed: see response)',
        request: { cases: list.map((c) => c.name) },
        response: { cases: rej.rows, statusSequence: JSON.stringify(rej.rows.map((r) => r.status)), stateBefore: { rows: rej.before.rows, objects: rej.before.objects }, stateAfter: { rows: rej.after.rows, objects: rej.after.objects }, controlAfterwards: control.status },
        checks: ['a malformed multipart request is a client error: expected a controlled 4xx JSON error', 'nothing stored by any of them', 'the service keeps working (a valid upload succeeds afterwards)'],
        observations: 'Root cause when a 500 appears: busboy raises a plain Error ("Malformed part header", "Unexpected end of form", ...) that is not a MulterError, so the shared error middleware (error.middleware.js, MulterError branch) does not map it and the generic 500 branch answers. The response is the generic message (no leak); the detail only reaches the server log. Same code in the Lecturer, Lab Teacher and Student backends.',
      });
      expect(rej.unchanged).toBe(true); expect(control.status === 200 || control.status === 201).toBe(true);
      expect(rej.problems, 'malformed multipart must be a controlled 4xx (see observations for the root cause)').toEqual([]);
    }, 300000);
  }
}
