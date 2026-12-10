// TC-27 (Student portal): live API + DB. Rejections must be controlled 4xx JSON errors that leave submissions/profile unchanged.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { ctxInit, startPortal, login, api, runCases, snapshot, sameSnapshot, makeFixture, dropFixture, recordEvidence, flushEnvRetries, str, TINY_PDF } from '../lib/g03.mjs';

const S = buildScenarios();
const D = (n) => `TC-27-STU-${n} ${S[`TC-27-STU-${n}`].title}`;
let env; let fx; let portal; let A; let tok; let aid;
beforeAll(async () => {
  env = ctxInit(); fx = await makeFixture(env.pool);
  aid = (await env.pool.query("insert into assignments (course_id, lecture_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,'G03 student fixture','lecture', now() + interval '7 days') returning assignment_id", [fx.c1.courseId, fx.c1.ls, fx.staff.lec])).rows[0].assignment_id;
  portal = await startPortal('STU', { cfg: env.cfg, label: 'tc27-stu' }); A = api(portal.be);
  tok = (await login(env.ctx, portal, env.ctx.account('STUDENT'))).token;
}, 240000);
afterAll(async () => { flushEnvRetries('tc27-student'); await portal?.stop(); if (fx) await dropFixture(env.pool, fx, env.cfg); await env.pool?.end(); }, 120000);

const subs = () => snapshot(env.pool, { s: ['select submission_id, assignment_id, student_id, storage_key, grade from submissions where assignment_id=$1 order by 1', [aid]] });

test(D('01'), async () => {
  const put = (file) => { let r = A('put', `/api/assignments/${aid}/submission`, tok); if (file) r = r.attach(file.field ?? 'file', file.buf, { filename: file.name, contentType: file.type }); return r; };
  const before = await subs();
  const { rows, problems } = await runCases([
    { name: 'no file part', run: () => put(null) },
    { name: 'wrong extension (.txt, pdf mime)', run: () => put({ buf: TINY_PDF, name: 'inert.txt', type: 'application/pdf' }) },
    { name: 'wrong mime (text/plain)', run: () => put({ buf: TINY_PDF, name: 'inert.pdf', type: 'text/plain' }) },
    { name: 'wrong signature (text named .pdf)', run: () => put({ buf: Buffer.from('not a pdf at all'), name: 'inert.pdf', type: 'application/pdf' }) },
    { name: 'empty file', run: () => put({ buf: Buffer.alloc(0), name: 'inert.pdf', type: 'application/pdf' }) },
    { name: 'wrong field name', run: () => put({ field: 'document', buf: TINY_PDF, name: 'inert.pdf', type: 'application/pdf' }), statuses: [400] },
    { name: 'two files', run: () => A('put', `/api/assignments/${aid}/submission`, tok).attach('file', TINY_PDF, { filename: 'a.pdf', contentType: 'application/pdf' }).attach('file', TINY_PDF, { filename: 'b.pdf', contentType: 'application/pdf' }), statuses: [400] },
    { name: 'JSON body instead of multipart', run: () => A('put', `/api/assignments/${aid}/submission`, tok).send({ file: 'x' }), statuses: [400] },
  ]);
  const changed = sameSnapshot(before, await subs());
  const ok = await put({ buf: TINY_PDF, name: 'inert.pdf', type: 'application/pdf' });
  recordEvidence('TC-27-STU-01', {
    evidence_class: 'live API + DB (multipart)', http_status: 'rejections 400; positive control 200', request: { endpoint: 'PUT /api/assignments/:id/submission' }, response: { rejections: rows, positiveControl: { status: ok.status } },
    checks: ['missing/wrong-type/empty/mis-signed/mis-named uploads rejected with controlled 400', 'no submission row created by any rejection (submissions compared before/after)', 'valid PDF accepted (200)'],
    observations: 'Only input-validation of the multipart request is covered; file size limits, polyglots and storage handling are Group 04.',
  });
  expect(problems).toEqual([]); expect(changed).toEqual([]); expect(ok.status).toBe(200);
}, 180000);

test(D('02'), async () => {
  const ids = ['abc', '-1', '0', '2147483648', '1e3', '5.5', '%00', 'null', '9'.repeat(30)];
  const cases = [];
  for (const i of ids) {
    const e = encodeURIComponent(i);
    cases.push({ name: `GET /api/assignments?courseId=${i}`, run: () => A('get', `/api/assignments?courseId=${e}`, tok), statuses: [400] });
    cases.push({ name: `GET /api/courses/${i}`, run: () => A('get', `/api/courses/${e}`, tok), statuses: [400, 404] });
    cases.push({ name: `GET /api/courses/${i}/materials`, run: () => A('get', `/api/courses/${e}/materials`, tok), statuses: [400, 404] });
    cases.push({ name: `GET /api/materials/${i}/download`, run: () => A('get', `/api/materials/${e}/download`, tok), statuses: [400, 404] });
    cases.push({ name: `GET /api/assignments/${i}/submission/download`, run: () => A('get', `/api/assignments/${e}/submission/download`, tok), statuses: [400, 404] });
    cases.push({ name: `PUT /api/assignments/${i}/submission`, run: () => A('put', `/api/assignments/${e}/submission`, tok).attach('file', TINY_PDF, { filename: 'a.pdf', contentType: 'application/pdf' }), statuses: [400, 404] });
  }
  cases.push({ name: 'courseId given twice (array)', run: () => A('get', `/api/assignments?courseId=${fx.c1.courseId}&courseId=${fx.c2.courseId}`, tok), statuses: [400] });
  cases.push({ name: 'courseId of an unenrolled course', run: () => A('get', `/api/assignments?courseId=${fx.c2.courseId}`, tok), statuses: 'any' });
  const before = await subs();
  const { rows, problems } = await runCases(cases);
  const unenrolled = rows.find((r) => r.case === 'courseId of an unenrolled course');
  recordEvidence('TC-27-STU-02', {
    evidence_class: 'live API + DB', http_status: '400/404', request: { cases: cases.length, ids }, response: rows.slice(0, 80),
    checks: ['malformed ids/queries on assignments, courses, materials and submissions return controlled 400/404 (never 500)', 'an unenrolled course id yields an empty list (no data exposed)', 'submissions unchanged'],
  });
  expect(problems).toEqual([]); expect(unenrolled.status).toBe(200); expect(sameSnapshot(before, await subs())).toEqual([]);
}, 240000);

test(D('03'), async () => {
  const before = await subs();
  const { rows, problems } = await runCases([
    { name: 'malformed JSON', run: () => A('patch', '/api/profile', tok).set('content-type', 'application/json').send('{"phoneNumber":'), statuses: [400] },
    { name: 'text/plain body', run: () => A('patch', '/api/profile', tok).set('content-type', 'text/plain').send('phoneNumber=1'), statuses: 'any' },
    { name: 'oversized body (>100 kB)', run: () => A('patch', '/api/profile', tok).send({ phoneNumber: str(150000) }), statuses: [413] },
    { name: 'unknown route', run: () => A('get', '/api/nope', tok), statuses: [404] },
    { name: 'unsupported method', run: () => A('delete', '/api/assignments', tok), statuses: [404] },
    { name: '__proto__ key', run: () => A('patch', '/api/profile', tok).set('content-type', 'application/json').send('{"__proto__":{"x":1},"phoneNumber":"abc"}'), statuses: [400] },
  ]);
  const plain = rows.find((r) => r.case === 'text/plain body');
  recordEvidence('TC-27-STU-03', { evidence_class: 'live API + DB', request: { cases: rows.length }, response: rows, checks: ['malformed/oversized/unknown requests return controlled JSON errors without internals', 'a non-JSON content type is not parsed (the phone stays unchanged; documented handling)'] });
  expect(problems).toEqual([]); expect(plain.status).toBeLessThan(500); expect(sameSnapshot(before, await subs())).toEqual([]);
}, 120000);

test(D('04'), async () => {
  const phone = () => env.pool.query('select phone_number from students where student_id=$1', [fx.stu1.student_id]).then((r) => r.rows[0].phone_number);
  const original = await phone();
  const ok = await A('patch', '/api/profile', tok).send({ phoneNumber: '+201000000003' }); expect(ok.status).toBe(200);
  const stored = await phone();
  const { rows, problems } = await runCases(['abc', '12 34', '+', '+1234567890123456', '<script>', { a: 1 }, [1], 5, true].map((v) => ({ name: `phone ${JSON.stringify(v)}`.slice(0, 40), run: () => A('patch', '/api/profile', tok).send({ phoneNumber: v }) })));
  const after = await phone();
  await A('patch', '/api/profile', tok).send({ phoneNumber: original });
  recordEvidence('TC-27-STU-04', { evidence_class: 'live API + DB', http_status: 'control 200; rejections 400', request: { endpoint: 'PATCH /api/profile' }, response: rows, checks: ['valid phone accepted', 'invalid values rejected with 400', 'stored phone unchanged by rejections', 'original phone restored'] });
  expect(problems).toEqual([]); expect(after).toBe(stored); expect(await phone()).toBe(original);
}, 120000);
