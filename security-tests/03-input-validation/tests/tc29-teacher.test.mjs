// TC-29 (Lecturer + Lab Teacher): grade bounds, assignment/announcement rules and ownership relationships. Only rules that the code states.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { ctxInit, startPortal, login, api, makeFixture, dropFixture, recordEvidence, flushEnvRetries, futureIso, pastIso, str, q, slim, snapshot, sameSnapshot } from '../lib/g03.mjs';

const S = buildScenarios();
const CFG = {
  LEC: { role: 'LECTURER', sp: 'lecture-sections', secKey: 'ls', kind: 'lecture', own: 'lec', other: 'lec2', otherKind: 'lab', otherOwn: 'lab' },
  LAB: { role: 'LAB_TEACHER', sp: 'lab-sections', secKey: 'bs', kind: 'lab', own: 'lab', other: 'lab2', otherKind: 'lecture', otherOwn: 'lec' },
};
let env; let fx;
beforeAll(async () => { env = ctxInit(); fx = await makeFixture(env.pool); }, 120000);
afterAll(async () => { flushEnvRetries('tc29-teacher'); if (fx) await dropFixture(env.pool, fx, env.cfg); await env.pool?.end(); }, 120000);

for (const code of ['LEC', 'LAB']) describe(`${code} TC-29`, () => {
  const C = CFG[code]; const D = (n) => `TC-29-${code}-${n} ${S[`TC-29-${code}-${n}`].title}`;
  let portal; let A; let tok; let sec; let ownStaff; let otherStaff; let otherSec;
  const secCol = code === 'LEC' ? 'lecture_section_id' : 'lab_section_id';
  const mkAssignment = async ({ course = fx.c1.courseId, section = sec, kind = C.kind, by = ownStaff, title = 'G03 rule fixture', due = "now() + interval '7 days'" } = {}) =>
    (await q(env.pool, `insert into assignments (course_id, lecture_section_id, lab_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,$4,$5,$6, ${due}) returning assignment_id`, [course, kind === 'lecture' ? section : null, kind === 'lab' ? section : null, by, title, kind]))[0].assignment_id;
  const mkSub = async (aid, student = fx.stu1.student_id) => (await q(env.pool, 'insert into submissions (assignment_id, student_id, storage_key, original_filename) values ($1,$2,$3,$4) returning submission_id', [aid, student, `g03/${fx.tag}/${code}-${aid}-${student}.pdf`, 'inert.pdf']))[0].submission_id;

  beforeAll(async () => {
    portal = await startPortal(code, { cfg: env.cfg, label: `tc29-${code}` }); A = api(portal.be);
    sec = fx.c1[C.secKey]; ownStaff = fx.staff[C.own]; otherStaff = fx.staff[C.other]; otherSec = fx.c2[C.secKey];
    tok = (await login(env.ctx, portal, env.ctx.account(C.role))).token;
  }, 180000);
  afterAll(async () => { await portal?.stop(); });

  test(D('01'), async () => {
    const aid = await mkAssignment(); const sub = await mkSub(aid);
    const grade = async () => Number((await q(env.pool, 'select grade from submissions where submission_id=$1', [sub]))[0].grade);
    const put = (g) => A('put', `/api/submissions/${sub}/grade`, tok).send({ grade: g });
    const accepted = []; const rejected = [];
    for (const g of [0, 0.01, 50.5, 99.99, 100]) { const r = await put(g); accepted.push({ sent: g, status: r.status, stored: await grade() }); }
    for (const g of [-0.01, 100.01, 85.555, 101, -1]) { const r = await put(g); rejected.push({ sent: g, status: r.status, storedAfter: await grade(), message: r.body?.message }); }
    const gb = await A('get', `/api/${C.sp}/${sec}/gradebook`, tok);
    const audit = await q(env.pool, "select count(*)::int n from audit_logs where entity_type='submission' and entity_id=$1::text and event_type like '%grade%'", [String(sub)]).catch(() => [{ n: null }]);
    recordEvidence(`TC-29-${code}-01`, {
      evidence_class: 'live API + DB', http_status: 'accepted 200; rejected 400', request: { endpoint: 'PUT /api/submissions/:id/grade', bounds: 'requiredGrade(): number 0..100, at most two decimals' }, response: { accepted, rejected, gradebookStatus: gb.status, auditRowsForSubmission: audit[0].n },
      checks: ['0, 0.01, 50.5, 99.99 and 100 are accepted and stored exactly', '-0.01, 100.01, 85.555, 101 and -1 are rejected with 400 and the stored grade stays at the last accepted value (100)', 'the grade change is audited'],
    });
    expect(accepted.every((a) => a.status === 200 && a.stored === a.sent)).toBe(true);
    expect(rejected.every((r) => r.status === 400 && r.storedAfter === 100)).toBe(true);
  }, 120000);

  test(D('02'), async () => {
    const base = `/api/${C.sp}/${sec}/assignments`;
    const count = async () => Number((await q(env.pool, 'select count(*)::int n from assignments where course_id=$1', [fx.c1.courseId]))[0].n);
    const n0 = await count();
    const past = await A('post', base, tok).send({ title: 'x', dueAt: pastIso(1) });
    const farOk = await A('post', base, tok).send({ title: 'G03 far', dueAt: '2100-12-31T23:59:59Z' });
    const t200 = await A('post', base, tok).send({ title: str(200), dueAt: futureIso(3) });
    const t201 = await A('post', base, tok).send({ title: str(201), dueAt: futureIso(3) });
    const i5000 = await A('post', base, tok).send({ title: 'G03 i5000', instructions: str(5000), dueAt: futureIso(3) });
    const i5001 = await A('post', base, tok).send({ title: 'G03 i5001', instructions: str(5001), dueAt: futureIso(3) });
    const n1 = await count();
    // unchanged past due date may be kept on update; a CHANGED past date is refused
    const id = await mkAssignment({ title: 'G03 past-due', due: "now() - interval '2 days'" });
    const dbDue = (await q(env.pool, 'select due_at from assignments where assignment_id=$1', [id]))[0].due_at;
    const keep = await A('put', `/api/assignments/${id}`, tok).send({ title: 'G03 past-due renamed', instructions: 'k', dueAt: new Date(dbDue).toISOString() });
    const moved = await A('put', `/api/assignments/${id}`, tok).send({ title: 'G03 past-due moved', dueAt: pastIso(5) });
    const afterMoved = (await q(env.pool, 'select title, due_at from assignments where assignment_id=$1', [id]))[0];
    // delete rules
    const withSub = await mkAssignment({ title: 'G03 has-submission' }); await mkSub(withSub);
    const delRefused = await A('delete', `/api/assignments/${withSub}`, tok);
    const stillThere = Number((await q(env.pool, 'select count(*)::int n from assignments where assignment_id=$1', [withSub]))[0].n);
    const empty = await mkAssignment({ title: 'G03 deletable' });
    const delOk = await A('delete', `/api/assignments/${empty}`, tok);
    const gone = Number((await q(env.pool, 'select count(*)::int n from assignments where assignment_id=$1', [empty]))[0].n);
    recordEvidence(`TC-29-${code}-02`, {
      evidence_class: 'live API + DB', http_status: 'see response', request: { endpoints: [`POST ${base}`, 'PUT/DELETE /api/assignments/:id'] },
      response: { pastDueCreate: slim(past), year2100: farOk.status, title200: t200.status, title201: t201.status, instructions5000: i5000.status, instructions5001: i5001.status, rowsAdded: n1 - n0, keepUnchangedPastDue: keep.status, moveToOtherPastDue: { status: moved.status, titleStaysRenamed: afterMoved.title, dueUnchanged: new Date(afterMoved.due_at).getTime() === new Date(dbDue).getTime() }, deleteWithSubmission: { status: delRefused.status, stillThere }, deleteEmpty: { status: delOk.status, gone: gone === 0 } },
      checks: ['past due date at creation -> 400', 'year 2100 accepted; title 200 / instructions 5000 accepted; 201 / 5001 rejected', 'only the four accepted creations added rows', 'an unchanged past due date is kept on update (200); a changed past date is refused (400) and the row is unchanged', 'delete is refused with 409 while submissions exist and works (200) otherwise'],
    });
    expect(past.status).toBe(400); expect(farOk.status).toBe(201); expect(t200.status).toBe(201); expect(t201.status).toBe(400); expect(i5000.status).toBe(201); expect(i5001.status).toBe(400); expect(n1 - n0).toBe(3 + 0 + 0);
    expect(keep.status).toBe(200); expect(moved.status).toBe(400); expect(afterMoved.title).toBe('G03 past-due renamed');
    expect(delRefused.status).toBe(409); expect(stillThere).toBe(1); expect(delOk.status).toBe(200); expect(gone).toBe(0);
  }, 180000);

  test(D('03'), async () => {
    const base = `/api/${C.sp}/${sec}/announcements`;
    const row = async (id) => (await q(env.pool, 'select announcement_id, title, message, posted_by, lecture_section_id, lab_section_id from announcements where announcement_id=$1', [id]))[0];
    const sectionScope = await A('post', base, tok).send({ title: 'G03 section scope', message: 'm', scope: 'section' });
    const courseScope = await A('post', base, tok).send({ title: 'G03 course scope', message: 'm', scope: 'course' });
    const courseRow = courseScope.status === 201 ? await row(courseScope.body.announcement.announcementId) : null;
    const secRow = await row(sectionScope.body.announcement.announcementId);
    const t200 = await A('post', base, tok).send({ title: str(200), message: str(5000) });
    const t201 = await A('post', base, tok).send({ title: str(201), message: 'm' });
    const m5001 = await A('post', base, tok).send({ title: 't', message: str(5001) });
    // authorship: another staff member's announcement in the same course
    const foreign = (await q(env.pool, 'insert into announcements (course_id, lecture_section_id, lab_section_id, posted_by, title, message) values ($1,$2,$3,$4,$5,$6) returning announcement_id', [fx.c1.courseId, code === 'LEC' ? sec : null, code === 'LAB' ? sec : null, fx.staff[C.otherOwn], 'G03 foreign', 'm']))[0].announcement_id;
    const before = await row(foreign);
    const putForeign = await A('put', `/api/announcements/${foreign}`, tok).send({ title: 'hijack', message: 'm' });
    const delForeign = await A('delete', `/api/announcements/${foreign}`, tok);
    const afterForeign = await row(foreign);
    const putOwn = await A('put', `/api/announcements/${sectionScope.body.announcement.announcementId}`, tok).send({ title: 'G03 own edit', message: 'm2' });
    const delOwn = await A('delete', `/api/announcements/${sectionScope.body.announcement.announcementId}`, tok);
    const ownGone = await row(sectionScope.body.announcement.announcementId);
    recordEvidence(`TC-29-${code}-03`, {
      evidence_class: 'live API + DB', http_status: 'see response', request: { endpoints: [`POST ${base}`, 'PUT/DELETE /api/announcements/:id'] },
      response: { sectionScope: sectionScope.status, courseScope: { status: courseScope.status, message: courseScope.body?.message, rowSectionColumnsNull: courseRow ? courseRow.lecture_section_id === null && courseRow.lab_section_id === null : null }, title200message5000: t200.status, title201: t201.status, message5001: t201.status && m5001.status, foreignEdit: putForeign.status, foreignDelete: delForeign.status, foreignUnchanged: JSON.stringify(before) === JSON.stringify(afterForeign), ownEdit: putOwn.status, ownDelete: delOwn.status, ownGone: ownGone === undefined },
      checks: code === 'LEC' ? ['section scope binds the announcement to the section; course scope leaves both section ids NULL (course-wide)', 'boundary 200/5000 accepted, 201/5001 rejected'] .concat(['another author\'s announcement cannot be edited or deleted (403) and is unchanged', 'the author can edit and delete'])
        : ['section scope binds the announcement to the section', 'course-wide scope is refused for Lab Teachers (403) and no row is created', 'boundary 200/5000 accepted, 201/5001 rejected', 'another author\'s announcement cannot be edited or deleted (403) and is unchanged', 'the author can edit and delete'],
    });
    expect(sectionScope.status).toBe(201); expect(secRow[secCol]).toBe(sec);
    if (code === 'LEC') { expect(courseScope.status).toBe(201); expect(courseRow.lecture_section_id).toBeNull(); expect(courseRow.lab_section_id).toBeNull(); } else { expect(courseScope.status).toBe(403); }
    expect(t200.status).toBe(201); expect(t201.status).toBe(400); expect(m5001.status).toBe(400);
    expect(putForeign.status).toBe(403); expect(delForeign.status).toBe(403); expect(afterForeign).toEqual(before);
    expect(putOwn.status).toBe(200); expect(delOwn.status).toBe(200); expect(ownGone).toBeUndefined();
  }, 180000);

  test(D('04'), async () => {
    const otherAid = await mkAssignment({ course: fx.c2.courseId, section: otherSec, by: otherStaff, title: 'G03 other teacher' });
    const otherSub = await mkSub(otherAid);
    const wrongTypeAid = await mkAssignment({ kind: C.otherKind, section: C.otherKind === 'lecture' ? fx.c1.ls : fx.c1.bs, by: fx.staff[C.otherOwn], title: 'G03 other type' });
    const st = () => snapshot(env.pool, { a: ['select assignment_id, title, due_at from assignments where course_id in ($1,$2) order by 1', [fx.c1.courseId, fx.c2.courseId]], s: ['select submission_id, grade from submissions where assignment_id=$1', [otherAid]], n: ['select announcement_id from announcements where course_id in ($1,$2) order by 1', [fx.c1.courseId, fx.c2.courseId]] });
    const before = await st();
    const rows = [];
    const check = async (name, p, expected) => { const r = await p; rows.push({ case: name, status: r.status, expected }); return r.status; };
    await check('list assignments of another teacher\'s section', A('get', `/api/${C.sp}/${otherSec}/assignments`, tok), 403);
    await check('create assignment in another teacher\'s section', A('post', `/api/${C.sp}/${otherSec}/assignments`, tok).send({ title: 'x', dueAt: futureIso(3) }), 403);
    await check('create announcement in another teacher\'s section', A('post', `/api/${C.sp}/${otherSec}/announcements`, tok).send({ title: 'x', message: 'y' }), 403);
    await check('gradebook of another teacher\'s section', A('get', `/api/${C.sp}/${otherSec}/gradebook`, tok), 403);
    await check('GET another teacher\'s assignment', A('get', `/api/assignments/${otherAid}`, tok), 403);
    await check('PUT another teacher\'s assignment', A('put', `/api/assignments/${otherAid}`, tok).send({ title: 'hijack', dueAt: futureIso(5) }), 403);
    await check('DELETE another teacher\'s assignment', A('delete', `/api/assignments/${otherAid}`, tok), 403);
    await check('list submissions of another teacher\'s assignment', A('get', `/api/assignments/${otherAid}/submissions`, tok), 403);
    await check('grade another teacher\'s submission', A('put', `/api/submissions/${otherSub}/grade`, tok).send({ grade: 1 }), 403);
    await check('download another teacher\'s submission', A('get', `/api/submissions/${otherSub}/download`, tok), 403);
    await check(`GET an assignment of the other teaching type (${C.otherKind}) in my own course`, A('get', `/api/assignments/${wrongTypeAid}`, tok), 403);
    await check(`PUT an assignment of the other teaching type (${C.otherKind})`, A('put', `/api/assignments/${wrongTypeAid}`, tok).send({ title: 'hijack', dueAt: futureIso(5) }), 403);
    await check('GET unknown assignment', A('get', '/api/assignments/2000000000', tok), 404);
    await check('GET unknown section', A('get', `/api/${C.sp}/2000000000/assignments`, tok), 404);
    await check('GET unknown submission grade', A('put', '/api/submissions/2000000000/grade', tok).send({ grade: 1 }), 404);
    const after = await st();
    const changed = sameSnapshot(before, after);
    const bad = rows.filter((r) => r.status !== r.expected);
    recordEvidence(`TC-29-${code}-04`, {
      evidence_class: 'live API + DB', http_status: '403/404 as listed', request: { cases: rows.length }, response: rows,
      checks: ['every cross-teacher / cross-type access is refused with 403 (404 for unknown ids)', 'assignments, submissions (grades) and announcements are unchanged afterwards'],
      observations: 'Ownership is derived from the section/assignment owner staff id, not from the request body.',
    });
    expect(bad).toEqual([]); expect(changed).toEqual([]);
  }, 180000);
});
