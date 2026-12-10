-- CampusCore security-configuration SNAPSHOT  (READ ONLY)
-- Run this in the Supabase SQL editor of the project you want to describe. It only SELECTs catalog metadata.
-- It returns NO application rows, NO auth.users rows, NO password hashes and NO API keys.
-- Output: one row per section (section, data). Use "Download CSV" and save it as the file named in the guide.
-- Review before sharing: function bodies (section "functions") are included on purpose; make sure none contains a secret.

with
rel as (
  select n.nspname as schema, c.relname as name, c.relkind::text as kind,
         c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced,
         pg_get_userbyid(c.relowner) as owner, c.relacl::text as acl, c.reloptions::text as options
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'storage') and c.relkind in ('r', 'p', 'v', 'm', 'f')
),
fn as (
  select n.nspname as schema, p.proname as name, pg_get_function_identity_arguments(p.oid) as args,
         pg_get_function_result(p.oid) as returns, p.prosecdef as security_definer, p.provolatile::text as volatility,
         pg_get_userbyid(p.proowner) as owner, p.proacl::text as acl, p.proconfig::text as config,
         has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
         has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_can_execute,
         pg_get_functiondef(p.oid) as definition
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prokind in ('f', 'p')
    and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast', 'auth', 'storage', 'realtime', 'extensions', 'graphql',
                          'graphql_public', 'vault', 'pgsodium', 'pgsodium_masks', 'supabase_functions', 'supabase_migrations',
                          'net', 'pgbouncer', '_realtime', 'cron', 'pgmq', '_analytics', '_supavisor')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
)
select 'meta' as section,
       jsonb_build_object('database', current_database(), 'server_version', current_setting('server_version'), 'collected_at', now()) as data
union all select 'extensions',
       coalesce(jsonb_agg(jsonb_build_object('name', extname, 'version', extversion) order by extname), '[]'::jsonb) from pg_extension
union all select 'relations', coalesce(jsonb_agg(to_jsonb(rel) order by schema, name), '[]'::jsonb) from rel
union all select 'policies',
       coalesce(jsonb_agg(jsonb_build_object('schema', schemaname, 'table', tablename, 'policy', policyname, 'permissive', permissive,
                                              'roles', roles::text, 'command', cmd, 'using', qual, 'with_check', with_check)
                          order by schemaname, tablename, policyname), '[]'::jsonb)
       from pg_policies where schemaname in ('public', 'storage')
union all select 'columns',
       coalesce(jsonb_agg(jsonb_build_object('table', table_name, 'column', column_name, 'type', data_type, 'udt', udt_name,
                                              'nullable', is_nullable, 'default', column_default, 'max_len', character_maximum_length)
                          order by table_name, ordinal_position), '[]'::jsonb)
       from information_schema.columns where table_schema = 'public'
union all select 'constraints',
       coalesce(jsonb_agg(jsonb_build_object('table', conrelid::regclass::text, 'name', conname, 'type', contype::text,
                                              'definition', pg_get_constraintdef(oid)) order by conrelid::regclass::text, conname), '[]'::jsonb)
       from pg_constraint where connamespace = 'public'::regnamespace
union all select 'indexes',
       coalesce(jsonb_agg(jsonb_build_object('table', tablename, 'name', indexname, 'definition', indexdef) order by tablename, indexname), '[]'::jsonb)
       from pg_indexes where schemaname = 'public'
union all select 'functions', coalesce(jsonb_agg(to_jsonb(fn) order by schema, name, args), '[]'::jsonb) from fn
union all select 'managed_schema_functions',
       coalesce(jsonb_agg(jsonb_build_object('schema', n.nspname, 'name', p.proname, 'owner', pg_get_userbyid(p.proowner),
                                              'security_definer', p.prosecdef) order by n.nspname, p.proname), '[]'::jsonb)
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('auth', 'storage', 'realtime') and p.prokind in ('f', 'p')
union all select 'triggers',
       coalesce(jsonb_agg(jsonb_build_object('schema', n.nspname, 'table', c.relname, 'name', t.tgname, 'enabled', t.tgenabled::text,
                                              'definition', pg_get_triggerdef(t.oid), 'function', t.tgfoid::regproc::text)
                          order by n.nspname, c.relname, t.tgname), '[]'::jsonb)
       from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where not t.tgisinternal and n.nspname in ('public', 'auth', 'storage')
union all select 'event_triggers',
       coalesce(jsonb_agg(jsonb_build_object('name', evtname, 'event', evtevent, 'enabled', evtenabled::text, 'function', evtfoid::regproc::text,
                                              'owner', pg_get_userbyid(evtowner)) order by evtname), '[]'::jsonb)
       from pg_event_trigger
union all select 'views',
       coalesce(jsonb_agg(jsonb_build_object('name', viewname, 'owner', viewowner, 'definition', definition) order by viewname), '[]'::jsonb)
       from pg_views where schemaname = 'public'
union all select 'roles',
       coalesce(jsonb_agg(jsonb_build_object('name', rolname, 'superuser', rolsuper, 'createrole', rolcreaterole, 'createdb', rolcreatedb,
                                              'can_login', rolcanlogin, 'bypass_rls', rolbypassrls, 'conn_limit', rolconnlimit, 'config', rolconfig::text)
                          order by rolname), '[]'::jsonb)
       from pg_roles where rolname !~ '^pg_'
union all select 'role_members',
       coalesce(jsonb_agg(jsonb_build_object('role', r.rolname, 'member', m.rolname) order by r.rolname, m.rolname), '[]'::jsonb)
       from pg_auth_members am join pg_roles r on r.oid = am.roleid join pg_roles m on m.oid = am.member where m.rolname !~ '^pg_'
union all select 'default_privileges',
       coalesce(jsonb_agg(jsonb_build_object('for_role', pg_get_userbyid(defaclrole), 'schema', defaclnamespace::regnamespace::text,
                                              'object_type', defaclobjtype::text, 'acl', defaclacl::text) order by 1), '[]'::jsonb)
       from pg_default_acl
union all select 'schema_privileges',
       coalesce(jsonb_agg(jsonb_build_object('schema', nspname, 'owner', pg_get_userbyid(nspowner), 'acl', nspacl::text) order by nspname), '[]'::jsonb)
       from pg_namespace where nspname in ('public', 'storage', 'auth')
union all select 'storage_buckets', coalesce(jsonb_agg(to_jsonb(b) order by b.id), '[]'::jsonb) from storage.buckets b
union all select 'publications',
       coalesce(jsonb_agg(jsonb_build_object('publication', pubname, 'schema', schemaname, 'table', tablename) order by pubname, tablename), '[]'::jsonb)
       from pg_publication_tables where schemaname = 'public'
union all select 'db_settings',
       coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', setting) order by name), '[]'::jsonb)
       from pg_settings where name in ('row_security', 'statement_timeout', 'idle_in_transaction_session_timeout', 'password_encryption', 'ssl', 'max_connections');
