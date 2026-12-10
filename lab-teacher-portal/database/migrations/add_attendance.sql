-- =====================================================================================
-- CampusCore - Attendance Management
-- File:      database/migrations/add_attendance.sql
-- Creates:   attendance_sessions, attendance_records (+ indexes, constraints, triggers, RLS)
-- Touches:   nothing that exists. No existing table, column, row or policy is altered.
--            (audit_logs is only INSERTed into by the application, never altered.)
--
-- STATUS:    NOT EXECUTED. Review it, then run it yourself in the Supabase SQL Editor.
--            See the "EXECUTION ORDER" section at the bottom of this file.
--
-- Idempotent: every statement is IF NOT EXISTS / CREATE OR REPLACE / guarded, so a
-- second run is harmless. It is one multi-statement script, which Postgres runs as a
-- single implicit transaction: if any statement fails, nothing is applied.
-- (No BEGIN/COMMIT here on purpose: database/migrate.js already wraps each file in one.)
-- =====================================================================================


-- -------------------------------------------------------------------------------------
-- 0. Pre-flight: refuse to run if the schema is not what this migration expects.
--    Every referenced primary key must be INTEGER, because the new foreign keys are INTEGER.
-- -------------------------------------------------------------------------------------
DO $$
DECLARE
  expected CONSTANT text[][] := ARRAY[
    ['lecture_sections', 'lecture_section_id'],
    ['lab_sections',     'lab_section_id'],
    ['staff',            'staff_id'],
    ['students',         'student_id'],
    ['enrollments',      'student_id'],
    ['enrollments',      'lecture_section_id'],
    ['enrollments',      'lab_section_id'],
    ['enrollments',      'status'],
    ['audit_logs',       'event_type']
  ];
  i int;
  actual text;
BEGIN
  FOR i IN 1 .. array_length(expected, 1) LOOP
    SELECT data_type INTO actual
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = expected[i][1]
       AND column_name = expected[i][2];

    IF actual IS NULL THEN
      RAISE EXCEPTION 'Attendance migration aborted: public.%.% does not exist.', expected[i][1], expected[i][2];
    END IF;

    IF expected[i][2] LIKE '%\_id' AND actual <> 'integer' THEN
      RAISE EXCEPTION 'Attendance migration aborted: public.%.% is % but INTEGER was expected.',
        expected[i][1], expected[i][2], actual;
    END IF;
  END LOOP;
END $$;


-- -------------------------------------------------------------------------------------
-- 1. attendance_sessions - one row per class meeting of ONE lecture section or ONE lab section
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance_sessions (
  session_id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lecture_section_id  INTEGER REFERENCES lecture_sections (lecture_section_id) ON DELETE RESTRICT,
  lab_section_id      INTEGER REFERENCES lab_sections (lab_section_id) ON DELETE RESTRICT,
  session_date        DATE        NOT NULL,
  session_number      SMALLINT    NOT NULL,
  created_by          INTEGER     NOT NULL REFERENCES staff (staff_id) ON DELETE RESTRICT,
  status              VARCHAR(20) NOT NULL DEFAULT 'draft',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  finalized_at        TIMESTAMPTZ,

  -- exactly one of lecture / lab (lecture and lab attendance never mix)
  CONSTRAINT attendance_sessions_one_section_check
    CHECK (num_nonnulls(lecture_section_id, lab_section_id) = 1),
  CONSTRAINT attendance_sessions_status_check
    CHECK (status IN ('draft', 'finalized', 'cancelled')),
  CONSTRAINT attendance_sessions_number_check
    CHECK (session_number BETWEEN 1 AND 200),
  -- finalized_at is set exactly when a session has been finalized (a finalized session that is
  -- later cancelled keeps its finalized_at; a session cancelled while still a draft never has one)
  CONSTRAINT attendance_sessions_finalized_at_check
    CHECK ((status <> 'finalized' OR finalized_at IS NOT NULL)
       AND (status <> 'draft'     OR finalized_at IS NULL))
);

-- No duplicate session number inside one section. Cancelled sessions free their number again.
CREATE UNIQUE INDEX IF NOT EXISTS attendance_sessions_lecture_number_unique
  ON attendance_sessions (lecture_section_id, session_number)
  WHERE lecture_section_id IS NOT NULL AND status <> 'cancelled';

CREATE UNIQUE INDEX IF NOT EXISTS attendance_sessions_lab_number_unique
  ON attendance_sessions (lab_section_id, session_number)
  WHERE lab_section_id IS NOT NULL AND status <> 'cancelled';

CREATE INDEX IF NOT EXISTS attendance_sessions_lecture_date_idx
  ON attendance_sessions (lecture_section_id, session_date) WHERE lecture_section_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_sessions_lab_date_idx
  ON attendance_sessions (lab_section_id, session_date) WHERE lab_section_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_sessions_created_by_idx
  ON attendance_sessions (created_by);


-- -------------------------------------------------------------------------------------
-- 2. attendance_records - the roster snapshot taken when the session was created.
--    A student with no row for a session was not eligible for it and is never counted absent.
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance_records (
  session_id  INTEGER     NOT NULL REFERENCES attendance_sessions (session_id) ON DELETE RESTRICT,
  student_id  INTEGER     NOT NULL REFERENCES students (student_id) ON DELETE RESTRICT,
  status      VARCHAR(10) NOT NULL DEFAULT 'unmarked',
  marked_by   INTEGER     REFERENCES staff (staff_id) ON DELETE RESTRICT,
  marked_at   TIMESTAMPTZ,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT attendance_records_pkey PRIMARY KEY (session_id, student_id),   -- no duplicate records
  CONSTRAINT attendance_records_status_check
    CHECK (status IN ('present', 'absent', 'unmarked')),
  CONSTRAINT attendance_records_marked_check
    CHECK (status = 'unmarked' OR (marked_by IS NOT NULL AND marked_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS attendance_records_student_idx
  ON attendance_records (student_id, status);
CREATE INDEX IF NOT EXISTS attendance_records_marked_by_idx
  ON attendance_records (marked_by) WHERE marked_by IS NOT NULL;


-- -------------------------------------------------------------------------------------
-- 3. Integrity triggers (defence in depth - the application enforces the same rules)
-- -------------------------------------------------------------------------------------

-- updated_at maintenance + a session can never be moved to another section or re-attributed.
CREATE OR REPLACE FUNCTION attendance_sessions_before_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.lecture_section_id IS DISTINCT FROM OLD.lecture_section_id
     OR NEW.lab_section_id IS DISTINCT FROM OLD.lab_section_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'The section and creator of an attendance session cannot be changed.' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS attendance_sessions_before_update ON attendance_sessions;
CREATE TRIGGER attendance_sessions_before_update
  BEFORE UPDATE ON attendance_sessions
  FOR EACH ROW EXECUTE FUNCTION attendance_sessions_before_update();

CREATE OR REPLACE FUNCTION attendance_records_before_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS attendance_records_before_update ON attendance_records;
CREATE TRIGGER attendance_records_before_update
  BEFORE UPDATE ON attendance_records
  FOR EACH ROW EXECUTE FUNCTION attendance_records_before_update();

-- A record can only be created for a student who is (not dropped and) enrolled in the
-- very section the session belongs to.
CREATE OR REPLACE FUNCTION attendance_records_before_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  sess attendance_sessions%ROWTYPE;
BEGIN
  SELECT * INTO sess FROM attendance_sessions WHERE session_id = NEW.session_id;

  IF NOT EXISTS (
    SELECT 1
      FROM enrollments e
     WHERE e.student_id = NEW.student_id
       AND e.status <> 'dropped'
       AND ((sess.lecture_section_id IS NOT NULL AND e.lecture_section_id = sess.lecture_section_id)
         OR (sess.lab_section_id     IS NOT NULL AND e.lab_section_id     = sess.lab_section_id))
  ) THEN
    RAISE EXCEPTION 'Student % is not enrolled in the section of attendance session %.', NEW.student_id, NEW.session_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS attendance_records_before_insert ON attendance_records;
CREATE TRIGGER attendance_records_before_insert
  BEFORE INSERT ON attendance_records
  FOR EACH ROW EXECUTE FUNCTION attendance_records_before_insert();


-- -------------------------------------------------------------------------------------
-- 4. Row-Level Security + privileges
--    Same model as every other CampusCore table: RLS ON, NO policies, so the Supabase
--    API roles (anon / authenticated) can read or write nothing. The Express backends
--    connect with the database owner role (postgres), which bypasses RLS exactly as it
--    does for the existing tables, so they keep working unchanged.
--    Supabase grants new tables to anon/authenticated by default; revoke that explicitly.
-- -------------------------------------------------------------------------------------
ALTER TABLE attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_records  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE attendance_sessions, attendance_records FROM PUBLIC;
REVOKE ALL ON FUNCTION attendance_sessions_before_update(),
                       attendance_records_before_update(),
                       attendance_records_before_insert() FROM PUBLIC;

DO $$
DECLARE
  seq text := pg_get_serial_sequence('public.attendance_sessions', 'session_id');  -- identity sequence
  fn  text := 'attendance_sessions_before_update(), attendance_records_before_update(), attendance_records_before_insert()';
  r   text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE attendance_sessions, attendance_records FROM %I', r);
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM %I', seq, r);
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, r);
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT ALL ON TABLE attendance_sessions, attendance_records TO service_role';
    EXECUTE format('GRANT ALL ON SEQUENCE %s TO service_role', seq);
  END IF;
END $$;


-- -------------------------------------------------------------------------------------
-- 5. Record this file in schema_migrations (only if the table exists) so a later
--    `npm run db:migrate` skips it instead of re-running it.
-- -------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO schema_migrations (filename) VALUES ('add_attendance.sql') ON CONFLICT DO NOTHING;
  END IF;
END $$;


-- =====================================================================================
-- EXECUTION ORDER (manual, Supabase SQL Editor)
-- =====================================================================================
-- Do this in a STAGING / throw-away Supabase project first if you have one.
--
--  1. Back up: Dashboard -> Database -> Backups (or `pg_dump`). The migration only ADDS
--     objects, but a backup is cheap.
--  2. Run the READ-ONLY pre-checks (section A below). Both must return rows / no errors.
--  3. Paste THIS WHOLE FILE (everything above the first "EXECUTION ORDER" banner is the
--     migration) into SQL Editor -> Run. It is atomic: it either fully applies or not at all.
--  4. Run the READ-ONLY verification queries (section B below). Compare with the expected results.
--  5. Deploy the three BACKENDS (lecturer, lab-teacher, student) - they contain the new
--     /api/attendance routes. Until step 3 is done those routes would answer 500
--     ("relation attendance_sessions does not exist"); nothing else is affected.
--  6. Optionally set ATTENDANCE_MIN_PERCENT (default 75) and ATTENDANCE_TIMEZONE
--     (default UTC, e.g. Africa/Cairo) on each of the three backends. They must agree.
--  7. Deploy / rebuild the three FRONTENDS (they only add a sidebar item and pages).
--  8. Smoke test: lecturer creates a session -> marks -> finalizes; the enrolled student sees it
--     under "My Attendance".
--  The admin portal does not change and does not need redeploying.
--
-- Rollback (only if no real attendance data exists yet, otherwise export it first):
--   DROP TABLE IF EXISTS attendance_records;
--   DROP TABLE IF EXISTS attendance_sessions;
--   DROP FUNCTION IF EXISTS attendance_records_before_insert();
--   DROP FUNCTION IF EXISTS attendance_records_before_update();
--   DROP FUNCTION IF EXISTS attendance_sessions_before_update();
--   DELETE FROM schema_migrations WHERE filename = 'add_attendance.sql';
--
-- -------------------------------------------------------------------------------------
-- A. PRE-CHECKS (read-only, run BEFORE the migration)
-- -------------------------------------------------------------------------------------
--   -- A1. the tables must not exist yet (empty result expected on a first run)
--   SELECT table_name FROM information_schema.tables
--    WHERE table_schema = 'public' AND table_name IN ('attendance_sessions', 'attendance_records');
--
--   -- A2. every referenced key is INTEGER (all rows must say 'integer')
--   SELECT table_name, column_name, data_type FROM information_schema.columns
--    WHERE table_schema = 'public'
--      AND (table_name, column_name) IN (('lecture_sections','lecture_section_id'), ('lab_sections','lab_section_id'),
--                                        ('staff','staff_id'), ('students','student_id'));
--
-- -------------------------------------------------------------------------------------
-- B. VERIFICATION (read-only, run AFTER the migration)
-- -------------------------------------------------------------------------------------
--   -- B1. RLS is on for both tables (rowsecurity = true for both rows)
--   SELECT tablename, rowsecurity FROM pg_tables
--    WHERE schemaname = 'public' AND tablename IN ('attendance_sessions', 'attendance_records');
--
--   -- B2. NO privileges for anon / authenticated / PUBLIC (expected: zero rows)
--   SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
--    WHERE table_schema = 'public' AND table_name IN ('attendance_sessions', 'attendance_records')
--      AND grantee IN ('anon', 'authenticated', 'PUBLIC');
--
--   -- B3. no policies (expected: zero rows - access is backend-only, like the other tables)
--   SELECT * FROM pg_policies WHERE tablename IN ('attendance_sessions', 'attendance_records');
--
--   -- B4. constraints and indexes exist
--   SELECT conrelid::regclass AS tbl, conname, contype FROM pg_constraint
--    WHERE conrelid IN ('attendance_sessions'::regclass, 'attendance_records'::regclass) ORDER BY 1, 2;
--   SELECT indexname FROM pg_indexes
--    WHERE tablename IN ('attendance_sessions', 'attendance_records') ORDER BY 1;
--
--   -- B5. the API roles really are locked out (run as ONE batch; the final ROLLBACK undoes the role switch).
--   --     Expected: "permission denied for table attendance_sessions"
--   BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM attendance_sessions; ROLLBACK;
--
--   -- B6. the migration was recorded (only if you use db:migrate / schema_migrations)
--   SELECT * FROM schema_migrations WHERE filename = 'add_attendance.sql';
-- =====================================================================================
