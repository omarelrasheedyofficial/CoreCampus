// Single source of truth for Group 03 (Input validation and business logic) scenarios; scenarios-03.json is generated from it.
// Four categories only (the 35-category matrix is unchanged): TC-26 reflected XSS, TC-27 input validation, TC-28 mass assignment, TC-29 business rules.
// kind (evidence class, kept separate in reports):
//   runtime            real portal backend + real test-project DB/Auth (live API + DB assertions)
//   browser            Playwright against the real frontend + backend + test project
//   db-level           direct SQL against the isolated test DB (constraints; bypasses the API)
//   source-inspection  reads application source only
//   blocked            cannot be executed; reason and next action recorded
export const G3_PORTALS = {
  ADM: { name: 'Admin', role: 'admin' },
  STU: { name: 'Student', role: 'student' },
  LEC: { name: 'Lecturer', role: 'lecturer' },
  LAB: { name: 'Lab Teacher', role: 'lab_teacher' },
};
export const G3_TEACH = ['LEC', 'LAB'];

export const CATEGORY_TITLES = {
  'TC-26': 'Reflected XSS resistance in input and error-rendering paths',
  'TC-27': 'Input validation: missing, wrong-type, null, empty, malformed and unexpected input',
  'TC-28': 'Mass assignment: protected fields cannot be modified through unexpected properties',
  'TC-29': 'Business-logic and boundary rules',
};

export const DRIFT_BLOCK = {
  S1: {
    reason: 'Schema drift S1: the test project has narrower varchar limits than the production snapshot (e.g. titles 200 vs 255, course code 20 vs 50, section names 50 vs 100). A direct-database boundary probe above the application limit would give a result that is not representative of production.',
    requires: 'Approval of env-parity/g03-proposal/g03-sync-proposal.sql (S1 widen lengths). The scenario then runs automatically (the preflight re-reads the live schema).',
  },
  S2: {
    reason: 'Schema drift S2: lecture_sections.lecturer_staff_id and lab_sections.lab_teacher_staff_id are NOT NULL in production but nullable in the test project, so a direct-database "section without staff" probe is not representative of production.',
    requires: 'Approval of env-parity/g03-proposal/g03-sync-proposal.sql (S2 SET NOT NULL). The scenario then runs automatically.',
  },
  S4: {
    reason: 'Schema drift S4: the test project has stricter DB constraints than the production snapshot (enrollments_status_check, assignments_assignment_type_check/type_section_check, submissions_grading_consistency, students_academic_year_check, users_full_name_check). A DB-level rejection here says nothing about production, and the production default enrollments.status is "enrolled" (not an application value).',
    requires: 'Not a sync request: relaxing the test schema would weaken it. Verify read-only against production metadata later (hypothesis H-G03-1) or accept the application-level rules as the only evidence.',
  },
};

export function buildScenarios() {
  const s = {};
  const add = (id, o) => {
    s[id] = { portal: 'N/A', role: 'N/A', method: 'N/A', endpoint: 'N/A', environment: 'local backend + test project (isolated)', kind: 'runtime', ...o, category: id.match(/^(TC-\d+|PF)/)[1] };
  };
  const P = (c) => G3_PORTALS[c];
  const portalAdd = (id, code, o) => add(id, { portal: P(code).name, role: P(code).role, ...o, title: `[${P(code).name}] ${o.title}` });

  // ---- Preflight ----
  add('PF-01', { title: 'Preflight: identity of database, Auth, storage buckets, backend and browser targets is the isolated test project; production .env files are never loaded', kind: 'preflight' });
  add('PF-02', { title: 'Preflight: schema drift confirmed from saved evidence + fresh read-only snapshot, classified (intentional / affects Group 03 / equivalent) and the OTP lockout remediation objects are intact', kind: 'preflight' });
  add('PF-03', { title: 'Preflight: synthetic roles, accounts, sections, enrollments and the normal success paths exist (admin, lecturer, lab teacher, students; seeded course data)', kind: 'preflight' });
  add('PF-04', { title: 'Preflight: Admin OTP harness works without bypass (loopback mail sink, no external e-mail, OTP-gated route closed before and open after verification)', kind: 'preflight' });
  add('PF-05', { title: 'Preflight: approved Group 01/02 remediations are present (password policy, Admin create-user errors, Supabase message translation, OTP lockout, no err.message detail, reset 400 mapping) and the Auth settings are unchanged', kind: 'preflight' });
  add('PF-06', { title: 'Preflight: application rules derived from source are recorded with hashes of the files they come from', kind: 'preflight' });

  // ---- TC-26 reflected XSS ----
  for (const c of Object.keys(G3_PORTALS)) {
    portalAdd(`TC-26-${c}-01`, c, { title: 'API reflection: a harmless script marker in body, path, query and malformed JSON is never reflected in error responses; all responses are JSON with nosniff; echoed data is returned as data', method: 'multiple', endpoint: 'multiple (all input-bearing routes of the portal)' });
    portalAdd(`TC-26-${c}-UI-01`, c, { title: 'Browser, unauthenticated: marker in the login form, URL query, URL fragment and an unknown path renders as inert text; no script runs and no element is injected', kind: 'browser', environment: 'local frontend + backend + test project (Playwright)' });
    portalAdd(`TC-26-${c}-UI-02`, c, { title: 'Browser, authenticated: a marker stored through the API (names, titles, messages) is rendered as inert text in the portal pages; no script runs and no element is injected', kind: 'browser', environment: 'local frontend + backend + test project (Playwright)' });
    portalAdd(`TC-26-${c}-UI-03`, c, { title: 'Browser: the reset-password page does not render error_description (URL fragment) or token_hash/type (query) values', kind: 'browser', environment: 'local frontend + backend + test project (Playwright)' });
  }
  add('TC-26-ALL-01', { portal: 'All portals', title: '[All portals] Source inspection: no frontend sink for raw HTML (dangerouslySetInnerHTML, innerHTML, document.write, eval, insertAdjacentHTML) and no backend route that returns text/html built from input', kind: 'source-inspection', environment: 'source inspection (no server started)' });

  // ---- TC-27 input validation ----
  const adm27 = [
    ['01', 'POST /api/users: missing, wrong-type, null, empty, oversized and malformed fields and unexpected properties are rejected with 400 and nothing is created (no users row, no Auth user)', 'POST', '/api/users'],
    ['02', 'Semesters: missing/wrong-type/null/empty names and impossible or reversed dates are rejected with 400; no row is created or changed', 'POST/PUT', '/api/semesters'],
    ['03', 'Courses: invalid code, title, description, semester id and archive flag are rejected with 400/404; no row is created or changed', 'POST/PUT', '/api/courses'],
    ['04', 'Sections: invalid kind, missing or wrong-role staff, bad ids and over-long names are rejected; no section is created', 'POST/PUT', '/api/courses/:id/sections/:kind'],
    ['05', 'Enrollments: invalid student/section ids, wrong-course sections and invalid statuses are rejected; no enrollment is created or changed', 'POST/PUT', '/api/courses/:id/enrollments'],
    ['06', 'User administration: invalid roles, profile fields, status flag, search/role query values and path ids are rejected; user state is unchanged', 'PATCH/PUT', '/api/users/:id/*'],
    ['07', 'Malformed JSON, wrong content type, oversized body (>100 kB) and unknown routes return safe JSON errors without stack traces or internal detail', 'POST', '/api/*'],
    ['08', 'Profile: invalid phone numbers and wrong types are rejected; the stored phone is unchanged', 'PATCH', '/api/profile'],
  ];
  for (const [n, t, method, endpoint] of adm27) portalAdd(`TC-27-ADM-${n}`, 'ADM', { title: t, method, endpoint });

  const teach27 = (c) => {
    const base = c === 'LEC' ? 'lecture-sections' : 'lab-sections';
    return [
      ['01', 'Assignments: missing/wrong-type/null/empty title, invalid or out-of-range dates, over-long text and malformed ids are rejected; nothing is created or changed', 'POST/PUT', `/api/${base}/:id/assignments`],
      ['02', 'Announcements: missing/wrong-type/empty title or message, invalid scope and over-long text are rejected; nothing is created or changed', 'POST/PUT', `/api/${base}/:id/announcements`],
      ['03', 'Grading: non-numeric, null, empty, NaN-like, array/object and over-precise grades and over-long feedback are rejected; the submission is unchanged', 'PUT', '/api/submissions/:id/grade'],
      ['04', 'Materials: missing/empty/over-long title on upload and rename and wrong file field are rejected; nothing is created or renamed', 'POST/PATCH', `/api/${base}/:id/materials`],
      ['05', 'Path ids and query values (non-numeric, negative, zero, overflow, exponent, array) and malformed JSON / oversized body return safe errors', 'GET/POST', '/api/*'],
      ['06', 'Profile: invalid phone numbers and wrong types are rejected; the stored phone is unchanged', 'PATCH', '/api/profile'],
    ];
  };
  for (const c of G3_TEACH) for (const [n, t, method, endpoint] of teach27(c)) portalAdd(`TC-27-${c}-${n}`, c, { title: t, method, endpoint });

  const stu27 = [
    ['01', 'Submission upload: missing file, wrong extension, wrong signature and empty file are rejected with 400; no submission row is created', 'PUT', '/api/assignments/:id/submission'],
    ['02', 'Path ids and query values (non-numeric, negative, zero, overflow, exponent, array) on assignments, courses, materials return safe errors', 'GET', '/api/*'],
    ['03', 'Malformed JSON, wrong content type, oversized body and unknown routes return safe JSON errors without stack traces', 'PATCH', '/api/*'],
    ['04', 'Profile: invalid phone numbers and wrong types are rejected; the stored phone is unchanged', 'PATCH', '/api/profile'],
  ];
  for (const [n, t, method, endpoint] of stu27) portalAdd(`TC-27-STU-${n}`, 'STU', { title: t, method, endpoint });

  // DB-level (drift-dependent) probes: bypass the API on the isolated test DB
  add('TC-27-ALL-DB-01', { portal: 'All portals (shared schema)', title: '[DB level] Boundary: a value at the PRODUCTION column limit (title 255, course code 50, section name 100) is accepted and one above it is rejected by the database', kind: 'db-level', environment: 'isolated test DB (direct SQL)', blocked: DRIFT_BLOCK.S1 });
  add('TC-27-ALL-DB-02', { portal: 'All portals (shared schema)', title: '[DB level] A section without a teacher is rejected by the database (NOT NULL as in production)', kind: 'db-level', environment: 'isolated test DB (direct SQL)', blocked: DRIFT_BLOCK.S2 });

  // ---- TC-28 mass assignment ----
  const adm28 = [
    ['01', 'POST /api/users with extra protected properties (userId, authUserId, isActive, createdAt, id): server-generated values win; the created account is active and unlinked from the supplied ids', 'POST', '/api/users'],
    ['02', 'PATCH /api/users/:id (name only) with extra properties (email, isActive, roles, authUserId, userId): only the name changes', 'PATCH', '/api/users/:id'],
    ['03', 'Status, roles and profile endpoints with extra properties (userId, authUserId, studentId, staffId, email, fullName, isActive): only the endpoint\'s own fields change', 'PUT/PATCH', '/api/users/:id/*'],
    ['04', 'Semester, course, section and enrollment updates with extra properties (courseCount, semesterId, courseId, studentId, enrolledAt, createdAt): protected state is unchanged', 'PUT', '/api/semesters|courses|sections|enrollments'],
    ['05', 'Profile PATCH with protected properties (fullName, email, roles, staff/student profile fields, isActive): only the phone number changes', 'PATCH', '/api/profile'],
  ];
  for (const [n, t, method, endpoint] of adm28) portalAdd(`TC-28-ADM-${n}`, 'ADM', { title: t, method, endpoint });
  for (const c of G3_TEACH) {
    const base = c === 'LEC' ? 'lecture-sections' : 'lab-sections';
    portalAdd(`TC-28-${c}-01`, c, { title: 'Assignment create/update with extra properties (createdBy, courseId, section ids, type, createdAt): ownership, course, section and type are taken from the server', method: 'POST/PUT', endpoint: `/api/${base}/:id/assignments` });
    portalAdd(`TC-28-${c}-02`, c, { title: 'Announcement create/update with extra properties (postedBy, courseId, section ids, createdAt): author, course and section are taken from the server', method: 'POST/PUT', endpoint: `/api/${base}/:id/announcements` });
    portalAdd(`TC-28-${c}-03`, c, { title: 'Grading with extra properties (gradedBy, gradedAt, studentId, assignmentId, submittedAt, storageKey, originalFilename): only grade and feedback are written; the grader is the caller', method: 'PUT', endpoint: '/api/submissions/:id/grade' });
    portalAdd(`TC-28-${c}-04`, c, { title: 'Material rename with extra properties (storageKey, mimeType, fileSize, section ids, uploadedBy): only the title changes', method: 'PATCH', endpoint: '/api/materials/:id' });
    portalAdd(`TC-28-${c}-05`, c, { title: 'Profile PATCH with protected properties (fullName, email, roles, staff fields, isActive): only the phone number changes', method: 'PATCH', endpoint: '/api/profile' });
  }
  portalAdd('TC-28-STU-01', 'STU', { title: 'Submission upload with extra form fields (grade, feedback, gradedBy, gradedAt, studentId, assignmentId): the submission stays ungraded and bound to the caller and the path assignment', method: 'PUT', endpoint: '/api/assignments/:id/submission' });
  portalAdd('TC-28-STU-02', 'STU', { title: 'Profile PATCH with protected properties (fullName, email, roles, universityId, major, academicYear, isActive): only the phone number changes', method: 'PATCH', endpoint: '/api/profile' });

  // ---- TC-29 business rules ----
  const adm29 = [
    ['01', 'Semester rules: end date after start date (one-day boundary accepted, equal/reversed rejected), valid calendar dates (leap day), name 60/61; delete refused while courses exist', 'POST/PUT/DELETE', '/api/semesters'],
    ['02', 'Course rules: code 2-20 characters of A-Z, 0-9, "-" (case-normalised), title 200/201, description 2000/2001, unique code per semester (409), archive flag', 'POST/PUT', '/api/courses'],
    ['03', 'Section rules: staff must hold the matching role, one lecturer/lab teacher per course (409), name 50/51, archived course refuses sections, delete refused while students are enrolled', 'POST/PUT/DELETE', '/api/courses/:id/sections/:kind'],
    ['04', 'Enrollment rules: active students only, sections must belong to the course, duplicate refused (409), dropped enrollment can be re-activated, archived course refuses enrollment, status in {active, dropped, completed}', 'POST/PUT', '/api/courses/:id/enrollments'],
    ['05', 'User rules: no self-deactivation, no removal of the own admin role, role needs its profile, teaching/enrolled role cannot be removed while in use, academic year 1-7, phone 1-15 digits', 'PATCH/PUT', '/api/users/:id/*'],
  ];
  for (const [n, t, method, endpoint] of adm29) portalAdd(`TC-29-ADM-${n}`, 'ADM', { title: t, method, endpoint });
  for (const c of G3_TEACH) {
    const base = c === 'LEC' ? 'lecture-sections' : 'lab-sections';
    portalAdd(`TC-29-${c}-01`, c, { title: 'Grade bounds: 0, 0.01, 50.5, 99.99 and 100 accepted; -0.01, 100.01 and 3 decimals rejected with 400 and the stored grade is unchanged', method: 'PUT', endpoint: '/api/submissions/:id/grade' });
    portalAdd(`TC-29-${c}-02`, c, { title: 'Assignment rules: due date must be in the future (unchanged past due date may be kept on update), year range 2000-2100, title 200/201, instructions 5000/5001, delete refused while submissions exist', method: 'POST/PUT/DELETE', endpoint: `/api/${base}/:id/assignments` });
    portalAdd(`TC-29-${c}-03`, c, { title: c === 'LEC' ? 'Announcement rules: section and course-wide scopes allowed for lecturers, invalid scope rejected, only the author may edit or delete, title 200/201, message 5000/5001' : 'Announcement rules: section scope only (course-wide refused with 403), only the author may edit or delete, title 200/201, message 5000/5001', method: 'POST/PUT/DELETE', endpoint: `/api/${base}/:id/announcements` });
    portalAdd(`TC-29-${c}-04`, c, { title: 'Ownership relationships: another teacher\'s section, assignment, announcement and submission are refused (403/404); an assignment of the other teaching type is refused; state is unchanged', method: 'GET/PUT/DELETE', endpoint: '/api/*' });
  }
  portalAdd('TC-29-STU-01', 'STU', { title: 'Submission rules: before the deadline accepted and replaceable; after the deadline refused (400); graded submission refused (409); completed (read-only) enrollment refused (403); dropped enrollment sees nothing (404); state unchanged on every rejection', method: 'PUT', endpoint: '/api/assignments/:id/submission' });
  portalAdd('TC-29-STU-02', 'STU', { title: 'Visibility relationships: only assignments/courses/materials of own enrollments are visible; other students\' and unenrolled courses return 404', method: 'GET', endpoint: '/api/assignments, /api/courses/:id, /api/courses/:id/materials' });
  add('TC-29-ALL-DB-01', { portal: 'All portals (shared schema)', title: '[DB level] Equivalent constraints present in production and test: unique course code per semester, unique section name per course, unique submission per student and assignment, unique e-mail, grade 0-100, single section on announcements/assignments', kind: 'db-level', environment: 'isolated test DB (direct SQL)' });
  add('TC-29-ALL-DB-02', { portal: 'All portals (shared schema)', title: '[DB level] Test-schema-only rules (enrollment status check, assignment type check, grading consistency, academic year check): rejection is not representative of production', kind: 'blocked', environment: 'isolated test DB (direct SQL)', blocked: DRIFT_BLOCK.S4 });

  return s;
}
