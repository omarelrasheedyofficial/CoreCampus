// Group 01 preflight. Returns [{id, outcome, message, evidence}]. Any hard failure in PF-01..PF-04 aborts live tests.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { WORKSPACE, PROJECT_ROOT } from '../shared/config/paths.mjs';
import { assessTarget, assessEnvFile, envFiles } from '../shared/config/guard.mjs';
import { loadVerifiedTestConfig, startBackend, stopAll } from '../shared/launch/servers.mjs';
import { testContext } from '../shared/helpers/supa.mjs';
import { redact } from '../shared/helpers/redact.mjs';

export async function preflight() {
  const out = [];
  const add = (id, outcome, message, evidence = {}) => out.push({ id, outcome, message, evidence });
  let cfg; let ctx; let pool;
  try {
    cfg = loadVerifiedTestConfig(); ctx = testContext();
    const prodEnvFiles = envFiles().map(assessEnvFile).filter((f) => f.present);
    const prodUnsafe = prodEnvFiles.every((f) => f.safe === false);
    add('PF-01', prodUnsafe ? 'PASS' : 'FAIL',
      prodUnsafe ? 'Test DB, Auth and API share one verified non-production project ID; every portal .env resolves to a DIFFERENT (production) project and is never used.' : 'A portal .env resolved as safe/unknown; refusing.',
      { testProjectRefMatchesAcrossDbAndApi: true, guardVerdictApi: assessTarget(cfg.apiUrl).classification, guardVerdictDb: assessTarget(cfg.env.TEST_DATABASE_URL).classification, portalEnvFilesClassifiedProduction: prodEnvFiles.map((f) => ({ file: f.file, safeToUse: f.safe })) });
  } catch (e) { add('PF-01', 'FAIL', `Isolation not verified: ${redact(e.message)}`); return out; }

  try {
    pool = ctx.pool();
    // PF-02 DB <-> Auth identity cross-check
    const dbUsers = (await pool.query('select lower(email) e, auth_user_id::text id from users order by 1')).rows;
    const authList = await (await fetch(`${cfg.apiUrl}/auth/v1/admin/users?page=1&per_page=200`, { headers: { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY } })).json();
    const authMap = new Map((authList.users ?? []).map((u) => [u.email.toLowerCase(), u.id]));
    const mismatches = dbUsers.filter((u) => authMap.get(u.e) !== u.id);
    const login = await ctx.signIn(ctx.account('STUDENT').email, ctx.sharedPassword);
    const iss = login.body?.access_token ? ctx.decode(login.body.access_token).iss : null;
    if (login.body?.access_token) await ctx.signOut(login.body.access_token);
    const ok = dbUsers.length > 0 && mismatches.length === 0 && iss === `${cfg.apiUrl}/auth/v1`;
    add('PF-02', ok ? 'PASS' : 'FAIL', ok ? `${dbUsers.length} DB users match the Auth users of the same project; issued token iss equals the test project.` : 'DB and Auth identities do not match.', { dbUsers: dbUsers.length, authUsers: authMap.size, mismatches: mismatches.length, issuerMatchesTestProject: iss === `${cfg.apiUrl}/auth/v1` });

    // PF-05 schema
    const tables = (await pool.query("select count(*)::int n from pg_tables where schemaname='public' and tablename in ('users','roles','user_roles','staff','students','semesters','courses','lecture_sections','lab_sections','enrollments','course_materials','assignments','submissions','announcements','audit_logs')")).rows[0].n;
    const rls = (await pool.query("select count(*)::int n from pg_tables where schemaname='public' and rowsecurity")).rows[0].n;
    const mig = (await pool.query('select count(*)::int n from schema_migrations')).rows[0].n;
    const roles = (await pool.query('select count(*)::int n from roles')).rows[0].n;
    add('PF-05', tables === 15 && mig === 4 && roles === 4 ? 'PASS' : 'FAIL', `tables ${tables}/15, RLS-enabled tables ${rls}, migrations applied ${mig}/4, roles ${roles}/4`, { tables, rls, mig, roles });

    // PF-06 required function
    const fn = (await pool.query("select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname='check_session_activity'")).rows[0].n;
    const probe = await ctx.signIn(ctx.account('STUDENT').email, ctx.sharedPassword);
    const claims = ctx.decode(probe.body.access_token);
    const rpc = await fetch(`${cfg.apiUrl}/rest/v1/rpc/check_session_activity`, { method: 'POST', headers: { apikey: cfg.env.TEST_SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_session_id: claims.session_id, p_user_id: claims.sub }) });
    const rb = await rpc.json().catch(() => ({}));
    await ctx.signOut(probe.body.access_token);
    const others = (await pool.query("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname in ('issue_email_otp','verify_email_otp')")).rows.length;
    add('PF-06', fn === 1 && rpc.status === 200 ? 'PASS' : 'BLOCKED',
      fn === 1 ? 'check_session_activity present.' : `public.check_session_activity(p_session_id, p_user_id) is ABSENT (pg_proc rows: ${fn}; PostgREST ${rpc.status} ${rb.code ?? ''}). All four backends call it in authenticate() after JWT verification, so every authenticated success path returns 503. Required: an approved SQL definition applied to the TEST project only (not recreated from guesses).`,
      { pgProcRows: fn, rpcStatus: rpc.status, rpcCode: rb.code, otpFunctionsPresent: `${others}/2 (issue_email_otp, verify_email_otp; relevant to Group 02)` });

    // PF-07 synthetic accounts
    const roleResults = {};
    for (const r of ['ADMIN', 'STUDENT', 'LECTURER', 'LAB_TEACHER']) {
      const a = ctx.account(r); const s = await ctx.signIn(a.email, a.password);
      roleResults[r] = s.status; if (s.body?.access_token) await ctx.signOut(s.body.access_token);
    }
    add('PF-07', Object.values(roleResults).every((x) => x === 200) ? 'PASS' : 'FAIL', 'Synthetic Admin/Student/Lecturer/Lab Teacher sign-in status: ' + JSON.stringify(roleResults), roleResults);
  } catch (e) { add('PF-02', 'FAIL', `Preflight data checks failed: ${redact(e.message)}`); }

  // PF-03 egress guard blocks a non-allowlisted host without contacting it
  try {
    const log = path.join(WORKSPACE, '.runtime', 'pf03-egress.log'); fs.rmSync(log, { force: true });
    const guard = pathToFileURL(path.join(WORKSPACE, 'shared/launch/egress-guard.mjs')).href;
    const code = "import net from 'node:net';const s=net.connect({host:'example.org',port:443});s.on('connect',()=>{console.log('CONNECTED');process.exit(2)});s.on('error',e=>{console.log('ERR:'+e.code);process.exit(0)});setTimeout(()=>{console.log('TIMEOUT');process.exit(3)},8000);";
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: `--import=${guard}`, SECURITY_EGRESS_ALLOW: cfg.egressAllow.join(','), SECURITY_EGRESS_LOG: log }, timeout: 20000 });
    const blocked = r.stdout.includes('ERR:EGRESS_BLOCKED') && fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('BLOCKED example.org');
    add('PF-03', blocked ? 'PASS' : 'FAIL', blocked ? 'Connection to a non-allowlisted host was refused before any socket was opened (EGRESS_BLOCKED).' : `Egress guard did not block: ${r.stdout.trim()}`, { childOutput: r.stdout.trim() });
  } catch (e) { add('PF-03', 'FAIL', redact(e.message)); }

  // PF-04 backend uses only test config and writes to the test DB
  let be;
  try {
    be = await startBackend('STU', { cfg, label: 'preflight' });
    const emptyCwd = !fs.existsSync(path.join(WORKSPACE, '.runtime', 'cwd', '.env'));
    const before = (await pool.query("select count(*)::int n from audit_logs where event_type='login_failed'")).rows[0].n;
    const r = await fetch(`${be.url}/api/auth/login-failed`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'preflight.synthetic@campuscore.test' }) });
    const after = (await pool.query("select count(*)::int n from audit_logs where event_type='login_failed'")).rows[0].n;
    const ok = emptyCwd && r.status === 204 && after === before + 1;
    add('PF-04', ok ? 'PASS' : 'FAIL', ok ? 'Backend started from an empty working directory with a clean env (no portal .env); its audit write landed in the TEST database.' : `Backend identity check failed (cwd clean=${emptyCwd}, status=${r.status}, rows ${before}->${after})`, { cwdHasNoDotEnv: emptyCwd, loginFailedStatus: r.status, auditRowsBefore: before, auditRowsAfter: after });
  } catch (e) { add('PF-04', 'FAIL', `Backend start/identity check failed: ${redact(e.message)}`); } finally { await stopAll([be]); await pool?.end(); }
  return out;
}

export const HARD_REQUIRED = ['PF-01', 'PF-02', 'PF-03', 'PF-04'];
