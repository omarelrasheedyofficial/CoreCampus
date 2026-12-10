// TC-30: valid PDF upload by authorized roles (live API + DB + Storage), authorized retrieval, and authorization on the upload route.
import { test, expect } from 'vitest';
import { buildScenarios } from '../../../shared/config/group04-scenarios.mjs';
import { recordEvidence, makePdf, sha, storageTree, storageGet, addAssignment, uuidKey, q } from '../g04.mjs';
import { sendUpload, bin, stateOf, prefixOf, targetFor, dtoOf, KIND } from '../up.mjs';

const S = buildScenarios();
const D = (id) => `${id} ${S[id].title}`;
const EV = (id, o) => recordEvidence(id, { evidence_class: 'live API + DB + Storage (Supertest, pg, Storage API read-only)', ...o });
const HDR = (r) => ({ contentDisposition: String(r.headers['content-disposition'] ?? '').replace(/filename\*?=.*/, 'filename=<name>'), nosniff: r.headers['x-content-type-options'], cacheControl: r.headers['cache-control'], contentType: r.headers['content-type'] });

export function register(sh) {
  for (const code of ['LEC', 'LAB']) {
    const kind = KIND[code]; const tok = () => (code === 'LEC' ? sh.T.lec : sh.T.lab); const other = () => (code === 'LEC' ? sh.T.lec2 : sh.T.lab2);
    const secId = () => (code === 'LEC' ? sh.fx.c1.ls : sh.fx.c1.bs); const tbl = code === 'LEC' ? 'lecture_section_id' : 'lab_section_id';

    test(D(`TC-30-${code}-01`), async () => {
      const id = secId(); const before = await stateOf(sh, code, id); const bytes = makePdf(2048, `tc30 ${code}`);
      const res = await sendUpload(sh, code, tok(), id, { title: 'G04 valid material', filename: 'Week 1 slides.pdf', content: bytes });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const m = res.body.material;
      const row = (await q(sh.env.pool, `select material_id, storage_key, original_filename, mime_type, file_size, uploaded_by, ${tbl} sec, course_id from course_materials where material_id=$1`, [m.materialId]))[0];
      const after = await stateOf(sh, code, id);
      const obj = (await storageTree(sh.env.cfg, 'course-materials', `${kind === 'lecture' ? 'lecture-sections' : 'lab-sections'}/${id}`)).find((o) => o.key === row.storage_key);
      const got = await storageGet(sh.env.cfg, 'course-materials', row.storage_key);
      EV(`TC-30-${code}-01`, {
        http_status: '201', preconditions: `owner of the fixture ${kind} section; fixture file ${bytes.length} bytes, sha256 ${sha(bytes).slice(0, 12)}`,
        request: { title: 'G04 valid material', filename: 'Week 1 slides.pdf', contentType: 'application/pdf', size: bytes.length },
        response: { dto: { title: m.title, originalFilename: m.originalFilename, mimeType: m.mimeType, fileSize: m.fileSize }, row: { keyPattern: row.storage_key.replace(/[0-9a-f-]{36}/, '<uuid>'), mime: row.mime_type, fileSize: row.file_size, uploadedByOwner: row.uploaded_by === (code === 'LEC' ? sh.fx.staff.lec : sh.fx.staff.lab) }, object: { size: obj?.size, mime: obj?.mime }, rowsBefore: before.rows, rowsAfter: after.rows, objectsBefore: before.objects, objectsAfter: after.objects },
        checks: ['201 with the expected metadata', 'database row has the same title/filename/MIME/size and belongs to the owner and the section', 'the object exists in the private bucket with the same size and MIME and the same bytes (hash)', `the key matches ${kind}-sections/<id>/<uuid>.pdf (server-generated)`],
      });
      expect(m).toMatchObject({ title: 'G04 valid material', originalFilename: 'Week 1 slides.pdf', mimeType: 'application/pdf', fileSize: 2048 });
      expect(row).toMatchObject({ original_filename: 'Week 1 slides.pdf', mime_type: 'application/pdf', sec: id });
      expect(Number(row.file_size)).toBe(2048); expect(row.uploaded_by).toBe(code === 'LEC' ? sh.fx.staff.lec : sh.fx.staff.lab);
      expect(row.storage_key).toMatch(uuidKey(prefixOf(code, id, sh)));
      expect([after.rows - before.rows, after.objects - before.objects]).toEqual([1, 1]);
      expect(obj?.size).toBe(2048); expect(obj?.mime).toBe('application/pdf'); expect(sha(got)).toBe(sha(bytes));
    });

    test(D(`TC-30-${code}-02`), async () => {
      const id = secId(); const bytes = makePdf(1500, `tc30 get ${code}`);
      const up = await sendUpload(sh, code, tok(), id, { title: 'G04 retrieval', filename: 'Retrieve me.pdf', content: bytes }); expect(up.status).toBe(201);
      const mid = up.body.material.materialId; const url = `/api/materials/${mid}/download`;
      const own = await sh.A[code]('get', url, tok()).buffer(true).parse(bin);
      const stu = await sh.A.STU('get', url, sh.T.stu1).buffer(true).parse(bin);
      const dropped = await sh.A.STU('get', url, sh.T.stu2);
      const nonOwner = await sh.A[code]('get', url, other());
      const anon = await sh.A[code]('get', url);
      EV(`TC-30-${code}-02`, {
        http_status: 'owner 200, enrolled student 200, denied 404/403/401', request: { materialId: 'created in this test', callers: ['owner', 'enrolled student (Student portal)', 'dropped student', 'other teacher', 'no token'] },
        response: { owner: { status: own.status, sameBytes: sha(own.body) === sha(bytes), ...HDR(own) }, enrolledStudent: { status: stu.status, sameBytes: sha(stu.body) === sha(bytes) }, droppedStudent: dropped.status, otherTeacher: nonOwner.status, anonymous: anon.status },
        checks: ['owner receives identical bytes as an attachment with nosniff and no-store', 'enrolled student receives the same bytes through the Student portal', 'dropped student 404, other teacher 403, no token 401'],
      });
      expect(own.status).toBe(200); expect(sha(own.body)).toBe(sha(bytes));
      expect(String(own.headers['content-disposition'])).toMatch(/^attachment/); expect(own.headers['x-content-type-options']).toBe('nosniff'); expect(own.headers['cache-control']).toMatch(/no-store/); expect(own.headers['content-type']).toMatch(/^application\/pdf/);
      expect(stu.status).toBe(200); expect(sha(stu.body)).toBe(sha(bytes));
      expect(dropped.status).toBe(404); expect(nonOwner.status).toBe(403); expect(anon.status).toBe(401);
    });

    test(D(`TC-30-${code}-03`), async () => {
      const id = secId(); const before = await stateOf(sh, code, id);
      const anon = await sendUpload(sh, code, undefined, id, {}); const asStudent = await sendUpload(sh, code, sh.T.stu1, id, {}); const nonOwner = await sendUpload(sh, code, other(), id, {});
      const after = await stateOf(sh, code, id);
      EV(`TC-30-${code}-03`, {
        http_status: '401 / 403 / 403|404', request: { callers: ['no token', 'student token', 'teacher who does not own the section'], file: 'valid PDF 400 bytes' },
        response: { anonymous: anon.status, student: asStudent.status, nonOwner: nonOwner.status, rowsBefore: before.rows, rowsAfter: after.rows, objectsBefore: before.objects, objectsAfter: after.objects },
        checks: ['a valid file is not enough: the authorization check rejects each caller', 'no row and no object created by any rejected request'],
      });
      expect(anon.status).toBe(401); expect(asStudent.status).toBe(403); expect([403, 404]).toContain(nonOwner.status); expect(after.sig).toBe(before.sig);
    });

    test(D(`TC-30-${code}-04`), async () => {
      // student submits through the Student portal; the owning teacher retrieves it through the teacher portal
      const type = code === 'LEC' ? 'lecture' : 'lab'; const aid = await addAssignment(sh.env.pool, sh.fx, type, `G04 ${code} retrieval`);
      const bytes = makePdf(1200, `tc30 sub ${code}`);
      const sub = await sendUpload(sh, 'STU', sh.T.stu1, aid, { filename: 'Answer.pdf', content: bytes }); expect(sub.status, JSON.stringify(sub.body)).toBe(200);
      const sid = (await q(sh.env.pool, 'select submission_id from submissions where assignment_id=$1', [aid]))[0].submission_id; const url = `/api/submissions/${sid}/download`;
      const own = await sh.A[code]('get', url, tok()).buffer(true).parse(bin); const nonOwner = await sh.A[code]('get', url, other()); const anon = await sh.A[code]('get', url);
      EV(`TC-30-${code}-04`, {
        http_status: 'owner 200, denied 403|404 / 401', request: { assignment: `${type} assignment of the fixture section`, callers: ['owning teacher', 'other teacher', 'no token'] },
        response: { owner: { status: own.status, sameBytes: sha(own.body) === sha(bytes), ...HDR(own) }, otherTeacher: nonOwner.status, anonymous: anon.status },
        checks: ['the owning teacher gets the identical bytes as an attachment', 'another teacher and an unauthenticated caller are denied'],
      });
      expect(own.status).toBe(200); expect(sha(own.body)).toBe(sha(bytes)); expect(String(own.headers['content-disposition'])).toMatch(/^attachment/); expect(own.headers['x-content-type-options']).toBe('nosniff');
      expect([403, 404]).toContain(nonOwner.status); expect(anon.status).toBe(401);
    });
  }

  test(D('TC-30-STU-01'), async () => {
    const aid = await addAssignment(sh.env.pool, sh.fx, 'lecture', 'G04 STU valid'); const before = await stateOf(sh, 'STU', aid);
    const first = makePdf(3000, 'tc30 stu first'); const second = makePdf(3500, 'tc30 stu second');
    const r1 = await sendUpload(sh, 'STU', sh.T.stu1, aid, { filename: 'My answer.pdf', content: first }); expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    const row1 = (await q(sh.env.pool, 'select submission_id, student_id, storage_key, original_filename from submissions where assignment_id=$1', [aid]))[0];
    const mid = await stateOf(sh, 'STU', aid); const tree1 = await storageTree(sh.env.cfg, 'student-submissions', `assignment-${aid}`);
    const dl = await sh.A.STU('get', `/api/assignments/${aid}/submission/download`, sh.T.stu1).buffer(true).parse(bin);
    const r2 = await sendUpload(sh, 'STU', sh.T.stu1, aid, { filename: 'My answer v2.pdf', content: second }); expect(r2.status).toBe(200);
    const row2 = (await q(sh.env.pool, 'select storage_key, original_filename from submissions where assignment_id=$1', [aid]));
    const after = await stateOf(sh, 'STU', aid);
    const dl2 = await sh.A.STU('get', `/api/assignments/${aid}/submission/download`, sh.T.stu1).buffer(true).parse(bin);
    EV('TC-30-STU-01', {
      http_status: '200 (submit), 200 (resubmit)', request: { filename: 'My answer.pdf', contentType: 'application/pdf', sizes: [first.length, second.length] },
      response: { dtoFilename: r1.body.assignment?.submission?.originalFilename, row: { keyPattern: row1.storage_key.replace(/[0-9a-f-]{36}/, '<uuid>'), studentIsCaller: row1.student_id === sh.fx.stu1.student_id }, objectSize: tree1[0]?.size, objectMime: tree1[0]?.mime, download1SameBytes: sha(dl.body) === sha(first), afterResubmit: { rows: after.rows, objects: after.objects, keyChanged: row2[0].storage_key !== row1.storage_key, filename: row2[0].original_filename, download2SameBytes: sha(dl2.body) === sha(second) }, rowsBefore: before.rows },
      checks: ['submission row and one object created under assignment-<a>/student-<s>/', 'the student downloads identical bytes', 'a resubmission replaces the object (old one removed) and keeps exactly one row and one object'],
    });
    expect(row1.storage_key).toMatch(uuidKey(`assignment-${aid}/student-${sh.fx.stu1.student_id}/`)); expect(row1.original_filename).toBe('My answer.pdf');
    expect([before.rows, mid.rows, mid.objects]).toEqual([0, 1, 1]); expect(tree1[0].size).toBe(3000); expect(tree1[0].mime).toBe('application/pdf');
    expect(dl.status).toBe(200); expect(sha(dl.body)).toBe(sha(first));
    expect([after.rows, after.objects]).toEqual([1, 1]); expect(row2[0].storage_key).not.toBe(row1.storage_key); expect(sha(dl2.body)).toBe(sha(second));
  });

  test(D('TC-30-STU-03'), async () => {
    const aid = await addAssignment(sh.env.pool, sh.fx, 'lecture', 'G04 STU authz'); const before = await stateOf(sh, 'STU', aid);
    const anon = await sendUpload(sh, 'STU', undefined, aid, {}); const asTeacher = await sendUpload(sh, 'STU', sh.T.lec, aid, {}); const dropped = await sendUpload(sh, 'STU', sh.T.stu2, aid, {});
    const after = await stateOf(sh, 'STU', aid);
    EV('TC-30-STU-03', {
      http_status: '401 / 403 / 404', request: { callers: ['no token', 'lecturer token', 'student with a dropped enrollment'], file: 'valid PDF 400 bytes' },
      response: { anonymous: anon.status, teacher: asTeacher.status, droppedStudent: dropped.status, rowsBefore: before.rows, rowsAfter: after.rows, objectsAfter: after.objects },
      checks: ['a valid file is not enough: each unauthorized caller is rejected', 'no row and no object created by any rejected request'],
    });
    expect(anon.status).toBe(401); expect(asTeacher.status).toBe(403); expect(dropped.status).toBe(404); expect(after.sig).toBe(before.sig);
  });
}
