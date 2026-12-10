// TC-41: protected database function permissions. Catalog inspection (ownership, SECURITY DEFINER, search_path, effective EXECUTE) is kept
// separate from actual execution results (SQL as a role, Data API RPC, trusted-identity positive control). Trigger-only routines are treated separately.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { buildScenarios } from '../../shared/config/group05-scenarios.mjs';
import { init, inventory, production, asRole, classifyPg, rest, classifyApi, keys, identities, signOutAll, stateOf, diffState, kindOf, recordEvidence, sha } from '../lib/g05.mjs';

const S = buildScenarios(); const D = (id) => `${id} ${S[id].title}`;
let env; let inv; let ids; let K; let rpcs; let trigFns;
const uuid = () => crypto.randomUUID();
const argsFor = (f) => (f.args.includes('p_hash') ? { p_session: uuid(), p_user: uuid(), p_hash: 'g05-not-a-real-hash' } : f.args.includes('p_session_id') ? { p_session_id: uuid(), p_user_id: uuid() } : { p_user: uuid() });
const sqlFor = (f, a) => `select public."${f.name}"(${Object.values(a).map((v, i) => `$${i + 1}${f.args.split(',')[i]?.trim().endsWith('uuid') ? '::uuid' : '::text'}`).join(', ')})`;
const OTP_STATE = ['login_email_otp', 'login_email_otp_lockout', 'session_activity'];

beforeAll(async () => {
  env = init(); inv = await inventory(env.pool); ids = await identities(env.ctx); K = keys(env.ctx);
  rpcs = inv.funcs.filter((f) => kindOf(f) === 'callable RPC'); trigFns = inv.funcs.filter((f) => kindOf(f) !== 'callable RPC');
}, 120000);
afterAll(async () => { await signOutAll(env?.ctx, ids); await env?.pool?.end(); });

describe('TC-41', () => {
  test(D('TC-41-ALL-01'), async () => {
    const used = inv.funcs.map((f) => ({ name: f.name, args: f.args, kind: kindOf(f), owner: f.owner, volatility: { v: 'volatile', s: 'stable', i: 'immutable' }[f.vol], returns: f.ret, language: /LANGUAGE (\w+)/.exec(f.def)?.[1] }));
    const evTrig = inv.evTriggers; const trg = inv.triggers;
    const known = ['check_session_activity', 'email_otp_lock_seconds', 'issue_email_otp', 'verify_email_otp', 'handle_profile_update', 'rls_auto_enable'];
    const unexpected = inv.funcs.map((f) => f.name).filter((n) => !known.includes(n));
    recordEvidence('TC-41-ALL-01', { evidence_class: 'catalog inspection (pg_proc, pg_trigger, pg_event_trigger)', request: { query: 'all functions/procedures in schema public, classified by result type (trigger / event_trigger / other) and by use in pg_trigger and pg_event_trigger' },
      response: { routines: used, triggersInPublic: trg.map((t) => ({ trigger: t.tgname, on: t.tbl, function: t.fn, enabled: t.tgenabled })), eventTriggers: evTrig, unexpectedRoutines: unexpected },
      checks: ['every public routine is accounted for: 4 callable RPCs (session check + OTP issue/verify/lock query), 1 table trigger function, 1 event-trigger function', 'no routine outside the expected inventory exists (an unexpected routine would need review)'],
      observations: 'Trigger-only routines are not part of the RPC surface; they are reviewed separately in TC-41-TRG-01.' });
    expect(unexpected).toEqual([]); expect(rpcs.length).toBe(4);
  });

  test(D('TC-41-ALL-02'), async () => {
    const rows = rpcs.map((f) => ({ routine: f.name, owner: f.owner, acl: f.acl, anon: f.anon_x, authenticated: f.auth_x, public: f.public_x, service_role: f.svc_x }));
    const bad = rows.filter((r) => r.anon || r.authenticated || r.public).map((r) => r.routine); const notSvc = rows.filter((r) => !r.service_role).map((r) => r.routine);
    const futureFn = inv.defacl.filter((d) => d.typ === 'f' && d.ns === 'public').map((d) => ({ for_role: d.for_role, acl: d.acl }));
    recordEvidence('TC-41-ALL-02', { evidence_class: 'catalog inspection (has_function_privilege: explicit ACL, PUBLIC and role-inherited grants)', request: { query: 'has_function_privilege(anon|authenticated|public|service_role, <rpc>, execute)' },
      response: { rpcs: rows, untrustedCanExecute: bad, trustedCannotExecute: notSvc, defaultFunctionPrivilegesForFutureObjects: futureFn },
      checks: ['anon, authenticated and PUBLIC cannot execute any RPC (the grants were explicitly revoked and given to service_role only)', 'service_role can execute all of them (backend functionality available)'],
      observations: 'Default privileges in public would grant EXECUTE on FUTURE functions to anon/authenticated/service_role (same as the archived production snapshot): any new routine needs an explicit REVOKE. Existing routines are not affected; this is the same root cause as F-G05-01 (default privileges), reported there.' });
    expect(bad).toEqual([]); expect(notSvc).toEqual([]);
  });

  test(D('TC-41-ALL-03'), async () => {
    const rows = inv.funcs.map((f) => ({ routine: f.name, kind: kindOf(f), securityDefiner: f.secdef, owner: f.owner, searchPath: f.cfg, reachableByUntrusted: kindOf(f) === 'callable RPC' ? Boolean(f.anon_x || f.auth_x || f.public_x) : 'not callable (trigger-only)' }));
    const definer = inv.funcs.filter((f) => f.secdef); const noPath = definer.filter((f) => !/search_path/.test(f.cfg ?? ''));
    const ownerNotTrusted = inv.funcs.filter((f) => f.owner !== 'postgres').map((f) => f.name);
    // body inspection for the SECURITY DEFINER routine without a fixed search_path: are all relation references schema-qualified?
    const analysis = noPath.map((f) => { const refs = [...f.def.replace(/--.*$/gm, '').matchAll(/\b(?:FROM|UPDATE|INTO|JOIN)\s+([a-z_]+\.[a-z_]+|[a-z_]+)/gi)].map((m) => m[1]).filter((x) => !/^(auth_user|NEW|OLD)$/i.test(x)); return { routine: f.name, relationRefs: [...new Set(refs)], allQualified: refs.every((r) => r.includes('.')) }; });
    const publicCreate = inv.schemas.find((s) => s.nspname === 'public');
    recordEvidence('TC-41-ALL-03', { evidence_class: 'catalog inspection + static review of routine bodies', request: { query: 'prosecdef, proowner, proconfig, definition for every public routine; CREATE privilege on schema public' },
      response: { routines: rows, securityDefinerWithoutFixedSearchPath: noPath.map((f) => f.name), bodyReview: analysis, nonPostgresOwners: ownerNotTrusted, createOnPublicSchema: { anon: publicCreate.anon_c, authenticated: publicCreate.auth_c, public: publicCreate.pub_c } },
      checks: ['every routine is owned by postgres', 'SECURITY DEFINER routines: check_session_activity pins search_path (public, auth) and is executable by service_role only; rls_auto_enable pins pg_catalog; handle_profile_update does NOT pin a search_path', 'handle_profile_update is a trigger function: untrusted roles cannot call it, hold no CREATE on public (cannot plant objects) and its body references only schema-qualified relations (auth.users, public.users)', 'the OTP routines are SECURITY INVOKER and rely on service_role table grants'],
      observations: 'Observation I-G05-1 (Info, same as the archived production snapshot, no exploit path demonstrated): handle_profile_update is SECURITY DEFINER without a pinned search_path. Best practice is SET search_path; here it is mitigated by schema-qualified references, no CREATE on public and no direct caller. Not a failure; hardening can be proposed if wanted.' });
    expect(ownerNotTrusted).toEqual([]);
    expect(definer.filter((f) => f.name !== 'handle_profile_update' && !/search_path/.test(f.cfg ?? '')).map((f) => f.name)).toEqual([]);
    expect(analysis.every((a) => a.allQualified)).toBe(true); expect([publicCreate.anon_c, publicCreate.auth_c, publicCreate.pub_c]).toEqual([false, false, false]);
  });

  test(D('TC-41-DB-01'), async () => {
    const before = await stateOf(env.pool, OTP_STATE); const rows = [];
    for (const role of ['anon', 'authenticated']) {
      const res = await asRole(env.pool, role, async (run) => { const o = []; for (const f of rpcs) { const a = argsFor(f); const r = await run(sqlFor(f, a), Object.values(a)); o.push({ role, routine: f.name, result: classifyPg(r), sqlstate: r.code ?? null, message: r.ok ? null : r.message }); } return o; }, role === 'authenticated' ? { sub: ids.student.authUserId, role: 'authenticated' } : undefined);
      rows.push(...res);
    }
    const problems = rows.filter((r) => r.result !== 'PRIV_DENIED').map((r) => `${r.role} ${r.routine}: ${r.result}`); const after = await stateOf(env.pool, OTP_STATE);
    recordEvidence('TC-41-DB-01', { evidence_class: 'live SQL (SET LOCAL ROLE in a rolled-back transaction; synthetic random UUID arguments)', request: { roles: 'anon; authenticated (synthetic student claims)', calls: rows.length },
      response: { results: rows.map(({ message, ...r }) => r), sampleMessage: rows[0]?.message, nonDenied: problems, changedTables: diffState(before, after) },
      checks: ['each call fails with SQLSTATE 42501 "permission denied for function" before the body runs', 'OTP and session tables unchanged'],
      observations: 'Arguments are random UUIDs and a dummy hash; a call that unexpectedly succeeded would only touch rows keyed by those random values (and the transaction is rolled back).' });
    expect(problems).toEqual([]); expect(diffState(before, after)).toEqual([]);
  });

  test(D('TC-41-API-01'), async () => {
    const before = await stateOf(env.pool, OTP_STATE); const rows = [];
    const who = [['anon', undefined], ...Object.entries(ids).map(([n, i]) => [`authenticated (${n})`, i.token])];
    for (const [label, token] of who) for (const f of rpcs) { const r = await rest(env.ctx, { method: 'POST', url: `rpc/${f.name}`, key: K.anon, token, body: argsFor(f), prefer: undefined }); rows.push({ identity: label, routine: f.name, status: r.status, code: r.json?.code ?? null, result: classifyApi(r) }); }
    const problems = rows.filter((r) => r.result !== 'PRIV_DENIED').map((r) => `${r.identity} ${r.routine}: ${r.status} ${r.result}`); const after = await stateOf(env.pool, OTP_STATE);
    recordEvidence('TC-41-API-01', { evidence_class: 'live Data API (POST /rest/v1/rpc/<routine>)', request: { identities: 'anon key; JWTs of synthetic student, lecturer, admin', calls: rows.length },
      response: { results: rows, nonDenied: problems, changedTables: diffState(before, after) },
      checks: ['every RPC call by an untrusted identity is refused with 401/42501', 'OTP/session state unchanged'] });
    expect(problems).toEqual([]); expect(diffState(before, after)).toEqual([]);
  }, 60000);

  test(D('TC-41-POS-01'), async () => {
    const owner = (await env.pool.query("select auth_user_id from users where email='student6@campuscore.test'")).rows[0].auth_user_id; // synthetic OTP fixture user (not used by earlier groups' assertions)
    const session = uuid(); const hash = 'g05-' + crypto.randomBytes(8).toString('hex'); const call = (fn, body) => rest(env.ctx, { method: 'POST', url: `rpc/${fn}`, key: K.service, body, prefer: undefined });
    const lockBefore = (await env.pool.query('select count(*)::int n from login_email_otp_lockout where auth_user_id=$1', [owner])).rows[0].n;
    try {
      const lock = await call('email_otp_lock_seconds', { p_user: owner });
      const sess = await call('check_session_activity', { p_session_id: uuid(), p_user_id: uuid() });
      const issue = await call('issue_email_otp', { p_session: session, p_user: owner, p_hash: hash });
      const rowAfterIssue = (await env.pool.query('select attempts, verified_at is not null v from login_email_otp where session_id=$1', [session])).rows[0];
      const verify = await call('verify_email_otp', { p_session: session, p_user: owner, p_hash: hash });
      const rowAfterVerify = (await env.pool.query('select attempts, verified_at is not null v from login_email_otp where session_id=$1', [session])).rows[0];
      recordEvidence('TC-41-POS-01', { evidence_class: 'live Data API with the service key (trusted backend identity) + state checks through the backend connection', request: { identity: 'service_role', routines: 'email_otp_lock_seconds, check_session_activity (random session), issue_email_otp, verify_email_otp (correct hash for the synthetic session)', fixtures: 'synthetic session id and hash; the OTP fixture user is a seeded synthetic student; rows removed afterwards' },
        response: { lockSeconds: { status: lock.status, value: lock.json }, sessionCheckUnknownSession: { status: sess.status, value: sess.json }, issue: { status: issue.status, value: issue.json, rowCreated: Boolean(rowAfterIssue) }, verify: { status: verify.status, value: verify.json, rowVerified: rowAfterVerify?.v === true } },
        checks: ['the backend identity can execute every RPC; results are the intended ones (no lock = 0, unknown session = false, issue = true, verify with the right hash = true)', 'the same calls are denied to anon and authenticated (TC-41-DB-01, TC-41-API-01)'] });
      expect(lock.status).toBe(200); expect(lock.json).toBe(0); expect(sess.json).toBe(false); expect(issue.json).toBe(true); expect(rowAfterIssue).toBeTruthy(); expect(verify.json).toBe(true); expect(rowAfterVerify.v).toBe(true);
    } finally {
      await env.pool.query('delete from login_email_otp where session_id=$1', [session]);
      if (lockBefore === 0) await env.pool.query('delete from login_email_otp_lockout where auth_user_id=$1 and failed_attempts=0 and locked_until is null', [owner]);
    }
  }, 60000);

  test(D('TC-41-TRG-01'), async () => {
    const rows = [];
    for (const f of trigFns) {
      for (const role of ['anon', 'authenticated']) {
        const r = await asRole(env.pool, role, async (run) => run(`select public."${f.name}"()`), role === 'authenticated' ? { sub: ids.student.authUserId, role: 'authenticated' } : undefined);
        rows.push({ routine: f.name, kind: kindOf(f), via: `SQL as ${role}`, publicExecuteGrant: f.public_x, result: classifyPg(r), sqlstate: r.code ?? null, message: r.ok ? null : r.message });
      }
      const api = await rest(env.ctx, { method: 'POST', url: `rpc/${f.name}`, key: K.anon, token: ids.student.token, body: {}, prefer: undefined });
      rows.push({ routine: f.name, kind: kindOf(f), via: 'Data API as authenticated (student)', publicExecuteGrant: f.public_x, result: classifyApi(api), status: api.status, code: api.json?.code ?? null, message: String(api.json?.message ?? '').slice(0, 100) });
    }
    const problems = rows.filter((r) => !['NOT_CALLABLE', 'NOT_EXPOSED', 'PRIV_DENIED'].includes(r.result) && !(r.via.startsWith('Data API') && /trigger/i.test(r.message ?? ''))).map((r) => `${r.routine} ${r.via}: ${r.result}`);
    const triggerSurvives = (await env.pool.query("select tgenabled from pg_trigger where tgname='trg_profiles_update'")).rows[0]?.tgenabled;
    recordEvidence('TC-41-TRG-01', { evidence_class: 'live SQL (rolled back) + live Data API; catalog for the grant', request: { routines: trigFns.map((f) => `${f.name} (${kindOf(f)})`), calls: 'select public.<fn>() as anon and authenticated; POST /rpc/<fn> as authenticated' },
      response: { results: rows, nonRejected: problems, profilesTriggerStillEnabled: triggerSurvives },
      checks: ['both routines show EXECUTE for PUBLIC in the catalog (inherited from default privileges, same as the archived production snapshot)', 'a direct call is nevertheless rejected by PostgreSQL itself (trigger / event-trigger functions can only be called as triggers) or not exposed; nothing is executed', 'the INSTEAD OF UPDATE trigger on profiles remains enabled; its firing needs UPDATE privilege on the profiles view, which untrusted roles do not hold (TC-40, TC-42-PROF-01)'],
      observations: 'A PUBLIC EXECUTE grant on a trigger-only routine is not public RPC exposure; it is recorded as catalog evidence and separately proven by execution. Do not infer exposure from the ACL alone.' });
    expect(problems).toEqual([]); expect(triggerSurvives).toBe('O');
  }, 60000);

  test(D('TC-41-OTP-01'), async () => {
    const prod = production(); const names = ['email_otp_lock_seconds', 'issue_email_otp', 'verify_email_otp', 'check_session_activity'];
    const lock = inv.tables.find((t) => t.name === 'login_email_otp_lockout'); const otp = inv.tables.find((t) => t.name === 'login_email_otp');
    const verifyDef = inv.funcs.find((f) => f.name === 'verify_email_otp').def; const issueDef = inv.funcs.find((f) => f.name === 'issue_email_otp').def;
    const diff = names.map((n) => { const t = inv.funcs.find((f) => f.name === n); const p = prod.functions.find((f) => f.name === n); return { routine: n, inTestSchema: Boolean(t), inProductionSnapshot: Boolean(p), definitionIdenticalToProduction: Boolean(t && p) && sha(t.def.replace(/\r/g, '')) === sha(p.definition.replace(/\r/g, '')) }; });
    const checks = { lockoutTableRls: lock?.rls, lockoutNoUntrustedGrants: ['anon', 'authenticated', 'public'].every((g) => lock.priv[g].length === 0), otpTableNoUntrustedGrants: ['anon', 'authenticated', 'public'].every((g) => otp.priv[g].length === 0), issueIsLockoutAware: /login_email_otp_lockout/.test(issueDef), verifyCountsFailuresAndLocks: /failed_attempts/.test(verifyDef) && /locked_until/.test(verifyDef), lockSecondsExecutableOnlyByService: (() => { const f = inv.funcs.find((x) => x.name === 'email_otp_lock_seconds'); return f.svc_x && !f.anon_x && !f.auth_x && !f.public_x; })() };
    recordEvidence('TC-41-OTP-01', { evidence_class: 'catalog inspection compared with the archived production snapshot (metadata only; production is not contacted)', request: { query: 'login_email_otp(_lockout) RLS and grants; OTP routine definitions and ACLs; comparison with env-parity/production-snapshot.json' },
      response: { remediationRepresented: checks, comparison: diff, lockoutTableInProductionSnapshot: prod.relations.some((r) => r.name === 'login_email_otp_lockout'), lockSecondsInProductionSnapshot: prod.functions.some((f) => f.name === 'email_otp_lock_seconds') },
      checks: ['Group 02 remediation (lockout table with RLS, lockout-aware issue/verify, lock-seconds query restricted to the backend identity) is present in the test schema', 'differences from the production snapshot are recorded as intended test-project remediation only; this report does NOT claim they are deployed to production'],
      observations: 'The test project carries the approved OTP remediation; the archived production snapshot (collected before it) lacks the lockout table and email_otp_lock_seconds. Deployment to production is a separate, unapproved step.' });
    expect(Object.values(checks).every(Boolean)).toBe(true);
  });
});
