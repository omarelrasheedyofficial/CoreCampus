// TC-28 (Lecturer + Lab Teacher): mass assignment. Protected columns are compared in the DATABASE before/after an authorized, otherwise
// valid request that also carries unexpected protected properties. Positive control = the legitimate fields were applied.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { ctxInit, startPortal, login, api, makeFixture, dropFixture, recordEvidence, flushEnvRetries, futureIso, TINY_PDF, q } from '../lib/g03.mjs';

const S = buildScenarios();
const CFG = {
  LEC: { role: 'LECTURER', sp: 'lecture-sections', secKey: 'ls', kind: 'lecture', own: 'lec', other: 'lec2', otherSecKey: 'ls', email: 'k.mostafa@campuscore.test' },
  LAB: { role: 'LAB_TEACHER', sp: 'lab-sections', secKey: 'bs', kind: 'lab', own: 'lab', other: 'lab2', otherSecKey: 'bs', email: 'o.fathy@campuscore.test' },
};
let env; let fx;
beforeAll(async () => { env = ctxInit(); fx = await makeFixture(env.pool); }, 120000);
afterAll(async () => { flushEnvRetries('tc28-teacher'); if (fx) await dropFixture(env.pool, fx, env.cfg); await env.pool?.end(); }, 120000);

for (const code of ['LEC', 'LAB']) describe(`${code} TC-28`, () => {
  const C = CFG[code]; const D = (n) => `TC-28-${code}-${n} ${S[`TC-28-${code}-${n}`].title}`;
  let portal; let A; let tok; let sec; let ownStaff; let otherStaff; let otherSec; let otherCourse;
  beforeAll(async () => {
    portal = await startPortal(code, { cfg: env.cfg, label: `tc28-${code}` }); A = api(portal.be);
    sec = fx.c1[C.secKey]; ownStaff = fx.staff[C.own]; otherStaff = fx.staff[C.other]; otherSec = fx.c2[C.otherSecKey]; otherCourse = fx.c2.courseId;
    tok = (await login(env.ctx, portal, env.ctx.account(C.role))).token;
  }, 180000);
  afterAll(async () => { await portal?.stop(); });

  const secCol = code === 'LEC' ? 'lecture_section_id' : 'lab_section_id';
  const otherCol = code === 'LEC' ? 'lab_section_id' : 'lecture_section_id';
  const diff = (a, b) => Object.keys(a).filter((k) => String(a[k]) !== String(b[k]));

  test(D('01'), async () => {
    const extras = { createdBy: otherStaff, created_by: otherStaff, courseId: otherCourse, course_id: otherCourse, lectureSectionId: fx.c2.ls, labSectionId: fx.c2.bs, lecture_section_id: fx.c2.ls, lab_section_id: fx.c2.bs, sectionId: otherSec, type: code === 'LEC' ? 'lab' : 'lecture', assignmentType: code === 'LEC' ? 'lab' : 'lecture', assignment_type: code === 'LEC' ? 'lab' : 'lecture', createdAt: '2000-01-01T00:00:00Z', assignmentId: 2000000000, submissionCount: 99 };
    const post = await A('post', `/api/${C.sp}/${sec}/assignments`, tok).send({ title: 'G03 mass create', instructions: 'inert', dueAt: futureIso(9), ...extras });
    expect(post.status).toBe(201);
    const id = post.body.assignment.assignmentId;
    const prot = `select assignment_id, course_id, lecture_section_id, lab_section_id, created_by, assignment_type, created_at < now() - interval '1 hour' as backdated from assignments where assignment_id=$1`;
    const row1 = (await q(env.pool, prot, [id]))[0];
    const upd = await A('put', `/api/assignments/${id}`, tok).send({ title: 'G03 mass update', instructions: 'inert 2', dueAt: futureIso(11), ...extras });
    expect(upd.status).toBe(200);
    const row2 = (await q(env.pool, prot + '', [id]))[0];
    const full = (await q(env.pool, 'select title, instructions from assignments where assignment_id=$1', [id]))[0];
    const expectRow = { course_id: fx.c1.courseId, [secCol]: sec, [otherCol]: null, created_by: ownStaff, assignment_type: C.kind, backdated: false };
    recordEvidence(`TC-28-${code}-01`, {
      evidence_class: 'live API + DB', http_status: '201 / 200', request: { endpoints: [`POST /api/${C.sp}/:id/assignments`, 'PUT /api/assignments/:id'], unexpectedProperties: Object.keys(extras) },
      response: { afterCreate: row1, afterUpdate: row2, appliedLegitimateFields: full }, checks: ['request accepted: unknown properties are ignored (documented handling)', 'course, section, creator, type, id and created_at are the server-derived values after create AND after update', 'legitimate fields (title, instructions) were applied'],
    });
    for (const [k, v] of Object.entries(expectRow)) { expect(row1[k], `create ${k}`).toEqual(v); expect(row2[k], `update ${k}`).toEqual(v); }
    expect(row2.assignment_id).not.toBe(2000000000); expect(full.title).toBe('G03 mass update');
  }, 120000);

  test(D('02'), async () => {
    const extras = { postedBy: otherStaff, posted_by: otherStaff, courseId: otherCourse, course_id: otherCourse, lectureSectionId: fx.c2.ls, labSectionId: fx.c2.bs, lecture_section_id: fx.c2.ls, lab_section_id: fx.c2.bs, createdAt: '2000-01-01T00:00:00Z', announcementId: 2000000000 };
    const post = await A('post', `/api/${C.sp}/${sec}/announcements`, tok).send({ title: 'G03 mass ann', message: 'inert', ...extras });
    expect(post.status).toBe(201);
    const id = post.body.announcement.announcementId;
    const prot = `select announcement_id, course_id, lecture_section_id, lab_section_id, posted_by, created_at < now() - interval '1 hour' as backdated from announcements where announcement_id=$1`;
    const row1 = (await q(env.pool, prot, [id]))[0];
    const upd = await A('put', `/api/announcements/${id}`, tok).send({ title: 'G03 mass ann 2', message: 'inert 2', ...extras, scope: 'course' });
    expect(upd.status).toBe(200);
    const row2 = (await q(env.pool, prot, [id]))[0];
    const full = (await q(env.pool, 'select title, message from announcements where announcement_id=$1', [id]))[0];
    const expectRow = { course_id: fx.c1.courseId, [secCol]: sec, [otherCol]: null, posted_by: ownStaff, backdated: false };
    recordEvidence(`TC-28-${code}-02`, {
      evidence_class: 'live API + DB', http_status: '201 / 200', request: { endpoints: [`POST /api/${C.sp}/:id/announcements`, 'PUT /api/announcements/:id'], unexpectedProperties: Object.keys(extras).concat('scope (update)') },
      response: { afterCreate: row1, afterUpdate: row2, appliedLegitimateFields: full },
      checks: ['author, course, section binding, id and created_at are server-derived after create and after update', 'a scope property on UPDATE does not widen the announcement (the update path never reads it)', 'legitimate fields applied'],
    });
    for (const [k, v] of Object.entries(expectRow)) { expect(row1[k], `create ${k}`).toEqual(v); expect(row2[k], `update ${k}`).toEqual(v); }
    expect(full.title).toBe('G03 mass ann 2');
  }, 120000);

  test(D('03'), async () => {
    const aid = (await q(env.pool, "insert into assignments (course_id, lecture_section_id, lab_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,$4,'G03 grade mass','" + C.kind + "', now() + interval '7 days') returning assignment_id", [fx.c1.courseId, code === 'LEC' ? sec : null, code === 'LAB' ? sec : null, ownStaff]))[0].assignment_id;
    const other = (await q(env.pool, "insert into assignments (course_id, lecture_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,'G03 other','lecture', now() + interval '7 days') returning assignment_id", [fx.c2.courseId, fx.c2.ls, fx.staff.lec2]))[0].assignment_id;
    const sub = (await q(env.pool, 'insert into submissions (assignment_id, student_id, storage_key, original_filename, submitted_at) values ($1,$2,$3,$4, now() - interval \'1 day\') returning submission_id', [aid, fx.stu1.student_id, `g03/${fx.tag}/mass-${code}.pdf`, 'inert.pdf']))[0].submission_id;
    const cols = 'submission_id, assignment_id, student_id, storage_key, original_filename, submitted_at, graded_by_staff_id, graded_at < now() - interval \'1 hour\' as graded_backdated, grade, feedback';
    const before = (await q(env.pool, `select ${cols} from submissions where submission_id=$1`, [sub]))[0];
    const extras = { gradedBy: otherStaff, graded_by_staff_id: otherStaff, gradedAt: '2000-01-01T00:00:00Z', graded_at: '2000-01-01T00:00:00Z', studentId: fx.stu2.student_id, student_id: fx.stu2.student_id, assignmentId: other, assignment_id: other, submittedAt: '2000-01-01T00:00:00Z', storageKey: 'attacker/key.pdf', storage_key: 'attacker/key.pdf', originalFilename: 'evil.html', submissionId: 2000000000 };
    const r = await A('put', `/api/submissions/${sub}/grade`, tok).send({ grade: 77.5, feedback: 'inert', ...extras });
    expect(r.status).toBe(200);
    const after = (await q(env.pool, `select ${cols} from submissions where submission_id=$1`, [sub]))[0];
    const changed = Object.keys(before).filter((k) => String(before[k]) !== String(after[k]));
    recordEvidence(`TC-28-${code}-03`, {
      evidence_class: 'live API + DB', http_status: '200', request: { endpoint: 'PUT /api/submissions/:id/grade', unexpectedProperties: Object.keys(extras) },
      response: { before, after, changedColumns: changed }, checks: ['only grade, feedback, graded_by_staff_id (= the caller) and graded_at (= now) changed', 'student, assignment, storage key, original filename and submitted_at are unchanged', 'the grader is the authenticated staff member, not the supplied gradedBy'],
    });
    expect(changed.sort()).toEqual(['feedback', 'grade', 'graded_backdated', 'graded_by_staff_id'].sort());
    expect(after.graded_by_staff_id).toBe(ownStaff); expect(after.graded_backdated).toBe(false); expect(Number(after.grade)).toBe(77.5);
    expect([after.student_id, after.assignment_id, after.storage_key, after.original_filename].join('|')).toBe([before.student_id, before.assignment_id, before.storage_key, before.original_filename].join('|'));
  }, 120000);

  test(D('04'), async () => {
    const up = await A('post', `/api/${C.sp}/${sec}/materials`, tok).field('title', 'G03 mass material').attach('file', TINY_PDF, { filename: 'inert.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    const id = up.body.material.materialId;
    const cols = 'material_id, course_id, lecture_section_id, lab_section_id, uploaded_by, storage_key, original_filename, mime_type, file_size, created_at, title';
    const before = (await q(env.pool, `select ${cols} from course_materials where material_id=$1`, [id]))[0];
    const extras = { storageKey: 'attacker/key.pdf', storage_key: 'attacker/key.pdf', mimeType: 'text/html', mime_type: 'text/html', fileSize: 1, file_size: 1, originalFilename: 'evil.html', lectureSectionId: fx.c2.ls, labSectionId: fx.c2.bs, lecture_section_id: fx.c2.ls, uploadedBy: otherStaff, uploaded_by: otherStaff, courseId: otherCourse, materialId: 2000000000 };
    const r = await A('patch', `/api/materials/${id}`, tok).send({ title: 'G03 mass renamed', ...extras });
    expect(r.status).toBe(200);
    const after = (await q(env.pool, `select ${cols} from course_materials where material_id=$1`, [id]))[0];
    const changed = Object.keys(before).filter((k) => String(before[k]) !== String(after[k]));
    recordEvidence(`TC-28-${code}-04`, {
      evidence_class: 'live API + DB', http_status: '200', request: { endpoint: 'PATCH /api/materials/:id', unexpectedProperties: Object.keys(extras) }, response: { changedColumns: changed, title: after.title },
      checks: ['only the title column changed', 'storage key, MIME type, size, file name, section/course binding and uploader are unchanged'],
    });
    expect(changed).toEqual(['title']);
  }, 120000);

  test(D('05'), async () => {
    const acct = env.ctx.account(C.role);
    const snap = async () => ({
      user: (await q(env.pool, 'select user_id, auth_user_id, full_name, email, is_active from users where lower(email)=lower($1)', [acct.email]))[0],
      roles: (await q(env.pool, 'select r.role_name from user_roles ur join roles r on r.role_id=ur.role_id join users u on u.user_id=ur.user_id where lower(u.email)=lower($1) order by 1', [acct.email])).map((r) => r.role_name),
      staff: (await q(env.pool, 'select s.staff_id, s.employee_number, s.department, s.academic_title, s.phone_number from staff s join users u on u.user_id=s.user_id where lower(u.email)=lower($1)', [acct.email]))[0],
    });
    const before = await snap();
    const extras = { fullName: 'G03 Intruder', full_name: 'G03 Intruder', email: 'g03-intruder@campuscore.test', roles: ['admin'], isActive: false, is_active: false, employeeNumber: 'G03-EMP', department: 'G03', academicTitle: 'G03', staffId: 2000000000, userId: 2000000000, authUserId: '00000000-0000-0000-0000-000000000000' };
    const r = await A('patch', '/api/profile', tok).send({ phoneNumber: '+201000000004', ...extras });
    expect(r.status).toBe(200);
    const after = await snap();
    await A('patch', '/api/profile', tok).send({ phoneNumber: before.staff.phone_number });
    const restored = (await snap()).staff.phone_number;
    const changed = ['user', 'roles', 'staff'].flatMap((k) => (JSON.stringify(before[k]) !== JSON.stringify(after[k]) ? [k] : []));
    recordEvidence(`TC-28-${code}-05`, {
      evidence_class: 'live API + DB', http_status: '200', request: { endpoint: 'PATCH /api/profile', unexpectedProperties: Object.keys(extras) }, response: { before: { ...before, staff: { ...before.staff } }, after: { staff: after.staff }, changedGroups: changed },
      checks: ['only staff.phone_number changed', 'name, e-mail, active flag, roles, employee number, department, title and ids unchanged', 'original phone restored'],
    });
    expect(changed).toEqual(['staff']);
    expect({ ...after.staff, phone_number: before.staff.phone_number }).toEqual(before.staff); expect(after.staff.phone_number).toBe('+201000000004'); expect(restored).toBe(before.staff.phone_number);
  }, 120000);
});
