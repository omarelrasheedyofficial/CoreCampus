-- PROPOSED, NOT APPLIED. Target: the ISOLATED TEST project only (never production). Needs explicit approval.
-- Purpose: align the test schema with the production snapshot where it changes what Group 03 can observe.
-- Items S1 and S2 are recommended. S3 is optional and listed separately in the drift report.
-- Intentional differences (migration 005 OTP lockout objects, schema_migrations) are NOT touched.
BEGIN;

-- S1. Widen length limits to the production values (widening only; no data can fail; no data is changed).
ALTER TABLE announcements     ALTER COLUMN title           TYPE varchar(255);
ALTER TABLE assignments       ALTER COLUMN title           TYPE varchar(255);
ALTER TABLE assignments       ALTER COLUMN assignment_type TYPE varchar(30);
ALTER TABLE course_materials  ALTER COLUMN title           TYPE varchar(255);
ALTER TABLE courses           ALTER COLUMN course_code     TYPE varchar(50);
ALTER TABLE courses           ALTER COLUMN title           TYPE varchar(255);
ALTER TABLE lab_sections      ALTER COLUMN section_name    TYPE varchar(100);
ALTER TABLE lecture_sections  ALTER COLUMN section_name    TYPE varchar(100);
ALTER TABLE semesters         ALTER COLUMN name            TYPE varchar(100);
ALTER TABLE staff             ALTER COLUMN employee_number TYPE varchar(50);
ALTER TABLE staff             ALTER COLUMN department      TYPE varchar(150);
ALTER TABLE staff             ALTER COLUMN academic_title  TYPE varchar(100);
ALTER TABLE students          ALTER COLUMN university_id   TYPE varchar(50);
ALTER TABLE students          ALTER COLUMN major           TYPE varchar(150);
ALTER TABLE users             ALTER COLUMN full_name       TYPE varchar(255);
ALTER TABLE roles             ALTER COLUMN role_name       TYPE varchar(50);

-- S2. Section staff are mandatory in production (the application also always supplies one).
-- Guard: fails (and rolls back) if a NULL exists.
ALTER TABLE lecture_sections ALTER COLUMN lecturer_staff_id    SET NOT NULL;
ALTER TABLE lab_sections     ALTER COLUMN lab_teacher_staff_id SET NOT NULL;

COMMIT;
