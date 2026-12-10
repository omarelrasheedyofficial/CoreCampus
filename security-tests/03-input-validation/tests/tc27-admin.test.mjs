// TC-27 (Admin portal): live API + DB behind the real e-mail OTP step (loopback sink, no bypass).
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { ctxInit, startPortal, login, api, runCases, snapshot, sameSnapshot, makeFixture, dropFixture, recordEvidence, flushEnvRetries, rid, str, slim } from '../lib/g03.mjs';

const S = buildScenarios();
const D = (n) => `TC-27-ADM-${n} ${S[`TC-27-ADM-${n}`].title}`;
const PW = 'G03!Probe-Pass-42xQ';
let env; let fx; let portal; let A; let tok; let target; let tag;
const usersState = (extra = {}) => snapshot(env.pool, {
  users: ["select user_id, full_name, email, is_active from users where email like 'g03-%' order by 1", []],
  usersTotal: ['select count(*)::int n from users', []],
  authUsers: ["select count(*)::int n from auth.users where email like 'g03-%'", []],
  roles: ["select ur.user_id, ur.role_id from user_roles ur join users u on u.user_id=ur.user_id where u.email like 'g03-%' order by 1,2", []],
  ...extra,
});

beforeAll(async () => {
  env = ctxInit(); tag = rid(); fx = await makeFixture(env.pool, tag);
  portal = await startPortal('ADM', { cfg: env.cfg, label: 'tc27-adm' }); A = api(portal.be);
  tok = (await login(env.ctx, portal, env.ctx.account('ADMIN'), { admin: true })).token;
  const r = await A('post', '/api/users', tok).send({ fullName: 'G03 Target', email: `g03-${tag.toLowerCase()}-t@campuscore.test`, password: PW, roles: ['student'], studentProfile: { universityId: `G03${tag}`, major: 'Synthetic', academicYear: 2 } });
  if (r.status !== 201) throw new Error(`fixture user creation failed: ${r.status} ${JSON.stringify(r.body)}`);
  target = r.body.user;
}, 240000);
afterAll(async () => {
  flushEnvRetries('tc27-admin');
  await portal?.stop();
  // synthetic users created through the API (and their Auth accounts)
  const us = await env.pool.query("select user_id, auth_user_id from users where email like 'g03-%'").then((r) => r.rows).catch(() => []);
  for (const u of us) {
    await env.pool.query('delete from user_roles where user_id=$1', [u.user_id]); await env.pool.query('delete from enrollments where student_id in (select student_id from students where user_id=$1)', [u.user_id]);
    await env.pool.query('delete from students where user_id=$1', [u.user_id]); await env.pool.query('delete from staff where user_id=$1', [u.user_id]);
    await env.pool.query('delete from users where user_id=$1', [u.user_id]);
    await fetch(`${env.cfg.apiUrl}/auth/v1/admin/users/${u.auth_user_id}`, { method: 'DELETE', headers: { apikey: env.cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}` } }).catch(() => {});
  }
  if (fx) await dropFixture(env.pool, fx, env.cfg);
  await env.pool?.end();
}, 180000);

test(D('01'), async () => {
  const post = (b) => A('post', '/api/users', tok).send(b);
  const ok = { fullName: 'G03 Valid', email: `g03-${tag.toLowerCase()}-ok@campuscore.test`, password: PW, roles: ['admin'] };
  const email = (n) => `g03-${tag.toLowerCase()}-${n}@campuscore.test`;
  const bad = [
    ['empty object', {}], ['fullName missing', { ...ok, fullName: undefined }], ['fullName null', { ...ok, fullName: null }], ['fullName empty', { ...ok, fullName: '' }], ['fullName number', { ...ok, fullName: 5 }],
    ['fullName 151 chars', { ...ok, fullName: str(151), email: email('a') }], ['email missing', { ...ok, email: undefined }], ['email invalid', { ...ok, email: 'not-an-email' }], ['email no domain dot', { ...ok, email: 'a@b' }],
    ['email 256 chars', { ...ok, email: `${str(250)}@x.test` }], ['email number', { ...ok, email: 5 }], ['email array', { ...ok, email: [email('b')] }], ['password missing', { ...ok, password: undefined, email: email('c') }],
    ['password too short', { ...ok, password: 'Ab1!', email: email('d') }], ['password number', { ...ok, password: 123456789012, email: email('e') }], ['roles missing', { ...ok, roles: undefined, email: email('f') }],
    ['roles empty array', { ...ok, roles: [], email: email('g') }], ['roles string', { ...ok, roles: 'admin', email: email('h') }], ['roles unknown value', { ...ok, roles: ['superuser'], email: email('i') }],
    ['roles number entry', { ...ok, roles: [1], email: email('j') }], ['roles null', { ...ok, roles: null, email: email('k') }], ['student role without profile', { ...ok, roles: ['student'], email: email('l') }],
    ['student academicYear 0', { ...ok, roles: ['student'], email: email('m'), studentProfile: { universityId: `G03${tag}1`, academicYear: 0 } }],
    ['student academicYear 8', { ...ok, roles: ['student'], email: email('n'), studentProfile: { universityId: `G03${tag}2`, academicYear: 8 } }],
    ['student academicYear 3.5', { ...ok, roles: ['student'], email: email('o'), studentProfile: { universityId: `G03${tag}3`, academicYear: 3.5 } }],
    ['student universityId 31 chars', { ...ok, roles: ['student'], email: email('p'), studentProfile: { universityId: str(31) } }],
    ['student phone letters', { ...ok, roles: ['student'], email: email('q'), studentProfile: { universityId: `G03${tag}4`, phoneNumber: 'abc' } }],
    ['lecturer role without staff profile', { ...ok, roles: ['lecturer'], email: email('r') }], ['staff employeeNumber 31 chars', { ...ok, roles: ['lab_teacher'], email: email('s'), staffProfile: { employeeNumber: str(31) } }],
    ['staffProfile not an object', { ...ok, roles: ['lecturer'], email: email('t'), staffProfile: 'x' }],
  ];
  const before = await usersState();
  const { rows, problems } = await runCases(bad.map(([name, b]) => ({ name, run: () => post(b) })));
  const changed = sameSnapshot(before, await usersState());
  const control = await post(ok); // positive control after the rejections
  const afterOk = await env.pool.query('select email, is_active from users where lower(email)=$1', [ok.email]);
  recordEvidence('TC-27-ADM-01', {
    evidence_class: 'live API + DB (OTP-verified Admin session)', http_status: 'rejections 400; positive control 201', request: { endpoint: 'POST /api/users', cases: bad.length }, response: { rejections: rows, positiveControl: { status: control.status } },
    checks: [`${bad.length} invalid create requests rejected with controlled 400 JSON errors`, 'no users row, role row or Auth account was created by any rejected request (users, user_roles, auth.users compared)', 'valid request creates the account (201)'],
  });
  expect(problems).toEqual([]); expect(changed).toEqual([]); expect(control.status).toBe(201); expect(afterOk.rowCount).toBe(1);
}, 240000);

test(D('02'), async () => {
  const name = `G03-${tag}-SEM`;
  const sem = () => snapshot(env.pool, { s: ["select semester_id, name, start_date, end_date from semesters where name like 'G03-%' order by 1", []], n: ['select count(*)::int n from semesters', []] });
  const good = { name, startDate: '2027-02-01', endDate: '2027-06-01' };
  const bad = [
    ['empty object', {}], ['name missing', { ...good, name: undefined }], ['name null', { ...good, name: null }], ['name empty', { ...good, name: '' }], ['name number', { ...good, name: 5 }], ['name 61 chars', { ...good, name: str(61) }],
    ['startDate missing', { ...good, startDate: undefined }], ['startDate null', { ...good, startDate: null }], ['startDate Feb 30', { ...good, startDate: '2027-02-30' }], ['startDate 2-digit year', { ...good, startDate: '27-02-01' }],
    ['startDate month 13', { ...good, startDate: '2027-13-01' }], ['startDate number', { ...good, startDate: 20270201 }], ['endDate garbage', { ...good, endDate: 'soon' }], ['endDate == startDate', { ...good, endDate: good.startDate }],
    ['endDate before startDate', { ...good, endDate: '2027-01-01' }], ['date with time part', { ...good, startDate: '2027-02-01T00:00:00Z' }], ['2027-02-29 (no leap day)', { ...good, endDate: '2027-02-29' }],
  ];
  const before = await sem();
  const { rows, problems } = await runCases(bad.map(([n, b]) => ({ name: `create: ${n}`, run: () => A('post', '/api/semesters', tok).send(b) })));
  const changedCreate = sameSnapshot(before, await sem());
  const ok = await A('post', '/api/semesters', tok).send(good); expect(ok.status).toBe(201);
  const id = ok.body.semester.semesterId; const mid = await sem();
  const upd = await runCases(bad.filter(([n]) => !/empty object/.test(n)).map(([n, b]) => ({ name: `update: ${n}`, run: () => A('put', `/api/semesters/${id}`, tok).send(b) })));
  const changedUpdate = sameSnapshot(mid, await sem());
  recordEvidence('TC-27-ADM-02', {
    evidence_class: 'live API + DB', http_status: 'rejections 400; positive control 201', request: { endpoints: ['POST /api/semesters', 'PUT /api/semesters/:id'] }, response: { create: rows, update: upd.rows },
    checks: [`${bad.length} invalid create and ${upd.rows.length} invalid update requests rejected with 400`, 'semester table unchanged after the rejections (before/after snapshot)', 'valid semester accepted (201)'],
  });
  expect(problems).toEqual([]); expect(upd.problems).toEqual([]); expect(changedCreate).toEqual([]); expect(changedUpdate).toEqual([]);
}, 240000);

test(D('03'), async () => {
  const good = { semesterId: fx.semesterId, code: `g03-${tag}-N`, title: 'G03 course', description: 'inert' };
  const crs = () => snapshot(env.pool, { c: ['select course_id, course_code, title, description, is_archived from courses where semester_id=$1 order by 1', [fx.semesterId]] });
  const bad = [
    ['empty object', {}], ['semesterId missing', { ...good, semesterId: undefined }], ['semesterId text', { ...good, semesterId: 'abc' }], ['semesterId negative', { ...good, semesterId: -1 }], ['semesterId overflow', { ...good, semesterId: 2147483648 }],
    ['semesterId non-existent', { ...good, semesterId: 2000000000 }], ['semesterId array', { ...good, semesterId: [fx.semesterId, 1] }], ['code missing', { ...good, code: undefined }], ['code empty', { ...good, code: '' }], ['code 1 char', { ...good, code: 'a' }],
    ['code with space', { ...good, code: 'ab cd' }], ['code with symbol', { ...good, code: 'ab!' }], ['code 21 chars', { ...good, code: str(21) }], ['code number', { ...good, code: 12345 }], ['title missing', { ...good, title: undefined }],
    ['title null', { ...good, title: null }], ['title 201', { ...good, title: str(201) }], ['description number', { ...good, description: 5 }], ['description 2001', { ...good, description: str(2001) }],
  ];
  const before = await crs();
  const { rows, problems } = await runCases(bad.map(([n, b]) => ({ name: `create: ${n}`, run: () => A('post', '/api/courses', tok).send(b) })), { statuses: [400] });
  const changedCreate = sameSnapshot(before, await crs());
  const ok = await A('post', '/api/courses', tok).send(good); expect(ok.status).toBe(201);
  const id = ok.body.course.courseId; const mid = await crs();
  const updBad = [['isArchived missing', { code: 'G03-X', title: 't' }], ['isArchived "true"', { code: 'G03-X', title: 't', isArchived: 'true' }], ['isArchived null', { code: 'G03-X', title: 't', isArchived: null }], ['isArchived 1', { code: 'G03-X', title: 't', isArchived: 1 }], ...bad.filter(([n]) => /^(code|title|description)/.test(n)).map(([n, b]) => [n, { ...b, isArchived: false }])];
  const upd = await runCases(updBad.map(([n, b]) => ({ name: `update: ${n}`, run: () => A('put', `/api/courses/${id}`, tok).send(b) })));
  const missing = await runCases([{ name: 'update: unknown course id', run: () => A('put', '/api/courses/2000000000', tok).send({ code: 'G03-Y', title: 't', isArchived: false }), statuses: [404] }, { name: 'get: course id abc', run: () => A('get', '/api/courses/abc', tok), statuses: [400] }]);
  const changedUpdate = sameSnapshot(mid, await crs());
  recordEvidence('TC-27-ADM-03', {
    evidence_class: 'live API + DB', http_status: 'rejections 400/404; positive control 201', request: { endpoints: ['POST /api/courses', 'PUT /api/courses/:id'] }, response: { create: rows, update: upd.rows.concat(missing.rows) },
    checks: [`${bad.length} invalid create and ${upd.rows.length} invalid update requests rejected`, 'course table unchanged after the rejections', 'valid course accepted (201); lower-case code is normalised to upper case (documented)'],
    observations: 'semesterId given as an array [id, 1] is coerced by String()/Number() in requiredId(); see report note H-G03-2 on id type coercion.',
  });
  expect(problems).toEqual([]); expect(upd.problems).toEqual([]); expect(missing.problems).toEqual([]); expect(changedCreate).toEqual([]); expect(changedUpdate).toEqual([]);
}, 240000);

test(D('04'), async () => {
  const sec = () => snapshot(env.pool, { l: ['select lecture_section_id, section_name, lecturer_staff_id from lecture_sections where course_id=$1 order by 1', [fx.c2.courseId]], b: ['select lab_section_id, section_name, lab_teacher_staff_id from lab_sections where course_id=$1 order by 1', [fx.c2.courseId]] });
  const path = (kind) => `/api/courses/${fx.c2.courseId}/sections/${kind}`;
  const before = await sec();
  const bad = [
    ['kind invalid', 'banana', { staffId: fx.staff.lec }], ['kind numeric', '5', { staffId: fx.staff.lec }], ['staffId missing', 'lecture', {}], ['staffId null', 'lecture', { staffId: null }], ['staffId empty', 'lecture', { staffId: '' }],
    ['staffId text', 'lecture', { staffId: 'abc' }], ['staffId negative', 'lecture', { staffId: -1 }], ['staffId zero', 'lecture', { staffId: 0 }], ['staffId overflow', 'lecture', { staffId: 2147483648 }], ['staffId non-existent', 'lecture', { staffId: 2000000000 }],
    ['lab teacher used as lecturer', 'lecture', { staffId: fx.staff.lab }], ['lecturer used as lab teacher', 'lab', { staffId: fx.staff.lec }], ['sectionName 51 chars', 'lecture', { staffId: fx.staff.lec, sectionName: str(51) }],
    ['sectionName number', 'lecture', { staffId: fx.staff.lec, sectionName: 5 }],
  ];
  const { rows, problems } = await runCases(bad.map(([n, k, b]) => ({ name: `create: ${n}`, run: () => A('post', path(k), tok).send(b) })));
  const ids = await runCases([{ name: 'create: course id abc', run: () => A('post', '/api/courses/abc/sections/lecture', tok).send({ staffId: fx.staff.lec }), statuses: [400] }, { name: 'create: course id unknown', run: () => A('post', '/api/courses/2000000000/sections/lecture', tok).send({ staffId: fx.staff.lec }), statuses: [404] }]);
  const changed = sameSnapshot(before, await sec());
  const ok = await A('post', path('lecture'), tok).send({ staffId: fx.staff.lec, sectionName: 'G03 extra' }); expect(ok.status).toBe(201);
  const sid = ok.body.section.sectionId; const mid = await sec();
  const updBad = [['sectionName missing', { staffId: fx.staff.lec }], ['staffId missing', { sectionName: 'x' }], ['sectionName 51', { sectionName: str(51), staffId: fx.staff.lec }], ['staffId wrong role', { sectionName: 'x', staffId: fx.staff.lab }], ['staffId text', { sectionName: 'x', staffId: 'abc' }]];
  const upd = await runCases(updBad.map(([n, b]) => ({ name: `update: ${n}`, run: () => A('put', `/api/sections/lecture/${sid}`, tok).send(b) })));
  const kind = await runCases([{ name: 'update: kind invalid', run: () => A('put', `/api/sections/banana/${sid}`, tok).send({ sectionName: 'x', staffId: fx.staff.lec }), statuses: [400] }]);
  const changedUpd = sameSnapshot(mid, await sec());
  recordEvidence('TC-27-ADM-04', {
    evidence_class: 'live API + DB', http_status: 'rejections 400/404; positive control 201', request: { endpoints: ['POST /api/courses/:id/sections/:kind', 'PUT /api/sections/:kind/:id'] }, response: { create: rows.concat(ids.rows), update: upd.rows.concat(kind.rows) },
    checks: ['invalid kind, staff, name and ids rejected', 'lecture_sections and lab_sections unchanged after the rejections', 'valid section accepted (201)'],
  });
  expect(problems).toEqual([]); expect(ids.problems).toEqual([]); expect(upd.problems).toEqual([]); expect(kind.problems).toEqual([]); expect(changed).toEqual([]); expect(changedUpd).toEqual([]);
}, 240000);

test(D('05'), async () => {
  const enr = () => snapshot(env.pool, { e: ['select enrollment_id, student_id, lecture_section_id, lab_section_id, status from enrollments where course_id in ($1,$2) order by 1', [fx.c1.courseId, fx.c2.courseId]] });
  const base = `/api/courses/${fx.c1.courseId}/enrollments`;
  const before = await enr();
  const bad = [
    ['studentId missing', {}], ['studentId null', { studentId: null }], ['studentId text', { studentId: 'abc' }], ['studentId zero', { studentId: 0 }], ['studentId negative', { studentId: -5 }], ['studentId overflow', { studentId: 2147483648 }],
    ['studentId non-existent', { studentId: 2000000000 }], ['studentId object', { studentId: { a: 1 } }], ['lectureSectionId text', { studentId: fx.stu3.student_id, lectureSectionId: 'abc' }],
    ['lectureSectionId of another course', { studentId: fx.stu3.student_id, lectureSectionId: fx.c2.ls }], ['labSectionId of another course', { studentId: fx.stu3.student_id, labSectionId: fx.c2.bs }], ['labSectionId text', { studentId: fx.stu3.student_id, labSectionId: 'x' }],
  ];
  const { rows, problems } = await runCases(bad.map(([n, b]) => ({ name: `create: ${n}`, run: () => A('post', base, tok).send(b) })));
  const changed = sameSnapshot(before, await enr());
  const ok = await A('post', base, tok).send({ studentId: fx.stu3.student_id }); expect(ok.status).toBe(201);
  const eid = ok.body.enrollment.enrollmentId; const mid = await enr();
  const sec = { lectureSectionId: fx.c1.ls, labSectionId: fx.c1.bs };
  const updBad = [['status missing', sec], ['status invalid', { ...sec, status: 'enrolled' }], ['status upper case', { ...sec, status: 'ACTIVE' }], ['status null', { ...sec, status: null }], ['status number', { ...sec, status: 1 }], ['status array', { ...sec, status: ['active'] }],
    ['lecture section missing', { status: 'active' }], ['lecture section of another course', { status: 'active', lectureSectionId: fx.c2.ls }], ['lab section text', { ...sec, status: 'active', labSectionId: 'x' }]];
  const upd = await runCases(updBad.map(([n, b]) => ({ name: `update: ${n}`, run: () => A('put', `/api/enrollments/${eid}`, tok).send(b) })));
  const ids = await runCases([{ name: 'update: unknown enrollment', run: () => A('put', '/api/enrollments/2000000000', tok).send({ ...sec, status: 'active' }), statuses: [404] }, { name: 'update: enrollment id abc', run: () => A('put', '/api/enrollments/abc', tok).send({ ...sec, status: 'active' }), statuses: [400] }]);
  const changedUpd = sameSnapshot(mid, await enr());
  recordEvidence('TC-27-ADM-05', {
    evidence_class: 'live API + DB', http_status: 'rejections 400/404; positive control 201', request: { endpoints: ['POST /api/courses/:id/enrollments', 'PUT /api/enrollments/:id'] }, response: { create: rows, update: upd.rows.concat(ids.rows) },
    checks: ['invalid student/section ids and statuses rejected', 'enrollments unchanged after the rejections', 'valid enrollment accepted (201)'],
  });
  expect(problems).toEqual([]); expect(upd.problems).toEqual([]); expect(ids.problems).toEqual([]); expect(changed).toEqual([]); expect(changedUpd).toEqual([]);
}, 240000);

test(D('06'), async () => {
  const uid = target.userId;
  const st = () => snapshot(env.pool, { u: ['select user_id, full_name, email, is_active from users where user_id=$1', [uid]], r: ['select role_id from user_roles where user_id=$1 order by 1', [uid]], s: ['select university_id, major, academic_year, phone_number from students where user_id=$1', [uid]] });
  const before = await st();
  const cases = [
    ...[['missing', {}], ['empty', { fullName: '' }], ['151 chars', { fullName: str(151) }], ['number', { fullName: 5 }], ['null', { fullName: null }]].map(([n, b]) => ({ name: `PATCH fullName ${n}`, run: () => A('patch', `/api/users/${uid}`, tok).send(b) })),
    ...[['missing', {}], ['string "true"', { isActive: 'true' }], ['null', { isActive: null }], ['number 1', { isActive: 1 }]].map(([n, b]) => ({ name: `PATCH status ${n}`, run: () => A('patch', `/api/users/${uid}/status`, tok).send(b) })),
    ...[['missing', {}], ['empty array', { roles: [] }], ['string', { roles: 'admin' }], ['unknown', { roles: ['nope'] }], ['number entry', { roles: [1] }], ['null', { roles: null }], ['object', { roles: { a: 1 } }]].map(([n, b]) => ({ name: `PUT roles ${n}`, run: () => A('put', `/api/users/${uid}/roles`, tok).send(b) })),
    ...[['universityId missing', {}], ['universityId 31 chars', { universityId: str(31) }], ['major 121 chars', { universityId: 'G03X', major: str(121) }], ['academicYear 8', { universityId: 'G03X', academicYear: 8 }], ['academicYear 0', { universityId: 'G03X', academicYear: 0 }], ['academicYear text', { universityId: 'G03X', academicYear: 'x' }], ['phone letters', { universityId: 'G03X', phoneNumber: 'abc' }], ['phone 17 digits', { universityId: 'G03X', phoneNumber: '12345678901234567' }]].map(([n, b]) => ({ name: `PUT student-profile ${n}`, run: () => A('put', `/api/users/${uid}/student-profile`, tok).send(b) })),
    ...[['employeeNumber missing', {}], ['employeeNumber 31', { employeeNumber: str(31) }], ['department 121', { employeeNumber: 'G03E', department: str(121) }], ['academicTitle 61', { employeeNumber: 'G03E', academicTitle: str(61) }]].map(([n, b]) => ({ name: `PUT staff-profile ${n}`, run: () => A('put', `/api/users/${uid}/staff-profile`, tok).send(b) })),
    ...[['search array', '/api/users?search=a&search=b'], ['search 101 chars', `/api/users?search=${str(101)}`], ['role unknown', '/api/users?role=superuser'], ['role array', '/api/users?role=admin&role=student'], ['lookup staff bad role', '/api/users/lookup/staff?role=admin'], ['lookup staff role missing', '/api/users/lookup/staff'], ['lookup students search 101', `/api/users/lookup/students?search=${str(101)}`]].map(([n, p]) => ({ name: `GET ${n}`, run: () => A('get', p, tok) })),
    ...['abc', '-1', '0', '2147483648', '1e3', '5.5'].flatMap((i) => [{ name: `GET user ${i}`, run: () => A('get', `/api/users/${i}`, tok), statuses: [400] }, { name: `PATCH user ${i}`, run: () => A('patch', `/api/users/${i}`, tok).send({ fullName: 'x' }), statuses: [400] }, { name: `PUT roles ${i}`, run: () => A('put', `/api/users/${i}/roles`, tok).send({ roles: ['student'] }), statuses: [400] }]),
    { name: 'GET unknown user id', run: () => A('get', '/api/users/2000000000', tok), statuses: [404] },
  ];
  const { rows, problems } = await runCases(cases);
  const changed = sameSnapshot(before, await st());
  recordEvidence('TC-27-ADM-06', {
    evidence_class: 'live API + DB', http_status: '400/404 as applicable', request: { endpoints: ['PATCH/PUT /api/users/:id/*', 'GET /api/users?search&role', 'GET /api/users/lookup/*'], cases: cases.length }, response: rows,
    checks: ['invalid names, flags, roles, profile fields, query values and path ids rejected with controlled 4xx JSON errors', 'the target user (name, e-mail, status, roles, student profile) is unchanged after all rejections'],
  });
  expect(problems).toEqual([]); expect(changed).toEqual([]);
}, 300000);

test(D('07'), async () => {
  const cases = [
    { name: 'malformed JSON', run: () => A('post', '/api/semesters', tok).set('content-type', 'application/json').send('{"name":'), statuses: [400] },
    { name: 'truncated array JSON', run: () => A('post', '/api/users', tok).set('content-type', 'application/json').send('[{"a":'), statuses: [400] },
    { name: 'text/plain body', run: () => A('post', '/api/semesters', tok).set('content-type', 'text/plain').send('{"name":"x"}'), statuses: [400] },
    { name: 'form-encoded body', run: () => A('post', '/api/semesters', tok).type('form').send('name=x'), statuses: [400] },
    { name: 'oversized body (>100 kB)', run: () => A('post', '/api/courses', tok).send({ title: str(150000) }), statuses: [413] },
    { name: 'unknown route', run: () => A('get', '/api/nope', tok), statuses: [404] },
    { name: 'unsupported method on a known path', run: () => A('delete', '/api/users', tok), statuses: [404] },
    { name: 'deeply nested JSON', run: () => A('post', '/api/semesters', tok).send(JSON.parse(`${'{"a":'.repeat(500)}1${'}'.repeat(500)}`)), statuses: [400] },
    { name: '__proto__ key', run: () => A('post', '/api/semesters', tok).set('content-type', 'application/json').send('{"__proto__":{"admin":true},"name":""}'), statuses: [400] },
  ];
  const before = await usersState();
  const { rows, problems } = await runCases(cases);
  recordEvidence('TC-27-ADM-07', {
    evidence_class: 'live API + DB', http_status: '400/404/413', request: { cases: cases.length }, response: rows,
    checks: ['every malformed/oversized/unknown request returns a controlled JSON error with no stack, SQL or parser detail', 'no user data changed'],
  });
  expect(problems).toEqual([]); expect(sameSnapshot(before, await usersState())).toEqual([]);
}, 240000);

test(D('08'), async () => {
  // The synthetic Admin account has no staff/student profile; Dr. Laila Nabil (lecturer + admin) has a staff profile and uses the Admin portal.
  const acct = { email: 'l.nabil@campuscore.test', password: env.ctx.sharedPassword };
  const t2 = (await login(env.ctx, portal, acct, { admin: true })).token;
  const phone = () => env.pool.query("select phone_number from staff s join users u on u.user_id=s.user_id where lower(u.email)='l.nabil@campuscore.test'").then((r) => r.rows[0].phone_number);
  const original = await phone();
  const noProfile = await A('patch', '/api/profile', tok).send({ phoneNumber: '+201000000002' }); // admin without profile
  const ok = await A('patch', '/api/profile', t2).send({ phoneNumber: '+201000000002' }); expect(ok.status).toBe(200);
  const stored = await phone();
  const { rows, problems } = await runCases(['abc', '12 34', '+', '+1234567890123456', '<script>', { a: 1 }, [1], 5, true].map((v) => ({ name: `phone ${JSON.stringify(v)}`.slice(0, 40), run: () => A('patch', '/api/profile', t2).send({ phoneNumber: v }) })));
  const after = await phone();
  await A('patch', '/api/profile', t2).send({ phoneNumber: original });
  recordEvidence('TC-27-ADM-08', {
    evidence_class: 'live API + DB', http_status: 'control 200; rejections 400', request: { endpoint: 'PATCH /api/profile' }, response: { rejections: rows, adminWithoutProfile: slim(noProfile) },
    checks: ['valid phone accepted', 'invalid values rejected with 400', 'stored phone unchanged by rejections', 'an Admin account without a staff/student profile gets 400 (documented) and nothing is written', 'original phone restored'],
  });
  expect(problems).toEqual([]); expect(after).toBe(stored); expect(noProfile.status).toBe(400); expect(await phone()).toBe(original);
}, 240000);
