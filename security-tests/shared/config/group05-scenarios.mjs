// Single source of truth for Group 05 (Database security) scenarios; scenarios-05.json is generated from it.
// Three original categories only (the 35-category matrix is unchanged): TC-40, TC-41, TC-42. PF-* are supporting preflight checks, not security categories.
// Evidence classes: "catalog" = pg_catalog inspection of the isolated test project (no data read); "live SQL" = statements executed under SET LOCAL ROLE
// inside a transaction that is rolled back; "live Data API" = real PostgREST requests with the anon key / a synthetic user's JWT / the service key.
export const CATEGORY_TITLES = {
  'TC-40': 'Unauthorized database write prevention (anon / authenticated cannot create, modify or delete protected data)',
  'TC-41': 'Protected database function permissions (EXECUTE, ownership, SECURITY DEFINER, search_path, trigger-only routines)',
  'TC-42': 'Row-Level Security and database privileges (tables vs views, RLS flags, effective grants, default privileges, profiles view)',
};

export function buildScenarios() {
  const s = {};
  const add = (id, o) => { s[id] = { portal: 'N/A (database layer)', role: 'N/A', method: 'N/A', endpoint: 'N/A', environment: 'isolated campuscore-test project (database + Data API)', kind: 'runtime', ...o, category: id.match(/^(TC-\d+|PF)/)[1] }; };
  const CAT = { kind: 'catalog-inspection', environment: 'isolated campuscore-test project (pg_catalog, read only)' };
  const SQL = { kind: 'live-sql', environment: 'isolated campuscore-test project (SET LOCAL ROLE in a rolled-back transaction)' };
  const API = { kind: 'live-data-api', environment: 'isolated campuscore-test project (PostgREST Data API)', method: 'REST', endpoint: '/rest/v1/*' };

  add('PF-01', { title: 'Preflight: identity of the database connection and the Data API is the isolated test project; effective role of the pool, availability of SET ROLE for anon/authenticated/service_role, key roles and synthetic sign-in verified; production .env files never loaded', kind: 'preflight' });
  add('PF-02', { title: 'Preflight: synthetic fixtures are present (seeded users, courses, enrollments), a G05 synthetic row can be created and removed by the trusted identity, and no G05 leftovers exist', kind: 'preflight' });
  add('PF-03', { title: 'Preflight: live catalog inventory (relations, policies, functions, default privileges) and the archived production snapshot are both available and comparable', kind: 'preflight' });
  add('PF-04', { title: 'Preflight: approved Group 01-04 improvements are present in the database (OTP lockout objects, profiles view privileges, S1/S2 sync) and S4 is recorded as an open configuration difference', kind: 'preflight' });
  add('PF-05', { title: 'Preflight: approved group gate (05) satisfied and the egress guard / bounded pool settings are in force', kind: 'preflight' });

  // ---- TC-40 ----
  add('TC-40-ALL-01', { ...CAT, title: '[Catalog] No INSERT/UPDATE/DELETE/TRUNCATE privilege is held by anon, authenticated or PUBLIC on any application table or view (effective, including inherited and PUBLIC grants); service_role holds them (trusted backend)' });
  add('TC-40-ALL-02', { ...CAT, title: '[Catalog + live SQL] Write privileges of anon/authenticated on the remaining public objects: the migration tracking table (schema_migrations) and the identity sequences must carry no write-capable grants; runtime behaviour of any grant found is recorded' });
  add('TC-40-DB-01', { ...SQL, title: '[Live SQL] As anon and as authenticated, INSERT/UPDATE/DELETE against every application table are denied with SQLSTATE 42501 (permission denied, raised before any row is touched); the data state is unchanged and synthetic G05 rows are not modified' });
  add('TC-40-API-01', { ...API, title: '[Data API] As anon (anon key only), POST/PATCH/DELETE against every application table and the profiles view are refused (401/403, 42501); state unchanged' });
  add('TC-40-API-02', { ...API, role: 'authenticated (Student, Lecturer, Admin synthetic accounts)', title: '[Data API] As authenticated users (student, lecturer, admin: one shared database role), writes against every application table and the profiles view (including self-service privilege-escalation attempts) are refused; state unchanged' });
  add('TC-40-API-03', { ...API, title: '[Data API] schema_migrations is the one public table that anon/authenticated hold grants on: INSERT/UPDATE/DELETE through the Data API are stopped by Row-Level Security (no policy), and the table is unchanged (RLS layer, not privilege layer)' });
  add('TC-40-POS-01', { ...API, role: 'service_role (trusted backend identity)', title: '[Positive control] The trusted backend identity can insert, update and delete a synthetic G05 record through the Data API and through the backend database connection, so the denials above are not caused by invalid fixtures or constraints' });

  // ---- TC-41 ----
  add('TC-41-ALL-01', { ...CAT, title: '[Catalog] Inventory of the application-defined routines in the public schema, each classified as callable RPC, trigger function or event-trigger function, with owner, volatility and result type' });
  add('TC-41-ALL-02', { ...CAT, title: '[Catalog] Effective EXECUTE (has_function_privilege, inherited and PUBLIC grants included) on every RPC: only the trusted backend identity may execute; anon, authenticated and PUBLIC may not' });
  add('TC-41-ALL-03', { ...CAT, title: '[Catalog] SECURITY DEFINER, ownership and search_path review of every routine (including whether each SECURITY DEFINER routine can be reached by an untrusted caller)' });
  add('TC-41-DB-01', { ...SQL, title: '[Live SQL] As anon and as authenticated, calling each RPC (session/OTP routines) is denied with SQLSTATE 42501 before the routine body runs' });
  add('TC-41-API-01', { ...API, method: 'POST', endpoint: '/rest/v1/rpc/*', title: '[Data API] As anon and as authenticated users, POST /rpc/<routine> is refused for every RPC (401/403, 42501) and no OTP/session state changes' });
  add('TC-41-POS-01', { ...API, method: 'POST', endpoint: '/rest/v1/rpc/*', role: 'service_role (trusted backend identity)', title: '[Positive control] The trusted backend identity can execute the session and OTP routines with synthetic fixtures (issue then verify an OTP for a synthetic session, lock query, session check); the synthetic rows are removed' });
  add('TC-41-TRG-01', { ...SQL, title: '[Live SQL] Trigger-only and event-trigger-only routines hold a PUBLIC EXECUTE grant but are not callable as RPCs: a direct call is rejected by PostgreSQL (0A000) for anon, authenticated and the Data API; the grant alone is not exposure' });
  add('TC-41-OTP-01', { ...CAT, title: '[Catalog] The approved Group 02 OTP remediation is represented in the test schema (lockout table with RLS and no untrusted grants, email_otp_lock_seconds, lockout-aware issue/verify) and its differences from the archived production snapshot are recorded, not claimed as deployed' });

  // ---- TC-42 ----
  add('TC-42-ALL-01', { ...CAT, title: '[Catalog] Inventory of public ordinary tables vs views: every ordinary table has RLS enabled, policy count is recorded (none), FORCE RLS state and owner are recorded; views are reported as views (no RLS flag claimed)' });
  add('TC-42-ALL-02', { ...CAT, title: '[Catalog] Effective privileges of anon, authenticated and PUBLIC on every public table, view and sequence, plus default privileges for future objects: none expected on any object' });
  add('TC-42-ALL-03', { ...SQL, title: '[Live SQL, rolled back] RLS as an independent second layer: with a temporary grant inside a transaction that is rolled back, anon and authenticated see zero rows and cannot insert on every ordinary table; the grants are verified unchanged afterwards' });
  add('TC-42-API-01', { ...API, title: '[Data API] As anon, GET on every public table and the profiles view is refused at the privilege layer (401, 42501), except schema_migrations which returns no rows because of RLS although the table holds rows' });
  add('TC-42-API-02', { ...API, role: 'authenticated (Student, Lecturer, Admin synthetic accounts)', title: '[Data API] As authenticated users, GET on every public table and the profiles view is refused (42501); schema_migrations returns no rows (RLS); the seeded rows of other users are never returned' });
  add('TC-42-PROF-01', { ...API, title: '[Catalog + Data API] profiles view (remediated): owner, security_invoker/barrier properties, no privileges for anon/authenticated/PUBLIC, denied through the Data API, readable by the trusted identity; INSTEAD OF trigger function not callable by untrusted roles' });
  add('TC-42-SCH-01', { ...SQL, title: '[Catalog + live SQL] Schema-level boundary: anon/authenticated/PUBLIC cannot CREATE objects in public (live CREATE TABLE denied) and hold no privilege on auth.users; adjacent storage/auth grants are recorded for information' });
  add('TC-42-PAR-01', { ...CAT, title: '[Catalog] Comparison with the archived production snapshot: intended differences (Group 02 OTP remediation, bookkeeping table) versus unresolved drift; S4 test-only constraints noted and not used as proof of production protection' });
  return s;
}
