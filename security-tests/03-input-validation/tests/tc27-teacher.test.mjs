// TC-27 (Lecturer + Lab Teacher): live API + DB. Every rejection must be a controlled 4xx JSON error AND leave the database unchanged;
// each rejection list is preceded by a positive control proving the same route accepts valid input.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { ctxInit, startPortal, login, api, runCases, snapshot, sameSnapshot, makeFixture, dropFixture, recordEvidence, futureIso, pastIso, str, TINY_PDF, slim, flushEnvRetries } from '../lib/g03.mjs';

const S = buildScenarios();
const CFG = {
  LEC: { role: 'LECTURER', sp: 'lecture-sections', secKey: 'ls', kind: 'lecture', col: 'lecture_section_id', sectionTable: 'lecture_sections' },
  LAB: { role: 'LAB_TEACHER', sp: 'lab-sections', secKey: 'bs', kind: 'lab', col: 'lab_section_id', sectionTable: 'lab_sections' },
};
let env; let fx;
beforeAll(async () => { env = ctxInit(); fx = await makeFixture(env.pool); }, 120000);
afterAll(async () => { flushEnvRetries('tc27-teacher'); if (fx) await dropFixture(env.pool, fx, env.cfg); await env.pool?.end(); }, 120000);

for (const code of ['LEC', 'LAB']) describe(`${code} TC-27`, () => {
  const C = CFG[code]; const D = (n) => `TC-27-${code}-${n} ${S[`TC-27-${code}-${n}`].title}`;
  let portal; let A; let tok; let sec;
  beforeAll(async () => {
    portal = await startPortal(code, { cfg: env.cfg, label: `tc27-${code}` });
    A = api(portal.be); sec = fx.c1[C.secKey];
    tok = (await login(env.ctx, portal, env.ctx.account(C.role))).token;
  }, 180000);
  afterAll(async () => { await portal?.stop(); });

  const counts = (extra = {}) => snapshot(env.pool, {
    assignments: [`select assignment_id, title, instructions, due_at from assignments where course_id=$1 order by 1`, [fx.c1.courseId]],
    announcements: ['select announcement_id, title, message from announcements where course_id=$1 order by 1', [fx.c1.courseId]],
    materials: ['select material_id, title from course_materials where course_id=$1 order by 1', [fx.c1.courseId]],
    ...extra,
  });
  const validAssignment = { title: 'G03 valid', instructions: 'inert', dueAt: futureIso(10) };

  test(D('01'), async () => {
    const path = `/api/${C.sp}/${sec}/assignments`;
    const post = (b, type = 'json') => (type === 'json' ? A('post', path, tok).send(b) : A('post', path, tok).set('content-type', 'text/plain').send(b));
    const ok = await post(validAssignment); // positive control
    expect(ok.status).toBe(201);
    const id = ok.body.assignment.assignmentId;
    const before = await counts();
    const bad = [
      ['empty object', {}], ['title missing', { instructions: 'x', dueAt: futureIso() }], ['title null', { title: null, dueAt: futureIso() }], ['title empty', { title: '', dueAt: futureIso() }],
      ['title whitespace', { title: '   ', dueAt: futureIso() }], ['title number', { title: 123, dueAt: futureIso() }], ['title array', { title: ['a'], dueAt: futureIso() }], ['title object', { title: { a: 1 }, dueAt: futureIso() }],
      ['title 201 chars', { title: str(201), dueAt: futureIso() }], ['dueAt missing', { title: 'x' }], ['dueAt null', { title: 'x', dueAt: null }], ['dueAt empty', { title: 'x', dueAt: '' }],
      ['dueAt garbage', { title: 'x', dueAt: 'not-a-date' }], ['dueAt number', { title: 'x', dueAt: 1893456000000 }], ['dueAt year 1999', { title: 'x', dueAt: '1999-12-31T23:59:59Z' }],
      ['dueAt year 2101', { title: 'x', dueAt: '2101-01-01T00:00:00Z' }], ['dueAt in the past', { title: 'x', dueAt: pastIso(1) }], ['dueAt boolean', { title: 'x', dueAt: true }],
      ['instructions number', { title: 'x', dueAt: futureIso(), instructions: 5 }], ['instructions 5001 chars', { title: 'x', dueAt: futureIso(), instructions: str(5001) }], ['instructions object', { title: 'x', dueAt: futureIso(), instructions: { a: 1 } }],
      ['body is an array', []], ['body is a JSON string', '"abc"'],
    ];
    const cases = bad.map(([name, b]) => ({ name: `create: ${name}`, run: () => post(b) }));
    cases.push({ name: 'create: text/plain body', run: () => post('{"title":"x"}', 'text') });
    const upd = (b) => A('put', `/api/assignments/${id}`, tok).send(b);
    for (const [name, b] of bad.filter(([n]) => !/dueAt in the past|body is a JSON/.test(n))) cases.push({ name: `update: ${name}`, run: () => upd(b) });
    const { rows, problems } = await runCases(cases);
    const after = await counts();
    const changed = sameSnapshot(before, after);
    recordEvidence(`TC-27-${code}-01`, {
      evidence_class: 'live API + DB', http_status: 'positive control 201; all rejections 400', preconditions: `synthetic ${C.kind} section owned by the ${C.role} account; fixture assignment created by the positive control`,
      request: { endpoints: [`POST ${path}`, 'PUT /api/assignments/:id'], cases: cases.length }, response: rows.slice(0, 60), checks: ['positive control accepted (201)', `${cases.length} invalid requests rejected as controlled 400 JSON errors (no stack, SQL or constraint detail)`, `database unchanged after the rejections (tables compared: ${Object.keys(before).join(', ')})`],
    });
    expect(problems).toEqual([]); expect(changed).toEqual([]);
  }, 120000);

  test(D('02'), async () => {
    const path = `/api/${C.sp}/${sec}/announcements`;
    const ok = await A('post', path, tok).send({ title: 'G03 valid', message: 'inert' });
    expect(ok.status).toBe(201);
    const id = ok.body.announcement.announcementId;
    const before = await counts();
    const body = [
      ['empty object', {}], ['title missing', { message: 'm' }], ['message missing', { title: 't' }], ['title null', { title: null, message: 'm' }], ['message null', { title: 't', message: null }],
      ['title empty', { title: '', message: 'm' }], ['message whitespace', { title: 't', message: '   ' }], ['title number', { title: 5, message: 'm' }], ['message array', { title: 't', message: ['m'] }],
      ['title 201', { title: str(201), message: 'm' }], ['message 5001', { title: 't', message: str(5001) }], ['scope invalid', { title: 't', message: 'm', scope: 'everyone' }],
      ['scope number', { title: 't', message: 'm', scope: 1 }], ['scope null', { title: 't', message: 'm', scope: null }], ['scope object', { title: 't', message: 'm', scope: { a: 1 } }],
    ];
    const cases = body.map(([n, b]) => ({ name: `create: ${n}`, run: () => A('post', path, tok).send(b) }));
    for (const [n, b] of body.filter(([n]) => !/scope/.test(n))) cases.push({ name: `update: ${n}`, run: () => A('put', `/api/announcements/${id}`, tok).send(b) });
    const { rows, problems } = await runCases(cases);
    const changed = sameSnapshot(before, await counts());
    recordEvidence(`TC-27-${code}-02`, {
      evidence_class: 'live API + DB', http_status: 'positive control 201; rejections 400', request: { endpoints: [`POST ${path}`, 'PUT /api/announcements/:id'], cases: cases.length }, response: rows,
      checks: ['positive control accepted (201)', 'invalid requests rejected as controlled 400 errors', 'announcement table unchanged after the rejections'],
      observations: 'Unknown scope values are rejected by oneOf(); scope is not read on update (ignored by design).',
    });
    expect(problems).toEqual([]); expect(changed).toEqual([]);
  }, 120000);

  test(D('03'), async () => {
    const sid = (await env.pool.query('insert into assignments (course_id, lecture_section_id, lab_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,$4,$5,$6, now() + interval \'7 days\') returning assignment_id', [fx.c1.courseId, code === 'LEC' ? sec : null, code === 'LAB' ? sec : null, code === 'LEC' ? fx.staff.lec : fx.staff.lab, 'G03 grading fixture', C.kind])).rows[0].assignment_id;
    const sub = (await env.pool.query('insert into submissions (assignment_id, student_id, storage_key, original_filename) values ($1,$2,$3,$4) returning submission_id', [sid, fx.stu1.student_id, `g03/${fx.tag}/${code}.pdf`, 'inert.pdf'])).rows[0].submission_id;
    const state = () => snapshot(env.pool, { sub: ['select grade, feedback, graded_by_staff_id, graded_at from submissions where submission_id=$1', [sub]] });
    const before = await state();
    const put = (b) => A('put', `/api/submissions/${sub}/grade`, tok).send(b);
    const bad = [
      ['grade missing', {}], ['grade null', { grade: null }], ['grade empty string', { grade: '' }], ['grade whitespace', { grade: '   ' }], ['grade text', { grade: 'abc' }], ['grade "NaN"', { grade: 'NaN' }],
      ['grade "Infinity"', { grade: 'Infinity' }], ['grade boolean', { grade: true }], ['grade array', { grade: [50] }], ['grade object', { grade: { v: 50 } }], ['grade "50abc"', { grade: '50abc' }],
       ['grade 85.555', { grade: 85.555 }], ['grade 100.001', { grade: 100.001 }], ['grade 101', { grade: 101 }], ['grade -1', { grade: -1 }], ['grade 1e3', { grade: 1e3 }],
      ['feedback number', { grade: 50, feedback: 5 }], ['feedback object', { grade: 50, feedback: { a: 1 } }], ['feedback 5001', { grade: 50, feedback: str(5001) }],
    ];
    const { rows, problems } = await runCases(bad.map(([name, b]) => ({ name, run: () => put(b) })));
    const unchanged = sameSnapshot(before, await state());
    // lenient inputs: numeric STRINGS are accepted by requiredGrade() (Number(value)); recorded as an observation, never a 5xx
    const lenient = [];
    for (const g of ['85', '1e1', ' 70 ', '0x10']) { const r = await put({ grade: g }); lenient.push({ grade: JSON.stringify(g), status: r.status, stored: (await env.pool.query('select grade from submissions where submission_id=$1', [sub])).rows[0].grade }); }
    const ok = await put({ grade: 91.25, feedback: 'inert feedback' });
    recordEvidence(`TC-27-${code}-03`, {
      evidence_class: 'live API + DB', http_status: 'rejections 400; positive control 200', request: { endpoint: 'PUT /api/submissions/:id/grade' }, response: { rejections: rows, lenientStringGrades: lenient, positiveControl: slim(ok) },
      checks: [`${bad.length} invalid grade/feedback values rejected with 400`, 'stored grade, feedback, grader and timestamp unchanged after all rejections', 'positive control (91.25 + feedback) accepted'],
      observations: 'requiredGrade() converts non-empty numeric strings with Number(): "85", "1e1", " 70 " and "0x10" (=16) are accepted and stored as numbers (documented lenient handling; see report H-G03-3). Booleans, arrays, objects, NaN/Infinity text and empty strings are rejected.',
    });
    expect(problems).toEqual([]); expect(unchanged).toEqual([]);
    expect(ok.status).toBe(200); expect(lenient.every((r) => [200, 400].includes(r.status))).toBe(true);
  }, 120000);

  test(D('04'), async () => {
    const up = (title, { field = 'file', dup = false } = {}) => {
      let r = A('post', `/api/${C.sp}/${sec}/materials`, tok);
      if (title !== undefined) { r = r.field('title', title); if (dup) r = r.field('title', 'second'); }
      return r.attach(field, TINY_PDF, { filename: 'inert.pdf', contentType: 'application/pdf' });
    };
    const ok = await up('G03 material');
    expect(ok.status).toBe(201);
    const id = ok.body.material.materialId;
    const before = await counts();
    const { rows, problems } = await runCases([
      { name: 'upload: title missing', run: () => up(undefined) }, { name: 'upload: title empty', run: () => up('') }, { name: 'upload: title 201', run: () => up(str(201)) },
      { name: 'upload: title sent twice', run: () => up('first', { dup: true }) }, { name: 'upload: wrong file field', run: () => up('ok title', { field: 'doc' }), statuses: [400] },
      ...[['missing', {}], ['empty', { title: '' }], ['201 chars', { title: str(201) }], ['number', { title: 5 }], ['array', { title: ['a'] }], ['null', { title: null }]].map(([n, b]) => ({ name: `rename: title ${n}`, run: () => A('patch', `/api/materials/${id}`, tok).send(b) })),
    ]);
    const changed = sameSnapshot(before, await counts());
    recordEvidence(`TC-27-${code}-04`, {
      evidence_class: 'live API + DB', http_status: 'positive control 201; rejections 400', request: { endpoints: [`POST /api/${C.sp}/:id/materials (multipart)`, 'PATCH /api/materials/:id'] }, response: rows,
      checks: ['valid PDF + title accepted (201)', 'invalid titles / wrong field rejected with controlled 400', 'material rows unchanged after the rejections'],
      observations: 'Only the title and the multipart field name are exercised here; file content, type, size and name handling belong to Group 04.',
    });
    expect(problems).toEqual([]); expect(changed).toEqual([]);
  }, 120000);

  test(D('05'), async () => {
    const badIds = ['abc', '-1', '0', '2147483648', '1e3', '5.5', '%00', 'null', 'undefined', '9'.repeat(30), '١٢٣'];
    const cases = [];
    for (const i of badIds) {
      const enc = encodeURIComponent(i);
      cases.push({ name: `GET section ${i}`, run: () => A('get', `/api/${C.sp}/${enc}/assignments`, tok), statuses: [400, 404] });
      cases.push({ name: `GET assignment ${i}`, run: () => A('get', `/api/assignments/${enc}`, tok), statuses: [400, 404] });
      cases.push({ name: `PUT grade ${i}`, run: () => A('put', `/api/submissions/${enc}/grade`, tok).send({ grade: 5 }), statuses: [400, 404] });
      cases.push({ name: `PUT announcement ${i}`, run: () => A('put', `/api/announcements/${enc}`, tok).send({ title: 't', message: 'm' }), statuses: [400, 404] });
      cases.push({ name: `PATCH material ${i}`, run: () => A('patch', `/api/materials/${enc}`, tok).send({ title: 't' }), statuses: [400, 404] });
    }
    cases.push({ name: 'malformed JSON', run: () => A('post', `/api/${C.sp}/${sec}/assignments`, tok).set('content-type', 'application/json').send('{"title":'), statuses: [400] });
    cases.push({ name: 'oversized body (>100 kB)', run: () => A('post', `/api/${C.sp}/${sec}/announcements`, tok).send({ title: 't', message: str(150000) }), statuses: [413] });
    cases.push({ name: 'unknown route', run: () => A('get', '/api/nope', tok), statuses: [404] });
    cases.push({ name: 'query array on list', run: () => A('get', `/api/${C.sp}/${sec}/assignments?x[]=1&x[]=2`, tok), statuses: 'any' });
    const before = await counts();
    const { rows, problems } = await runCases(cases);
    const arrayList = rows.find((r) => r.case === 'query array on list');
    recordEvidence(`TC-27-${code}-05`, {
      evidence_class: 'live API + DB', http_status: '400/404/413 as applicable', request: { cases: cases.length, ids: badIds }, response: rows.slice(0, 70),
      checks: ['non-numeric, negative, zero, overflow, exponent, decimal, null-byte and unicode ids rejected with 400/404 (never 500)', 'malformed JSON -> 400 "Invalid JSON body."; >100 kB -> 413; unknown route -> 404 JSON', 'unknown query parameters ignored (list returns normally)', 'database unchanged'],
    });
    expect(problems).toEqual([]); expect(arrayList.status).toBe(200); expect(sameSnapshot(before, await counts())).toEqual([]);
  }, 180000);

  test(D('06'), async () => {
    const phone = () => env.pool.query('select phone_number from staff where staff_id=$1', [code === 'LEC' ? fx.staff.lec : fx.staff.lab]).then((r) => r.rows[0].phone_number);
    const ok = await A('patch', '/api/profile', tok).send({ phoneNumber: '+201000000001' });
    expect(ok.status).toBe(200);
    const stored = await phone();
    const { rows, problems } = await runCases(['abc', '12 34', '+', '+1234567890123456', '٠١٢٣', '1-2', '<script>', { a: 1 }, [1], 5, true].map((v) => ({ name: `phone ${JSON.stringify(v)}`.slice(0, 40), run: () => A('patch', '/api/profile', tok).send({ phoneNumber: v }) })));
    const after = await phone();
    const nul = await A('patch', '/api/profile', tok).send({ phoneNumber: null });
    const cleared = await phone();
    await A('patch', '/api/profile', tok).send({ phoneNumber: null });
    recordEvidence(`TC-27-${code}-06`, {
      evidence_class: 'live API + DB', http_status: 'control 200; rejections 400', request: { endpoint: 'PATCH /api/profile' }, response: { rejections: rows, nullClears: { status: nul.status, stored: cleared } },
      checks: ['valid phone accepted', 'invalid values rejected with 400', 'stored phone unchanged after rejections', 'null/empty clears the phone (documented optional field)'],
    });
    expect(problems).toEqual([]); expect(after).toBe(stored); expect(nul.status).toBe(200); expect(cleared).toBeNull();
  }, 120000);
});
