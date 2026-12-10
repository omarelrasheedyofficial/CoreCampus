-- Restores the pre-remediation default grants on the ISOLATED TEST project only (never run on production).
GRANT ALL ON public.schema_migrations TO anon, authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
