// In-memory stand-in for attendance.repository.js, used ONLY by the automated tests. It holds synthetic
// data and mirrors the rules the real SQL applies, so the real routes, auth middleware and service can
// be exercised without any database. The real SQL is covered by attendance.db.test.js, which runs
// only against a throwaway database (see that file).

const today = (offsetDays = 0) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};

export const STAFF_A = 100;
export const STAFF_B = 101;
export const SECTION_A = 10; // owned by STAFF_A
export const SECTION_B = 11; // owned by STAFF_B
export const STUDENTS = new Map([
  [1, { full_name: 'Amal Hassan', university_id: 'U-0001' }],
  [2, { full_name: 'Bassem Saad', university_id: 'U-0002' }],
  [3, { full_name: 'Carla Nabil', university_id: 'U-0003' }],
  [4, { full_name: 'Dina Fawzy', university_id: 'U-0004' }],
  [5, { full_name: 'Emad Zaki', university_id: 'U-0005' }],
]);

export function createState() {
  return {
    sessions: new Map(),
    records: new Map(),
    audit: [],
    nextSessionId: 1,
    nextLogId: 1,
    kind: 'lecture',
    // students 1-3 enrolled in SECTION_A, 4 dropped, 5 not enrolled yet; student 1 also in SECTION_B
    enrollments: [
      { student_id: 1, section_id: SECTION_A, status: 'active' },
      { student_id: 2, section_id: SECTION_A, status: 'active' },
      { student_id: 3, section_id: SECTION_A, status: 'active' },
      { student_id: 4, section_id: SECTION_A, status: 'dropped' },
      { student_id: 1, section_id: SECTION_B, status: 'active' },
    ],
    sectionsEmpty: new Set(),
  };
}

export const state = createState();

export function resetState(kind) {
  const fresh = createState();
  fresh.kind = kind;
  for (const key of Object.keys(state)) delete state[key];
  Object.assign(state, fresh);
}

export { today };

const key = (sessionId, studentId) => `${sessionId}:${studentId}`;
const ownerOf = (sectionId) => (sectionId === SECTION_A ? STAFF_A : sectionId === SECTION_B ? STAFF_B : null);
const recordsOf = (sessionId) => [...state.records.values()].filter((r) => r.session_id === sessionId);
const enrolled = (sectionId) => state.enrollments.filter((e) => e.section_id === sectionId && e.status !== 'dropped');
const isCounted = (s, todayIso) => s.status === 'finalized' && s.session_date <= todayIso;

function counts(sessionId) {
  const recs = recordsOf(sessionId);
  return {
    roster_size: recs.length,
    present_count: recs.filter((r) => r.status === 'present').length,
    absent_count: recs.filter((r) => r.status === 'absent').length,
    unmarked_count: recs.filter((r) => r.status === 'unmarked').length,
  };
}

function sessionRow(s) {
  return { ...s, ...counts(s.session_id) };
}

/** Test helper: add a session + records directly (bypassing the service), e.g. a finalized session in the past. */
export function seedSession({ sectionId = SECTION_A, date, number, status = 'finalized', marks = {} }) {
  const session = {
    session_id: state.nextSessionId++,
    section_id: sectionId,
    session_date: date,
    session_number: number,
    status,
    created_by: ownerOf(sectionId),
    created_at: new Date().toISOString(),
    finalized_at: status === 'finalized' ? new Date().toISOString() : null,
  };
  state.sessions.set(session.session_id, session);
  for (const e of enrolled(sectionId)) {
    state.records.set(key(session.session_id, e.student_id), {
      session_id: session.session_id,
      student_id: e.student_id,
      status: marks[e.student_id] ?? 'unmarked',
    });
  }
  return session;
}

// ----------------------------------------------------------------------------- reads

export async function findSectionsByStaff(staffId) {
  return [SECTION_A, SECTION_B]
    .filter((id) => ownerOf(id) === staffId)
    .map((id) => ({
      section_id: id,
      section_name: `Section ${id}`,
      course_id: 1,
      course_code: 'CS101',
      title: 'Intro',
      semester_name: 'Fall',
      start_date: '2026-09-01',
      end_date: '2027-01-31',
      student_count: enrolled(id).length,
      finalized_sessions: [...state.sessions.values()].filter((s) => s.section_id === id && s.status === 'finalized').length,
      draft_sessions: [...state.sessions.values()].filter((s) => s.section_id === id && s.status === 'draft').length,
    }));
}

export async function findCurrentRoster(sectionId) {
  return enrolled(sectionId)
    .map((e) => ({ student_id: e.student_id, ...STUDENTS.get(e.student_id) }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
}

export async function findNextSessionNumber(sectionId) {
  const numbers = [...state.sessions.values()].filter((s) => s.section_id === sectionId && s.status !== 'cancelled').map((s) => s.session_number);
  return Math.max(0, ...numbers) + 1;
}

export async function findSessionsBySection(sectionId) {
  return [...state.sessions.values()]
    .filter((s) => s.section_id === sectionId)
    .sort((a, b) => b.session_date.localeCompare(a.session_date) || b.session_number - a.session_number)
    .map(sessionRow);
}

export async function findSessionById(sessionId) {
  const s = state.sessions.get(sessionId);
  if (!s) return null;
  return {
    ...sessionRow(s),
    section_name: `Section ${s.section_id}`,
    section_staff_id: ownerOf(s.section_id),
    course_id: 1,
    course_code: 'CS101',
    course_title: 'Intro',
    is_archived: false,
  };
}

export async function findSessionRecords(sessionId, sectionId) {
  return recordsOf(sessionId)
    .map((r) => ({
      student_id: r.student_id,
      status: r.status,
      marked_at: r.marked_at ?? null,
      ...STUDENTS.get(r.student_id),
      still_enrolled: enrolled(sectionId).some((e) => e.student_id === r.student_id),
    }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
}

export async function findCorrections(sessionId) {
  return state.audit
    .filter((a) => a.event_type === 'attendance_corrected' && a.entity_id === String(sessionId))
    .map((a, i) => ({ log_id: i + 1, created_at: new Date().toISOString(), details: a.details, corrected_by: 'Test Lecturer' }));
}

export async function findStudentStats(sectionId, todayIso) {
  return enrolled(sectionId).map((e) => {
    const rows = [...state.records.values()].filter((r) => {
      const s = state.sessions.get(r.session_id);
      return r.student_id === e.student_id && s.section_id === sectionId && isCounted(s, todayIso) && r.status !== 'unmarked';
    });
    return {
      student_id: e.student_id,
      ...STUDENTS.get(e.student_id),
      present_count: rows.filter((r) => r.status === 'present').length,
      absent_count: rows.filter((r) => r.status === 'absent').length,
    };
  });
}

export async function countCountedSessions(sectionId, todayIso) {
  return [...state.sessions.values()].filter((s) => s.section_id === sectionId && isCounted(s, todayIso)).length;
}

export async function findStudentInSection(sectionId, studentId) {
  const known = enrolled(sectionId).some((e) => e.student_id === studentId)
    || [...state.records.values()].some((r) => r.student_id === studentId && state.sessions.get(r.session_id).section_id === sectionId);
  return known ? { student_id: studentId, ...STUDENTS.get(studentId) } : null;
}

export async function findStudentHistory(sectionId, studentId) {
  return [...state.records.values()]
    .filter((r) => r.student_id === studentId && state.sessions.get(r.session_id).section_id === sectionId)
    .map((r) => {
      const s = state.sessions.get(r.session_id);
      return { session_id: s.session_id, session_date: s.session_date, session_number: s.session_number, session_status: s.status, record_status: r.status };
    })
    .sort((a, b) => b.session_date.localeCompare(a.session_date));
}

// ----------------------------------------------------------------------------- transactions

export async function inTransaction(work) {
  const backup = structuredClone({ sessions: state.sessions, records: state.records, audit: state.audit, nextSessionId: state.nextSessionId });
  try {
    return await work(createTx());
  } catch (err) {
    Object.assign(state, backup); // roll back everything the failed unit of work did
    throw err;
  }
}

function createTx() {
  return {
    nextSessionNumber: (sectionId) => findNextSessionNumber(sectionId),

    async insertSession({ sectionId, sessionDate, sessionNumber, staffId }) {
      const clash = [...state.sessions.values()].some(
        (s) => s.section_id === sectionId && s.session_number === sessionNumber && s.status !== 'cancelled',
      );
      if (clash) {
        throw Object.assign(new Error('duplicate key'), { code: '23505', constraint: `attendance_sessions_${state.kind}_number_unique` });
      }
      const session = {
        session_id: state.nextSessionId++,
        section_id: sectionId,
        session_date: sessionDate,
        session_number: sessionNumber,
        status: 'draft',
        created_by: staffId,
        created_at: new Date().toISOString(),
        finalized_at: null,
      };
      state.sessions.set(session.session_id, session);
      return { ...session };
    },

    async snapshotRoster(sessionId, sectionId) {
      const members = enrolled(sectionId);
      for (const e of members) {
        state.records.set(key(sessionId, e.student_id), { session_id: sessionId, student_id: e.student_id, status: 'unmarked' });
      }
      return members.length;
    },

    async lockSession(sessionId) {
      const s = state.sessions.get(sessionId);
      return s ? { ...s } : null;
    },

    async lockRecords(sessionId, studentIds) {
      return studentIds.map((id) => state.records.get(key(sessionId, id))).filter(Boolean).map((r) => ({ student_id: r.student_id, status: r.status }));
    },

    async countRecords(sessionId) {
      return counts(sessionId);
    },

    async updateRecords(sessionId, changes, staffId) {
      for (const c of changes) {
        const r = state.records.get(key(sessionId, c.studentId));
        r.status = c.status;
        r.marked_by = c.status === 'unmarked' ? null : staffId;
        r.marked_at = c.status === 'unmarked' ? null : new Date().toISOString();
      }
      return changes.length;
    },

    async markFinalized(sessionId) {
      Object.assign(state.sessions.get(sessionId), { status: 'finalized', finalized_at: new Date().toISOString() });
    },

    async markCancelled(sessionId) {
      state.sessions.get(sessionId).status = 'cancelled';
    },

    async audit({ userId, eventType, sessionId, details }) {
      state.audit.push({ user_id: userId, event_type: eventType, entity_type: 'attendance_session', entity_id: String(sessionId), details });
    },
  };
}
