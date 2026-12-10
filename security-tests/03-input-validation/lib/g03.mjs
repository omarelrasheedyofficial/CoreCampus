// Shared Group 03 harness: verified test config, per-portal backend, synthetic fixtures, state snapshots, evidence helpers.
// Everything created here is synthetic, tagged with the "G03-" prefix and removed again (cleanup.mjs is the safety net).
import crypto from 'node:crypto';
import request from 'supertest';
import { startBackend, stopAll, loadVerifiedTestConfig } from '../../shared/launch/servers.mjs';
import { testContext } from '../../shared/helpers/supa.mjs';
import { startMailSink } from '../../shared/helpers/mail-sink.mjs';
import { recordEvidence, brief } from '../../shared/helpers/evidence.mjs';

export { recordEvidence, brief, stopAll, startMailSink };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const MARKER = '<img src=x onerror="window.__g03_xss=1"><script>window.__g03_xss=1</script>'; // inert: only sets a local flag if it ever executed
// Minimal but WELL-FORMED PDF (catalog, page tree, one page, valid xref). The Group 04 control (structural PDF check with pdf.js) rejects the earlier stub
// that had no catalog/pages, so positive controls need a document that really parses. Still inert: no JavaScript, no actions.
const buildTinyPdf = () => { const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>']; let b = '%PDF-1.4\n'; const off = []; objs.forEach((o, k) => { off.push(b.length); b += `${k + 1} 0 obj\n${o}\nendobj\n`; }); const x = b.length; b += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`; return Buffer.from(b); };
export const TINY_PDF = buildTinyPdf();
export const rid = () => crypto.randomBytes(3).toString('hex').toUpperCase(); // e.g. 3FA9C1 (A-F0-9: valid inside a course code)

export function ctxInit() {
  const ctx = testContext();
  return { ctx, cfg: loadVerifiedTestConfig(), pool: ctx.pool() };
}

export async function signInRetry(ctx, email, password) {
  for (let i = 0; i < 3; i++) {
    const r = await ctx.signIn(email, password);
    if (r.status !== 429) return r;
    await sleep(65000);
  }
  throw new Error('sign-in rate limited');
}

/** One real backend per portal for the whole file; sink only for Admin. */
export async function startPortal(code, { cfg, label }) {
  let sink = null;
  if (code === 'ADM') sink = await startMailSink();
  const be = await startBackend(code, { cfg, label: `g03-${label}`, mailSinkUrl: sink?.url });
  return { be, sink, async stop() { await stopAll([be]); await sink?.stop(); } };
}

/** Signs in a synthetic account and (Admin only) completes the real e-mail OTP step through the loopback sink. */
export async function login(ctx, portal, account, { admin = false } = {}) {
  const r = await signInRetry(ctx, account.email, account.password);
  if (r.status !== 200) throw new Error(`sign-in failed for ${account.email} (${r.status})`);
  const token = r.body.access_token;
  const claims = ctx.decode(token);
  if (admin) {
    const H = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const before = portal.sink.count(account.email);
    const send = await fetch(`${portal.be.url}/api/auth/email-otp/send`, { method: 'POST', headers: H, body: '{}' });
    if (send.status !== 200 || portal.sink.count(account.email) !== before + 1) throw new Error(`OTP send failed (${send.status}) ${send.status === 200 ? "" : (await send.text()).slice(0, 160)}`);
    const ver = await fetch(`${portal.be.url}/api/auth/email-otp/verify`, { method: 'POST', headers: H, body: JSON.stringify({ code: portal.sink.peekCode(account.email) }) });
    if (ver.status !== 200) throw new Error(`OTP verify failed (${ver.status})`);
  }
  return { token, authUserId: claims.sub, sessionId: claims.session_id, email: account.email };
}

/** Supertest wrapper with transparent replay. The chain is recorded and replayed so a request can be re-sent when the ENVIRONMENT
 *  (not the application logic) fails: the backend's per-request session check calls the Supabase REST API, and a transient
 *  "fetch failed" there is answered 503 "Unable to validate session." Retries are counted and reported in the evidence. */
export const envRetries = { count: 0, cases: [] };
export const api = (be) => (method, path, token) => {
  const calls = [];
  const build = () => {
    let r = request(be.url)[method](path);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    for (const [name, args] of calls) r = r[name](...args);
    return r;
  };
  const run = async () => {
    let res;
    for (let i = 0; i < 4; i++) {
      res = await build();
      if (!(res.status === 503 && /Unable to validate session/.test(res.body?.message ?? ''))) return res;
      envRetries.count++; envRetries.cases.push(`${method.toUpperCase()} ${path.slice(0, 60)}`);
      await sleep(1500);
    }
    return res;
  };
  const proxy = new Proxy({}, {
    get(_, prop) {
      if (prop === 'then') return (ok, bad) => run().then(ok, bad);
      if (prop === 'catch') return (bad) => run().catch(bad);
      return (...args) => { calls.push([prop, args]); return proxy; };
    },
  });
  return proxy;
};

export const slim = (res) => ({ status: res.status, contentType: res.headers?.['content-type'], body: typeof res.body === 'object' && Object.keys(res.body ?? {}).length ? res.body : String(res.text ?? '').slice(0, 200) });

/** A rejection is "safe" when it is a controlled 4xx JSON error with a message and no internals. */
export const LEAK_RE = /\bat\s+\S+\s+\(|node_modules|\.js:\d+|\bSELECT\s+\S+.*\bFROM\b|INSERT INTO|UPDATE \w+ SET|violates|constraint|\bpg_|ECONN|\bstack\b|Unexpected token|SyntaxError|TypeError|duplicate key|invalid input syntax|out of range for type|relation "/;
export function safeError(res, { statuses = [400], label = '' } = {}) {
  const problems = [];
  if (!statuses.includes(res.status)) problems.push(`${label} status ${res.status} not in ${statuses.join('/')}`);
  const ct = String(res.headers?.['content-type'] ?? '');
  if (!/application\/json/.test(ct)) problems.push(`${label} content-type ${ct}`);
  if (typeof res.body?.message !== 'string') problems.push(`${label} no message`);
  const text = JSON.stringify(res.body ?? {});
  if (LEAK_RE.test(text)) problems.push(`${label} internal detail in body: ${text.slice(0, 160)}`);
  if (res.body && ('stack' in res.body || 'detail' in res.body)) problems.push(`${label} stack/detail key`);
  return problems;
}

/** Runs cases [{name, run: async () => res, expect: (res)=>bool|string[]}], records rows, returns problems list. */
export async function runCases(cases, { statuses = [400] } = {}) {
  const rows = []; const problems = [];
  for (const c of cases) {
    const res = await c.run();
    const p = c.statuses === 'any' ? [] : safeError(res, { statuses: c.statuses ?? statuses, label: c.name });
    rows.push({ case: c.name, status: res.status, message: typeof res.body?.message === 'string' ? res.body.message.slice(0, 100) : undefined, ok: p.length === 0 });
    problems.push(...p);
  }
  return { rows, problems };
}

// ---------- DB snapshots ----------
export const q = async (pool, sql, params = []) => (await pool.query(sql, params)).rows;
export async function snapshot(pool, queries) {
  const out = {};
  for (const [k, [sql, params]] of Object.entries(queries)) out[k] = JSON.stringify(await q(pool, sql, params ?? []));
  return out;
}
export const sameSnapshot = (a, b) => Object.keys(a).filter((k) => a[k] !== b[k]);

// ---------- synthetic fixture (created in the test DB, tagged G03-) ----------
export async function makeFixture(pool, tag = rid()) {
  const c = await pool.connect();
  const fx = { tag };
  try {
    await c.query('BEGIN');
    const staff = async (email) => (await c.query('select s.staff_id from staff s join users u on u.user_id=s.user_id where lower(u.email)=lower($1)', [email])).rows[0].staff_id;
    const student = async (email) => (await c.query('select st.student_id, u.user_id from students st join users u on u.user_id=st.user_id where lower(u.email)=lower($1)', [email])).rows[0];
    fx.staff = { lec: await staff('k.mostafa@campuscore.test'), lec2: await staff('l.nabil@campuscore.test'), lab: await staff('o.fathy@campuscore.test'), lab2: await staff('n.adel@campuscore.test') };
    fx.stu1 = await student('student1@campuscore.test'); fx.stu2 = await student('student2@campuscore.test'); fx.stu3 = await student('student3@campuscore.test');
    fx.semesterId = (await c.query("insert into semesters (name, start_date, end_date) values ($1,'2026-09-01','2027-01-31') returning semester_id", [`G03-${tag}`])).rows[0].semester_id;
    for (const n of [1, 2]) {
      const course = (await c.query('insert into courses (semester_id, course_code, title, description) values ($1,$2,$3,$4) returning course_id', [fx.semesterId, `G03-${tag}-${n}`, `G03 synthetic course ${n}`, 'synthetic'])).rows[0].course_id;
      const ls = (await c.query('insert into lecture_sections (course_id, lecturer_staff_id, section_name) values ($1,$2,$3) returning lecture_section_id', [course, n === 1 ? fx.staff.lec : fx.staff.lec2, `G03 L${n}`])).rows[0].lecture_section_id;
      const bs = (await c.query('insert into lab_sections (course_id, lab_teacher_staff_id, section_name) values ($1,$2,$3) returning lab_section_id', [course, n === 1 ? fx.staff.lab : fx.staff.lab2, `G03 B${n}`])).rows[0].lab_section_id;
      fx[`c${n}`] = { courseId: course, ls, bs };
    }
    // course 1: student1 active (lecture + lab), student2 dropped; course 2 (other teachers): nobody enrolled
    await c.query("insert into enrollments (student_id, course_id, lecture_section_id, lab_section_id, status) values ($1,$2,$3,$4,'active')", [fx.stu1.student_id, fx.c1.courseId, fx.c1.ls, fx.c1.bs]);
    await c.query("insert into enrollments (student_id, course_id, lecture_section_id, lab_section_id, status) values ($1,$2,$3,$4,'dropped')", [fx.stu2.student_id, fx.c1.courseId, fx.c1.ls, fx.c1.bs]);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  return fx;
}

/** Removes every row/object this fixture (and G03-prefixed leftovers of this tag) owns, child-first. */
export async function dropFixture(pool, fx, cfg) {
  const like = `G03-${fx.tag}%`;
  const cids = (await q(pool, 'select c.course_id from courses c join semesters s on s.semester_id=c.semester_id where s.name like $1', [like])).map((r) => r.course_id);
  if (cids.length) {
    const objs = [
      ...(await q(pool, 'select storage_key k from submissions where assignment_id in (select assignment_id from assignments where course_id = any($1))', [cids])).map((r) => ['student-submissions', r.k]),
      ...(await q(pool, 'select storage_key k from course_materials where course_id = any($1)', [cids])).map((r) => ['course-materials', r.k]),
    ];
    await pool.query('delete from submissions where assignment_id in (select assignment_id from assignments where course_id = any($1))', [cids]);
    await pool.query('delete from announcements where course_id = any($1)', [cids]);
    await pool.query('delete from course_materials where course_id = any($1)', [cids]);
    await pool.query('delete from assignments where course_id = any($1)', [cids]);
    await pool.query('delete from enrollments where course_id = any($1)', [cids]);
    await pool.query('delete from lecture_sections where course_id = any($1)', [cids]);
    await pool.query('delete from lab_sections where course_id = any($1)', [cids]);
    await pool.query('delete from courses where course_id = any($1)', [cids]);
    await removeObjects(cfg, objs);
  }
  await pool.query('delete from semesters where name like $1', [like]);
}

export async function removeObjects(cfg, objs) {
  const by = {}; for (const [b, k] of objs) (by[b] ??= []).push(k);
  for (const [bucket, prefixes] of Object.entries(by)) {
    await fetch(`${cfg.apiUrl}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes }) }).catch(() => {});
  }
}

export const futureIso = (days = 7) => new Date(Date.now() + days * 86400000).toISOString();
export const pastIso = (days = 7) => new Date(Date.now() - days * 86400000).toISOString();
export const str = (n, ch = 'a') => ch.repeat(n);

/** Writes how many requests had to be re-sent because of the transient environment 503 (see api()). */
import fs from 'node:fs';
import path from 'node:path';
export function flushEnvRetries(name) {
  const dir = process.env.SECURITY_EVIDENCE_DIR; if (!dir || !envRetries.count) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `env-retries-${name}.json`), JSON.stringify({ note: 'requests re-sent after a transient 503 "Unable to validate session." (backend -> Supabase REST fetch failed); not an application result', ...envRetries }, null, 2));
}

/** Removes synthetic users (e-mail g03-*) created through the Admin API, including their Auth accounts. */
export async function dropSyntheticUsers(pool, cfg) {
  const us = await pool.query("select user_id, auth_user_id from users where email like 'g03-%'").then((r) => r.rows).catch(() => []);
  for (const u of us) {
    await pool.query('delete from user_roles where user_id=$1', [u.user_id]);
    await pool.query('delete from submissions where student_id in (select student_id from students where user_id=$1)', [u.user_id]);
    await pool.query('delete from enrollments where student_id in (select student_id from students where user_id=$1)', [u.user_id]);
    await pool.query('delete from students where user_id=$1', [u.user_id]); await pool.query('delete from staff where user_id=$1', [u.user_id]);
    await pool.query('delete from users where user_id=$1', [u.user_id]);
    await fetch(`${cfg.apiUrl}/auth/v1/admin/users/${u.auth_user_id}`, { method: 'DELETE', headers: { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY}` } }).catch(() => {});
  }
  return us.length;
}
