// TC-33: oversized file rejection at the real limit (10 MiB = 10485760 bytes, multer limit AND bucket limit) + Storage-level enforcement.
import { test, expect } from 'vitest';
import { buildScenarios } from '../../../shared/config/group04-scenarios.mjs';
import { recordEvidence, makePdf, sha, LIMIT, MIB, addAssignment, storageTree, storagePut, removeKeys, rid } from '../g04.mjs';
import { sendUpload, stateOf, targetFor } from '../up.mjs';
import { runCases, safeError } from '../g04.mjs';

const S = buildScenarios();
const D = (id) => `${id} ${S[id].title}`;
const tokenFor = (sh, code) => ({ LEC: sh.T.lec, LAB: sh.T.lab, STU: sh.T.stu1 }[code]);

export function register(sh) {
  for (const code of ['LEC', 'LAB', 'STU']) {
    test(D(`TC-33-${code}-01`), async () => {
      const { id } = await targetFor(sh, code, addAssignment); const tok = tokenFor(sh, code);
      const before = await stateOf(sh, code, id);
      const over1 = makePdf(LIMIT + 1, 'g04 over by one'); const over11 = makePdf(11 * MIB, 'g04 11MiB');
      const r1 = await sendUpload(sh, code, tok, id, { filename: 'over-by-one.pdf', content: over1 }); const r11 = await sendUpload(sh, code, tok, id, { filename: 'eleven-mib.pdf', content: over11 });
      const afterRej = await stateOf(sh, code, id);
      const edge = makePdf(LIMIT, 'g04 exact limit');
      const okEdge = await sendUpload(sh, code, tok, id, { filename: 'exact-limit.pdf', content: edge });
      const afterOk = await stateOf(sh, code, id); const newKey = afterOk.objectKeys.find((k) => !afterRej.objectKeys.includes(k)); const tree = newKey ? (await storageTree(sh.env.cfg, code === 'STU' ? 'student-submissions' : 'course-materials', newKey.split('/').slice(0, -1).join('/'))).filter((o) => o.key === newKey) : [];
      const probs = [...safeError(r1, { statuses: [413], label: 'limit+1' }), ...safeError(r11, { statuses: [413], label: '11MiB' })];
      recordEvidence(`TC-33-${code}-01`, {
        evidence_class: 'live API + DB + Storage (Supertest, pg, Storage API read-only)', http_status: '413 / 413 / 2xx at the limit',
        request: { limitBytes: LIMIT, sizes: { overByOne: LIMIT + 1, elevenMiB: 11 * MIB, atLimit: LIMIT } },
        response: { overByOne: { status: r1.status, message: r1.body?.message }, elevenMiB: { status: r11.status, message: r11.body?.message }, stateBefore: { rows: before.rows, objects: before.objects }, stateAfterRejections: { rows: afterRej.rows, objects: afterRej.objects }, atLimit: { status: okEdge.status, objectSize: tree[0]?.size, rowsAfter: afterOk.rows, objectsAfter: afterOk.objects } },
        checks: ['limit+1 byte and 11 MiB are rejected with 413 and a safe message', 'no row/object persisted by the rejections', 'exactly 10485760 bytes is accepted and stored with that size (the application limit is not stricter than the bucket limit)'],
        observations: 'Application limit (multer fileSize from MAX_UPLOAD_MB, default 10) equals the bucket limit 10485760; the client-side check uses the same figure. Whole-request size limits at a proxy/CDN in front of Railway are not tested here.',
      });
      expect(probs).toEqual([]); expect([r1.status, r11.status]).toEqual([413, 413]); expect(afterRej.sig).toBe(before.sig);
      expect([200, 201]).toContain(okEdge.status); expect(tree[0]?.size).toBe(LIMIT);
    }, 300000);
  }

  test(D('TC-33-ALL-01'), async () => {
    const dir = `g04-probe/${rid()}`; const cfg = sh.env.cfg; const keys = { 'course-materials': [], 'student-submissions': [] }; const res = {};
    try {
      for (const bucket of ['course-materials', 'student-submissions']) {
        const ok = await storagePut(cfg, bucket, `${dir}/at-limit.pdf`, makePdf(LIMIT, 'probe at limit')); if (ok.status < 300) keys[bucket].push(`${dir}/at-limit.pdf`);
        const over = await storagePut(cfg, bucket, `${dir}/over-limit.pdf`, makePdf(LIMIT + 1, 'probe over')); if (over.status < 300) keys[bucket].push(`${dir}/over-limit.pdf`);
        const mime = await storagePut(cfg, bucket, `${dir}/text.txt`, Buffer.from('plain text probe'), 'text/plain'); if (mime.status < 300) keys[bucket].push(`${dir}/text.txt`);
        res[bucket] = { atLimit: ok.status, overByOne: { status: over.status, body: over.body.slice(0, 120) }, nonPdfMime: { status: mime.status, body: mime.body.slice(0, 120) } };
      }
    } finally { for (const [b, k] of Object.entries(keys)) await removeKeys(cfg, b, k); }
    const left = (await Promise.all(['course-materials', 'student-submissions'].map((b) => storageTree(cfg, b, 'g04-probe')))).flat().length;
    recordEvidence('TC-33-ALL-01', {
      evidence_class: 'live Storage API (service role, test project only, synthetic probe keys)', http_status: '2xx at the limit; over the limit and non-PDF MIME refused (Storage answers HTTP 400 with statusCode 413 / 415 in the body)',
      request: { buckets: ['course-materials', 'student-submissions'], probes: ['10485760 bytes application/pdf', '10485761 bytes application/pdf', 'small text/plain'] },
      response: { ...res, probeObjectsLeftAfterCleanup: left },
      checks: ['Storage itself accepts exactly the limit and refuses one byte more, independent of the application', 'Storage refuses a non-PDF MIME type in both buckets', 'probe objects removed'],
      observations: 'The service role bypasses RLS but not bucket file_size_limit / allowed_mime_types, which is what is shown. The MIME restriction applies to the declared content type, not to the content.',
    });
    for (const b of Object.keys(res)) { expect(res[b].atLimit, `${b} at limit`).toBeLessThan(300); expect(res[b].overByOne.status, `${b} over`).toBeGreaterThanOrEqual(400); expect(res[b].overByOne.body, `${b} over reason`).toMatch(/too large|413|exceed/i); expect(res[b].nonPdfMime.status, `${b} mime`).toBeGreaterThanOrEqual(400); expect(res[b].nonPdfMime.body, `${b} mime reason`).toMatch(/mime|not supported|415/i); }
    expect(left).toBe(0);
  }, 300000);
}
