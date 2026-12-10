// Shared Group 04 harness (file upload and storage security). Reuses the Group 03 harness (verified test config, per-portal backend,
// real sign-in, recording/replaying API proxy, evidence helpers) and adds synthetic G04- fixtures and Storage API helpers.
// Everything created here is synthetic: G04- semester/courses, objects under the fixture's section/assignment prefixes and g04-probe/.
// Storage is addressed through the isolated test project's Storage API (service role, test project only) for READ-ONLY verification and for
// the synthetic probe/sentinel objects; the application itself always writes through its own backend.
import crypto from 'node:crypto';
import { ctxInit, startPortal, login, api, flushEnvRetries, recordEvidence, brief, stopAll, slim, q, sleep, signInRetry, safeError, removeObjects, runCases } from '../../03-input-validation/lib/g03.mjs';

export { ctxInit, startPortal, login, api, flushEnvRetries, recordEvidence, brief, stopAll, slim, q, sleep, signInRetry, safeError, removeObjects, runCases };
export const rid = () => crypto.randomBytes(3).toString('hex').toUpperCase();
export const MIB = 1024 * 1024;
export const LIMIT = 10 * MIB; // 10485760: application (multer) and bucket limit

const HDR = Buffer.from('%PDF-1.4\n'); const TRL = Buffer.from('trailer<</Root 1 0 R/Size 4>>\n%%EOF\n');
/** Harmless synthetic, structurally WELL-FORMED one-page PDF of EXACTLY `size` bytes (catalog, pages, page, trailer; whitespace padding; no active content).
 *  Since the F-G04-02 fix the portals parse uploaded PDFs, so valid-upload tests need a document a real PDF parser accepts. */
export function makePdf(size = 400, note = 'g04 synthetic') {
  const head = Buffer.concat([HDR, Buffer.from('% ' + note + '\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n')]);
  if (size <= head.length + TRL.length) return Buffer.concat([head, TRL]).subarray(0, size);
  return Buffer.concat([head, Buffer.alloc(size - head.length - TRL.length, 0x20), TRL]);
}
/** The OLD synthetic file: PDF signature + padding + EOF marker, not a parseable document (used for the content-validation negative tests). */
export function makeSigOnlyPdf(size = 400, note = 'g04 signature only') {
  const head = Buffer.from('%PDF-1.4\n% ' + note + '\n1 0 obj<<>>endobj\ntrailer<<>>'); const trl = Buffer.from('\n%%EOF\n');
  return Buffer.concat([head, Buffer.alloc(Math.max(0, size - head.length - trl.length), 0x20), trl]);
}
export const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---------- Storage API (test project only; service role) ----------
const H = (cfg, extra = {}) => ({ apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, ...extra });
const enc = (key) => key.split('/').map(encodeURIComponent).join('/');
export async function bucketConfig(cfg) {
  const r = await fetch(`${cfg.apiUrl}/storage/v1/bucket`, { headers: H(cfg) });
  return (await r.json()).filter((b) => ['course-materials', 'student-submissions'].includes(b.id));
}
export async function storageList(cfg, bucket, prefix) {
  const r = await fetch(`${cfg.apiUrl}/storage/v1/object/list/${bucket}`, { method: 'POST', headers: H(cfg, { 'content-type': 'application/json' }), body: JSON.stringify({ prefix, limit: 1000, offset: 0 }) });
  if (!r.ok) return [];
  return r.json();
}
/** Every object key (recursive) under a prefix with its size: [{key,size}] sorted. */
export async function storageTree(cfg, bucket, prefix) {
  const out = [];
  const walk = async (p) => {
    for (const e of await storageList(cfg, bucket, p)) {
      if (e.id === null || e.id === undefined) await walk(`${p}/${e.name}`); else out.push({ key: `${p}/${e.name}`, size: Number(e.metadata?.size ?? -1), mime: e.metadata?.mimetype });
    }
  };
  await walk(prefix.replace(/\/$/, ''));
  return out.sort((a, b) => a.key.localeCompare(b.key));
}
export async function storageInfo(cfg, bucket, key) {
  const r = await fetch(`${cfg.apiUrl}/storage/v1/object/info/${bucket}/${enc(key)}`, { headers: H(cfg) });
  return r.ok ? r.json() : null;
}
export async function storageGet(cfg, bucket, key) {
  const r = await fetch(`${cfg.apiUrl}/storage/v1/object/authenticated/${bucket}/${enc(key)}`, { headers: H(cfg) });
  return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
}
export async function storagePut(cfg, bucket, key, buf, contentType = 'application/pdf') {
  const r = await fetch(`${cfg.apiUrl}/storage/v1/object/${bucket}/${enc(key)}`, { method: 'POST', headers: H(cfg, { 'content-type': contentType, 'x-upsert': 'false' }), body: buf });
  return { status: r.status, body: await r.text().then((t) => t.slice(0, 300)) };
}
export async function storageAnon(cfg, pathAfterStorage) {
  const r = await fetch(`${cfg.apiUrl}/storage/v1/${pathAfterStorage}`, { headers: { apikey: cfg.env.TEST_SUPABASE_ANON_KEY } });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, startsWithPdf: buf.subarray(0, 5).toString() === '%PDF-', bytes: buf.length };
}
export async function removeKeys(cfg, bucket, keys) { if (keys.length) await removeObjects(cfg, keys.map((k) => [bucket, k])); }

// ---------- synthetic fixture (G04-) ----------
export async function makeFixture(pool, tag = rid()) {
  const c = await pool.connect();
  const fx = { tag };
  try {
    await c.query('BEGIN');
    const staff = async (email) => (await c.query('select s.staff_id from staff s join users u on u.user_id=s.user_id where lower(u.email)=lower($1)', [email])).rows[0].staff_id;
    const student = async (email) => (await c.query('select st.student_id, u.user_id from students st join users u on u.user_id=st.user_id where lower(u.email)=lower($1)', [email])).rows[0];
    fx.staff = { lec: await staff('k.mostafa@campuscore.test'), lec2: await staff('l.nabil@campuscore.test'), lab: await staff('o.fathy@campuscore.test'), lab2: await staff('n.adel@campuscore.test') };
    fx.stu1 = await student('student1@campuscore.test'); fx.stu2 = await student('student2@campuscore.test'); fx.stu3 = await student('student3@campuscore.test');
    fx.semesterId = (await c.query("insert into semesters (name, start_date, end_date) values ($1,'2026-09-01','2027-01-31') returning semester_id", [`G04-${tag}`])).rows[0].semester_id;
    for (const n of [1, 2]) {
      const course = (await c.query('insert into courses (semester_id, course_code, title, description) values ($1,$2,$3,$4) returning course_id', [fx.semesterId, `G04-${tag}-${n}`, `G04 synthetic course ${n}`, 'synthetic'])).rows[0].course_id;
      const ls = (await c.query('insert into lecture_sections (course_id, lecturer_staff_id, section_name) values ($1,$2,$3) returning lecture_section_id', [course, n === 1 ? fx.staff.lec : fx.staff.lec2, `G04 L${n}`])).rows[0].lecture_section_id;
      const bs = (await c.query('insert into lab_sections (course_id, lab_teacher_staff_id, section_name) values ($1,$2,$3) returning lab_section_id', [course, n === 1 ? fx.staff.lab : fx.staff.lab2, `G04 B${n}`])).rows[0].lab_section_id;
      fx[`c${n}`] = { courseId: course, ls, bs };
    }
    // course 1: student1 + student3 active, student2 dropped; course 2 (other teachers): nobody enrolled
    for (const [stu, st] of [[fx.stu1, 'active'], [fx.stu2, 'dropped'], [fx.stu3, 'active']]) {
      await c.query('insert into enrollments (student_id, course_id, lecture_section_id, lab_section_id, status) values ($1,$2,$3,$4,$5)', [stu.student_id, fx.c1.courseId, fx.c1.ls, fx.c1.bs, st]);
    }
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  return fx;
}
/** New open assignment (lecture or lab) in fixture course 1; returns its id. */
export async function addAssignment(pool, fx, type = 'lecture', title = 'G04 assignment') {
  const sql = type === 'lecture'
    ? "insert into assignments (course_id, lecture_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,$4,'lecture', now() + interval '7 days') returning assignment_id"
    : "insert into assignments (course_id, lab_section_id, created_by, title, assignment_type, due_at) values ($1,$2,$3,$4,'lab', now() + interval '7 days') returning assignment_id";
  return (await pool.query(sql, [fx.c1.courseId, type === 'lecture' ? fx.c1.ls : fx.c1.bs, type === 'lecture' ? fx.staff.lec : fx.staff.lab, title])).rows[0].assignment_id;
}

/** Child-first removal of everything the G04 fixture (tag) owns, including objects that only exist in Storage (no DB row). */
export async function dropFixture(pool, fx, cfg) {
  const like = `G04-${fx.tag}%`;
  const cids = (await q(pool, 'select c.course_id from courses c join semesters s on s.semester_id=c.semester_id where s.name like $1', [like])).map((r) => r.course_id);
  if (cids.length) {
    const ls = (await q(pool, 'select lecture_section_id id from lecture_sections where course_id = any($1)', [cids])).map((r) => r.id);
    const bs = (await q(pool, 'select lab_section_id id from lab_sections where course_id = any($1)', [cids])).map((r) => r.id);
    const as = (await q(pool, 'select assignment_id id from assignments where course_id = any($1)', [cids])).map((r) => r.id);
    const mat = (await q(pool, 'select storage_key k from course_materials where course_id = any($1)', [cids])).map((r) => r.k);
    const sub = (await q(pool, 'select storage_key k from submissions where assignment_id = any($1)', [as])).map((r) => r.k);
    const orphanM = []; const orphanS = [];
    for (const id of ls) orphanM.push(...(await storageTree(cfg, 'course-materials', `lecture-sections/${id}`)).map((o) => o.key));
    for (const id of bs) orphanM.push(...(await storageTree(cfg, 'course-materials', `lab-sections/${id}`)).map((o) => o.key));
    for (const id of as) orphanS.push(...(await storageTree(cfg, 'student-submissions', `assignment-${id}`)).map((o) => o.key));
    await pool.query('delete from submissions where assignment_id = any($1)', [as]);
    await pool.query('delete from announcements where course_id = any($1)', [cids]);
    await pool.query('delete from course_materials where course_id = any($1)', [cids]);
    await pool.query('delete from assignments where course_id = any($1)', [cids]);
    await pool.query('delete from enrollments where course_id = any($1)', [cids]);
    await pool.query('delete from lecture_sections where course_id = any($1)', [cids]);
    await pool.query('delete from lab_sections where course_id = any($1)', [cids]);
    await pool.query('delete from courses where course_id = any($1)', [cids]);
    await removeKeys(cfg, 'course-materials', [...new Set([...mat, ...orphanM])]);
    await removeKeys(cfg, 'student-submissions', [...new Set([...sub, ...orphanS])]);
  }
  await pool.query('delete from semesters where name like $1', [like]);
}

// ---------- state snapshots used for "rejection leaves nothing behind" ----------
export async function matState(env, kind, sectionId) {
  const col = kind === 'lecture' ? 'lecture_section_id' : 'lab_section_id';
  const rows = (await q(env.pool, `select material_id, storage_key from course_materials where ${col}=$1 order by 1`, [sectionId]));
  const objs = await storageTree(env.cfg, 'course-materials', `${kind === 'lecture' ? 'lecture-sections' : 'lab-sections'}/${sectionId}`);
  return { rows: rows.length, objects: objs.length, keys: rows.map((r) => r.storage_key), objectKeys: objs.map((o) => o.key), sig: JSON.stringify([rows.map((r) => r.storage_key), objs]) };
}
export async function subState(env, assignmentId) {
  const rows = (await q(env.pool, 'select submission_id, student_id, storage_key from submissions where assignment_id=$1 order by 1', [assignmentId]));
  const objs = await storageTree(env.cfg, 'student-submissions', `assignment-${assignmentId}`);
  return { rows: rows.length, objects: objs.length, keys: rows.map((r) => r.storage_key), objectKeys: objs.map((o) => o.key), sig: JSON.stringify([rows.map((r) => [r.student_id, r.storage_key]), objs]) };
}
export const uuidKey = (prefix) => new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.pdf$`);
