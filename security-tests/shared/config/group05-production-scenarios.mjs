// Group 05 PRODUCTION verification scenarios (read-only catalog inspection of the real CampusCore production database).
// Kept apart from scenarios-05.json on purpose: they are NOT part of the isolated integration suite, are not executed by the group runner, and must never be
// mistaken for synthetic-data test results. Environment is recorded as PRODUCTION on every record.
const PROD = { portal: 'N/A (database layer)', role: 'N/A', method: 'N/A', endpoint: 'N/A', environment: 'PRODUCTION database (read-only catalog metadata inspection; no changes, no application rows)', kind: 'production-catalog-inspection' };
export function buildProductionScenarios() {
  return {
    'TC-40-PROD-01': { ...PROD, category: 'TC-40', title: '[PRODUCTION, read-only] After the manual REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated, none of the 14 production identity sequences grants USAGE, SELECT or UPDATE to anon, authenticated or PUBLIC' },
    'TC-40-PROD-02': { ...PROD, category: 'TC-40', title: '[PRODUCTION, read-only] The trusted identities keep their permissions: postgres and service_role retain USAGE/SELECT/UPDATE on all 14 sequences and full privileges on every table; table, view, function and default-privilege state is otherwise unchanged from the pre-remediation inspection (application operations remain possible, no code change needed)' },
    'TC-42-PROD-01': { ...PROD, category: 'TC-42', title: '[PRODUCTION, read-only] Production privilege picture: no untrusted privilege on any of the 18 tables/views (RLS on all tables), schema_migrations does not exist, default privileges and handle_profile_update recorded (unchanged, informational)' },
  };
}
