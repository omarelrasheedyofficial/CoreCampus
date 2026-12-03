ALTER TABLE audit_logs ALTER COLUMN entity_id TYPE VARCHAR(60) USING entity_id::text;
