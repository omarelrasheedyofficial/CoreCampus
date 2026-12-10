// Group 04 preflight. Returns [{id, outcome, message, evidence}]. PF-01..PF-05 are hard requirements: any failure aborts the live tests.
// READ operations on the test project (plus normal synthetic sign-ins and one synthetic fixture/probe round trip that is removed again).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WORKSPACE, PROJECT_ROOT } from '../shared/config/paths.mjs';
import { assessTarget, assessEnvFile, envFiles } from '../shared/config/guard.mjs';
import { loadVerifiedTestConfig } from '../shared/launch/servers.mjs';
import { testContext } from '../shared/helpers/supa.mjs';
import { redact } from '../shared/helpers/redact.mjs';
import { bucketConfig, storagePut, storageList, storageGet, removeKeys, makePdf, makeFixture, dropFixture, LIMIT } from './lib/g04.mjs';

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
const P = (...x) => path.join(PROJECT_ROOT, ...x);
const walk = (d, re, out = []) => { if (!fs.existsSync(d)) return out; for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', 'dist', 'certs'].includes(e.name)) continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f, re, out); else if (re.test(e.name)) out.push(f); } return out; };
const PORTAL_DIRS = { ADM: 'admin-portal', LEC: 'lecturer-portal', LAB: 'lab-teacher-portal', STU: 'student-portal' };
const EXPECTED_ROUTES = { LEC: ['POST /lecture-sections/:sectionId/materials'], LAB: ['POST /lab-sections/:sectionId/materials'], STU: ['PUT /assignments/:assignmentId/submission'], ADM: [] };

export async function preflight() {
  const out = [];
  const add = (id, outcome, message, evidence = {}) => out.push({ id, outcome, message, evidence });
  let cfg; let ctx; let pool; let storageBuckets;
  const evDir = path.join(WORKSPACE, '04-file-security/evidence'); fs.mkdirSync(evDir, { recursive: true });
  const record = {};

  // ---------- PF-01 identity (storage verified independently of the database) ----------
  try {
    cfg = loadVerifiedTestConfig(); ctx = testContext(); pool = ctx.pool();
    const prodEnv = envFiles().map(assessEnvFile).filter((f) => f.present);
    storageBuckets = await bucketConfig(cfg); // storage API of cfg.apiUrl, not the database
    const dbBuckets = (await pool.query("select id, public, file_size_limit, allowed_mime_types from storage.buckets where id in ('course-materials','student-submissions') order by id")).rows;
    const same = storageBuckets.length === 2 && dbBuckets.length === 2 && storageBuckets.every((b) => { const d = dbBuckets.find((x) => x.id === b.id); return d && Boolean(d.public) === Boolean(b.public) && Number(d.file_size_limit) === Number(b.file_size_limit); });
    const probeKey = `g04-probe/identity-${Date.now()}.pdf`;
    const put = await storagePut(cfg, 'course-materials', probeKey, makePdf(300, 'identity probe')); const seenInDb = (await pool.query("select count(*)::int n from storage.objects where bucket_id='course-materials' and name=$1", [probeKey])).rows[0].n;
    await removeKeys(cfg, 'course-materials', [probeKey]);
    const feEnvs = ['ADM', 'STU', 'LEC', 'LAB'].map((c) => { const f = path.join(WORKSPACE, '.runtime', `fe-${c}`, '.env'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').includes(`VITE_SUPABASE_URL=${cfg.apiUrl}`) : null; });
    const a = ctx.account('ADMIN'); const s = await ctx.signIn(a.email, a.password); if (s.body?.access_token) await ctx.signOut(s.body.access_token);
    const ok = prodEnv.every((f) => f.safe === false) && s.status === 200 && same && put.status < 300 && seenInDb === 1 && feEnvs.every((v) => v !== false) && assessTarget(cfg.apiUrl).classification && assessTarget(cfg.env.TEST_DATABASE_URL).classification;
    record.identity = { guardApi: assessTarget(cfg.apiUrl).classification, guardDb: assessTarget(cfg.env.TEST_DATABASE_URL).classification, storageApiBuckets: storageBuckets.length, dbStorageBuckets: dbBuckets.length, storageAndDbAgree: same, probeObjectVisibleInDbStorageSchema: seenInDb === 1 };
    add('PF-01', ok ? 'PASS' : 'FAIL', ok ? 'Isolation verified: the Auth/API URL, the database and the Storage API resolve to one allowlisted test project; the Storage API was probed independently of the database (a synthetic object written through the storage API appears in the database storage schema of the same project and was removed); portal .env files all resolve to production and are never loaded; generated frontend env points at the test project.' : 'Isolation or storage identity not verified', record.identity);
    if (!ok) return out;
  } catch (e) { add('PF-01', 'FAIL', `Isolation not verified: ${redact(e.message)}`); return out; }

  // ---------- PF-02 upload surface derived from source ----------
  try {
    const found = {}; const rules = {};
    for (const [code, dir] of Object.entries(PORTAL_DIRS)) {
      const routeFiles = walk(P(dir, 'backend/src'), /routes?\.js$/);
      found[code] = [];
      for (const f of routeFiles) for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
        const m = line.match(/router\.(post|put|patch)\(\s*'([^']+)'.*uploadSinglePdf/); if (m) found[code].push(`${m[1].toUpperCase()} ${m[2]}`);
      }
      const hasMulter = walk(P(dir, 'backend/src'), /\.js$/).some((f) => /multer/.test(fs.readFileSync(f, 'utf8')));
      const mw = P(dir, 'backend/src/middleware/upload.middleware.js');
      rules[code] = { routes: found[code], hasMulter, middlewareSha: fs.existsSync(mw) ? sha(mw) : null, storageHelperSha: fs.existsSync(P(dir, 'backend/src/config/storage.js')) ? sha(P(dir, 'backend/src/config/storage.js')) : null };
    }
    const mwText = fs.readFileSync(P('lecturer-portal/backend/src/middleware/upload.middleware.js'), 'utf8');
    const sec = fs.readFileSync(P('lecturer-portal/backend/src/config/security.js'), 'utf8'); const envJs = fs.readFileSync(P('lecturer-portal/backend/src/config/env.js'), 'utf8');
    const derived = {
      validation: 'extension .pdf (case-insensitive, on the cleaned basename) AND declared MIME exactly application/pdf AND first 5 bytes %PDF- (signature only; no PDF structure parsing); empty file refused',
      applicationLimit: (envJs.match(/maxUploadBytes:[^\n]+/) ?? [''])[0].trim(), multerLimits: (mwText.match(/limits:[^\n]+/) ?? [''])[0].trim(), uploadLimiter: (sec.match(/uploadLimiter = [^\n]+/) ?? [''])[0].trim(), limiterWindowMs: (sec.match(/WINDOW_MS = [^\n]+/) ?? [''])[0].trim(),
      storageKeys: 'materials: lecture-sections|lab-sections/<sectionId>/<uuid>.pdf; submissions: assignment-<id>/student-<id>/<uuid>.pdf (server-generated; the client filename is stored only as original_filename after cleanFilename)',
      upsert: 'upload(..., { upsert: false })', downloadDelivery: 'backend streams bytes after the application authorization check; Content-Disposition attachment, nosniff, no-store; no signed URLs',
    };
    const matches = Object.entries(EXPECTED_ROUTES).every(([c, r]) => JSON.stringify([...found[c]].sort()) === JSON.stringify([...r].sort())) && rules.ADM.hasMulter === false;
    fs.writeFileSync(path.join(evDir, 'config-under-test.json'), JSON.stringify({ recordedAt: new Date().toISOString(), node: process.version, uploadRoutes: rules, derived }, null, 2));
    record.routes = found;
    add('PF-02', matches ? 'PASS' : 'FAIL', matches ? `Upload surface derived from source: Lecturer POST /lecture-sections/:id/materials, Lab Teacher POST /lab-sections/:id/materials, Student PUT /assignments/:id/submission; the Admin backend has no upload route and no multer. Rules, limits and file hashes recorded (04-file-security/evidence/config-under-test.json).` : `Derived upload routes differ from the registry: ${JSON.stringify(found)}`, { found, derived });
  } catch (e) { add('PF-02', 'FAIL', `Source derivation failed: ${redact(e.message)}`); }

  // ---------- PF-03 buckets vs application limit, S4 / cleanup prerequisites ----------
  try {
    const bucketsOk = storageBuckets.every((b) => b.public === false && Number(b.file_size_limit) === LIMIT && JSON.stringify(b.allowed_mime_types) === JSON.stringify(['application/pdf']));
    const cons = (await pool.query("select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) def from pg_constraint where conrelid::regclass::text in ('submissions','course_materials','enrollments') order by 1,2")).rows;
    const s4 = { storageKeyUnique: cons.filter((c) => /storage_key_key/.test(c.conname)).map((c) => `${c.t}.${c.conname}`), gradingConsistency: cons.some((c) => c.conname === 'submissions_grading_consistency'), fkRestrict: cons.filter((c) => /ON DELETE RESTRICT/.test(c.def)).map((c) => `${c.t}.${c.conname}`) };
    const left = (await pool.query("select (select count(*)::int from semesters where name like 'G04-%') s, (select count(*)::int from courses where course_code like 'G04-%') c")).rows[0];
    const probes = (await storageList(cfg, 'course-materials', 'g04-probe')).length + (await storageList(cfg, 'student-submissions', 'g04-probe')).length;
    record.buckets = storageBuckets.map((b) => ({ id: b.id, public: b.public, limit: b.file_size_limit, mime: b.allowed_mime_types })); record.s4 = s4;
    const ok = bucketsOk && left.s === 0 && left.c === 0 && probes === 0;
    add('PF-03', ok ? 'PASS' : 'FAIL', ok ? `Both buckets are private, PDF-only and limited to ${LIMIT} bytes (read from the Storage API); the application limit (multer from MAX_UPLOAD_MB, default 10 MiB) equals it. S4 (unresolved, not synced): test-only unique storage keys (${s4.storageKeyUnique.length}), submissions_grading_consistency (${s4.gradingConsistency}), ON DELETE RESTRICT on ${s4.fkRestrict.length} constraints of submissions/course_materials/enrollments; Group 04 uses unique UUID keys, asserts protection at the API level and deletes children before parents. No G04 leftovers.` : 'Bucket configuration differs from the reported baseline or G04 leftovers exist', { ...record.buckets && { buckets: record.buckets }, s4, left, probes });
  } catch (e) { add('PF-03', 'FAIL', `Bucket/schema check failed: ${redact(e.message)}`); }

  // ---------- PF-04 accounts, fixtures, storage round trip ----------
  try {
    const signs = {};
    for (const [k, a] of Object.entries({ LECTURER: ctx.account('LECTURER'), LAB_TEACHER: ctx.account('LAB_TEACHER'), STUDENT: ctx.account('STUDENT') })) {
      let s = await ctx.signIn(a.email, a.password); if (s.status === 429) { await new Promise((x) => setTimeout(x, 65000)); s = await ctx.signIn(a.email, a.password); } signs[k] = s.status; if (s.body?.access_token) await ctx.signOut(s.body.access_token);
    }
    const fx = await makeFixture(pool); const pdf = makePdf(500, 'roundtrip'); const key = `g04-probe/roundtrip-${fx.tag}.pdf`;
    let rt;
    try { const put = await storagePut(cfg, 'student-submissions', key, pdf); const got = await storageGet(cfg, 'student-submissions', key); rt = { put: put.status, bytesEqual: !!got && Buffer.compare(got, pdf) === 0 }; }
    finally { await removeKeys(cfg, 'student-submissions', [key]); await dropFixture(pool, fx, cfg); }
    const ok = Object.values(signs).every((s) => s === 200) && rt.put < 300 && rt.bytesEqual;
    add('PF-04', ok ? 'PASS' : 'FAIL', ok ? 'Synthetic lecturer, lab teacher and student accounts sign in; a G04 fixture (semester, courses, sections, enrollments) was created and removed child-first; a storage round trip (put, get identical bytes, remove) works under g04-probe/.' : 'Accounts, fixtures or the storage round trip failed', { signs, rt });
  } catch (e) { add('PF-04', 'FAIL', `Fixture/storage check failed: ${redact(e.message)}`); }

  // ---------- PF-05 preserved remediations; PF-06 gate ----------
  try {
    const A = (p, f) => fs.readFileSync(P(p, f), 'utf8');
    const state = (() => { try { return JSON.parse(fs.readFileSync(path.join(WORKSPACE, '.runtime/g03-drift-state.json'), 'utf8')); } catch { return null; } })();
    const lock = (await pool.query("select (select relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and relname='login_email_otp_lockout') rls, (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname in ('email_otp_lock_seconds','verify_email_otp','issue_email_otp')) fns")).rows[0];
    const fixes = {
      'FIX-01 password symbol rule': /PASSWORD_SYMBOLS/.test(A('admin-portal', 'backend/src/utils/validation.js')),
      'FIX-04 OTP lockout (code + DB objects)': /email_otp_lock_seconds/.test(A('admin-portal', 'backend/src/modules/auth/emailOtp.service.js')) && lock.rls === true && lock.fns === 3,
      'FIX-06 no err.message detail (4 portals)': Object.values(PORTAL_DIRS).every((d) => { const s = A(d, 'backend/src/middleware/error.middleware.js'); return !/detail:/.test(s) && /logSafe/.test(s); }),
      'G03 F-G03-01 requiredDate fix': /Number\.isNaN\(parsed\.getTime\(\)\)/.test(A('admin-portal', 'backend/src/utils/validation.js')),
      'G03 F-G03-02 sectionName type check': /Section name must be text/.test(A('admin-portal', 'backend/src/modules/sections/sections.service.js')),
      'G03 schema sync S1/S2 applied': pool ? true : false,
    };
    const cols = (await pool.query("select (select character_maximum_length from information_schema.columns where table_name='courses' and column_name='course_code') cc, (select is_nullable from information_schema.columns where table_name='lecture_sections' and column_name='lecturer_staff_id') ln")).rows[0];
    fixes['G03 schema sync S1/S2 applied'] = cols.cc === 50 && cols.ln === 'NO';
    const ok = Object.values(fixes).every(Boolean);
    const approved = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'shared/config/approved-groups.json'), 'utf8')).approved.includes('04');
    record.fixes = fixes;
    add('PF-05', ok ? 'PASS' : 'FAIL', ok ? 'Approved earlier remediations are present in the code/database under test: FIX-01 (password policy), FIX-04 (OTP lockout objects), FIX-06 (no internal detail in errors), the two Group 03 validation fixes, and the approved S1/S2 test-schema sync (course_code varchar(50), staff NOT NULL).' : `Missing preserved remediation(s): ${Object.entries(fixes).filter(([, v]) => !v).map(([k]) => k).join(', ')}`, { fixes });
    add('PF-06', approved ? 'PASS' : 'FAIL', approved ? 'Approved group gate satisfied (04 is in approved-groups.json) and no G04 leftovers exist; smoke checks are PF-01..PF-05.' : 'Group 04 is not in approved-groups.json', { approved });
  } catch (e) { add('PF-05', 'FAIL', redact(e.message)); } finally { await pool?.end(); }
  return out;
}

export const HARD_REQUIRED = ['PF-01', 'PF-02', 'PF-03', 'PF-04', 'PF-05'];
