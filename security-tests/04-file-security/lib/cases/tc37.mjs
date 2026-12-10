// TC-37 supporting control (live): the buckets are private and the object is only reachable through the authorized API.
import { test, expect } from 'vitest';
import { buildScenarios } from '../../../shared/config/group04-scenarios.mjs';
import { recordEvidence, makePdf, sha, storageGet, storageAnon, addAssignment, q } from '../g04.mjs';
import { sendUpload } from '../up.mjs';

const S = buildScenarios();
export function register(sh) {
  test(`TC-37-ALL-02 ${S['TC-37-ALL-02'].title}`, async () => {
    const cfg = sh.env.cfg; const bytes = makePdf(800, 'tc37 private');
    const m = await sendUpload(sh, 'LEC', sh.T.lec, sh.fx.c1.ls, { title: 'G04 private', filename: 'private.pdf', content: bytes }); expect(m.status).toBe(201);
    const mrow = (await q(sh.env.pool, 'select storage_key k from course_materials where material_id=$1', [m.body.material.materialId]))[0];
    const aid = await addAssignment(sh.env.pool, sh.fx, 'lecture', 'G04 TC-37'); const s = await sendUpload(sh, 'STU', sh.T.stu1, aid, { filename: 'private-sub.pdf', content: bytes }); expect(s.status).toBe(200);
    const srow = (await q(sh.env.pool, 'select storage_key k from submissions where assignment_id=$1', [aid]))[0];
    const out = {};
    for (const [bucket, key] of [['course-materials', mrow.k], ['student-submissions', srow.k]]) {
      const control = await storageGet(cfg, bucket, key);
      out[bucket] = { positiveControlObjectExists: !!control && sha(control) === sha(bytes), publicUrlAnon: await storageAnon(cfg, `object/public/${bucket}/${key}`), authenticatedPathAnonKey: await storageAnon(cfg, `object/authenticated/${bucket}/${key}`) };
    }
    const noToken = await sh.A.LEC('get', `/api/materials/${m.body.material.materialId}/download`);
    recordEvidence('TC-37-ALL-02', {
      evidence_class: 'live Storage API (anonymous requests, anon key only) + API', http_status: 'anonymous object requests are not 200; API download without token 401',
      preconditions: 'one material and one submission stored through the real application; the object exists (service-role control)',
      request: { requests: ['GET /storage/v1/object/public/<bucket>/<key> (anon key)', 'GET /storage/v1/object/authenticated/<bucket>/<key> (anon key)', 'GET /api/materials/:id/download without a token'] },
      response: { ...out, apiDownloadWithoutToken: noToken.status },
      checks: ['the object exists (positive control) but neither the public nor the authenticated storage URL serves it to an anonymous caller', 'the application download requires a token'],
      observations: 'Supporting control only; this is not a signed-URL test (TC-37-ALL-01 is NOT APPLICABLE).',
    });
    for (const b of Object.values(out)) { expect(b.positiveControlObjectExists).toBe(true); for (const k of ['publicUrlAnon', 'authenticatedPathAnonKey']) { expect(b[k].status, k).not.toBe(200); expect(b[k].startsWithPdf, k).toBe(false); } }
    expect(noToken.status).toBe(401);
  }, 300000);
}
