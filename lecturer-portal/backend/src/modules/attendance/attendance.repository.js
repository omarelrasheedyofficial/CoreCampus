import { query, withTransaction } from '../../config/db.js';
import { TEACHING } from '../../config/teaching.js';

// This module serves ONE kind of section per portal (lecture sections in the Lecturer portal, lab
// sections in the Lab Teacher portal). Identifiers below come from this fixed whitelist, never from
// a request, so they are safe to place in SQL text. All values are always bound parameters.
const KINDS = Object.freeze({
  lecture: { table: 'lecture_sections', col: 'lecture_section_id', staffCol: 'lecturer_staff_id' },
  lab: { table: 'lab_sections', col: 'lab_section_id', staffCol: 'lab_teacher_staff_id' },
});

const kind = KINDS[TEACHING.kind];
if (!kind) throw new Error(`Attendance: unsupported teaching kind "${TEACHING.kind}".`);

const { table: SECTION_TABLE, col: SECTION_COL, staffCol: STAFF_COL } = kind;

const SESSION_COUNTS = `
  count(r.student_id)::int                              AS roster_size,
  count(*) FILTER (WHERE r.status = 'present')::int     AS present_count,
  count(*) FILTER (WHERE r.status = 'absent')::int      AS absent_count,
  count(*) FILTER (WHERE r.status = 'unmarked')::int    AS unmarked_count`;

// ---------------------------------------------------------------------------------------------
// Reads (pool)
// ---------------------------------------------------------------------------------------------

export async function findSectionsByStaff(staffId) {
  const { rows } = await query(
    `SELECT sec.${SECTION_COL} AS section_id, sec.section_name,
            c.course_id, c.course_code, c.title,
            sem.name AS semester_name, sem.start_date, sem.end_date,
            (SELECT count(*)::int FROM enrollments e
              WHERE e.${SECTION_COL} = sec.${SECTION_COL} AND e.status <> 'dropped') AS student_count,
            (SELECT count(*)::int FROM attendance_sessions s
              WHERE s.${SECTION_COL} = sec.${SECTION_COL} AND s.status = 'finalized') AS finalized_sessions,
            (SELECT count(*)::int FROM attendance_sessions s
              WHERE s.${SECTION_COL} = sec.${SECTION_COL} AND s.status = 'draft') AS draft_sessions
       FROM ${SECTION_TABLE} sec
       JOIN courses c     ON c.course_id = sec.course_id
       JOIN semesters sem ON sem.semester_id = c.semester_id
      WHERE sec.${STAFF_COL} = $1
        AND c.is_archived = FALSE
      ORDER BY sem.start_date DESC, c.course_code, sec.section_name`,
    [staffId],
  );
  return rows;
}

/** Students currently enrolled in the section. Only what the attendance screens need (no e-mail, phone, ...). */
export async function findCurrentRoster(sectionId) {
  const { rows } = await query(
    `SELECT st.student_id, st.university_id, u.full_name
       FROM enrollments e
       JOIN students st ON st.student_id = e.student_id
       JOIN users u     ON u.user_id = st.user_id
      WHERE e.${SECTION_COL} = $1
        AND e.status <> 'dropped'
      ORDER BY u.full_name, st.university_id`,
    [sectionId],
  );
  return rows;
}

export async function findNextSessionNumber(sectionId) {
  const { rows } = await query(
    `SELECT COALESCE(max(session_number), 0)::int + 1 AS next_number
       FROM attendance_sessions
      WHERE ${SECTION_COL} = $1 AND status <> 'cancelled'`,
    [sectionId],
  );
  return rows[0].next_number;
}

export async function findSessionsBySection(sectionId) {
  const { rows } = await query(
    `SELECT s.session_id, s.${SECTION_COL} AS section_id, s.session_date, s.session_number, s.status,
            s.created_at, s.finalized_at, ${SESSION_COUNTS}
       FROM attendance_sessions s
       LEFT JOIN attendance_records r ON r.session_id = s.session_id
      WHERE s.${SECTION_COL} = $1
      GROUP BY s.session_id
      ORDER BY s.session_date DESC, s.session_number DESC`,
    [sectionId],
  );
  return rows;
}

/** One session of THIS portal's kind (a session of the other kind is simply "not found"), with its owner and counts. */
export async function findSessionById(sessionId) {
  const { rows } = await query(
    `SELECT s.session_id, s.${SECTION_COL} AS section_id, s.session_date, s.session_number, s.status,
            s.created_at, s.finalized_at,
            sec.section_name, sec.${STAFF_COL} AS section_staff_id,
            c.course_id, c.course_code, c.title AS course_title, c.is_archived,
            ${SESSION_COUNTS}
       FROM attendance_sessions s
       JOIN ${SECTION_TABLE} sec ON sec.${SECTION_COL} = s.${SECTION_COL}
       JOIN courses c            ON c.course_id = sec.course_id
       LEFT JOIN attendance_records r ON r.session_id = s.session_id
      WHERE s.session_id = $1
        AND s.${SECTION_COL} IS NOT NULL
      GROUP BY s.session_id, sec.${SECTION_COL}, c.course_id`,
    [sessionId],
  );
  return rows[0] ?? null;
}

export async function findSessionRecords(sessionId, sectionId) {
  const { rows } = await query(
    `SELECT r.student_id, r.status, r.marked_at, st.university_id, u.full_name,
            (e.status IS NOT NULL AND e.status <> 'dropped') AS still_enrolled
       FROM attendance_records r
       JOIN students st ON st.student_id = r.student_id
       JOIN users u     ON u.user_id = st.user_id
       LEFT JOIN enrollments e ON e.student_id = r.student_id AND e.${SECTION_COL} = $2
      WHERE r.session_id = $1
      ORDER BY u.full_name, st.university_id`,
    [sessionId, sectionId],
  );
  return rows;
}

export async function findCorrections(sessionId) {
  const { rows } = await query(
    `SELECT a.log_id, a.created_at, a.details, u.full_name AS corrected_by
       FROM audit_logs a
       LEFT JOIN users u ON u.user_id = a.user_id
      WHERE a.event_type = 'attendance_corrected'
        AND a.entity_type = 'attendance_session'
        AND a.entity_id = $1
      ORDER BY a.created_at DESC, a.log_id DESC`,
    [String(sessionId)],
  );
  return rows;
}

/**
 * Present / absent counts per currently enrolled student, over COUNTED sessions only:
 * finalized, dated today or earlier. Drafts, cancelled and future sessions never match, and a
 * student only has a record for sessions that existed when they were on the roster.
 */
export async function findStudentStats(sectionId, today) {
  const { rows } = await query(
    `SELECT st.student_id, st.university_id, u.full_name,
            count(c.status) FILTER (WHERE c.status = 'present')::int AS present_count,
            count(c.status) FILTER (WHERE c.status = 'absent')::int  AS absent_count
       FROM enrollments e
       JOIN students st ON st.student_id = e.student_id
       JOIN users u     ON u.user_id = st.user_id
       LEFT JOIN (
              SELECT r.student_id, r.status
                FROM attendance_records r
                JOIN attendance_sessions s ON s.session_id = r.session_id
               WHERE s.${SECTION_COL} = $1
                 AND s.status = 'finalized'
                 AND s.session_date <= $2::date
                 AND r.status IN ('present', 'absent')
            ) c ON c.student_id = e.student_id
      WHERE e.${SECTION_COL} = $1
        AND e.status <> 'dropped'
      GROUP BY st.student_id, st.university_id, u.full_name
      ORDER BY u.full_name, st.university_id`,
    [sectionId, today],
  );
  return rows;
}

export async function countCountedSessions(sectionId, today) {
  const { rows } = await query(
    `SELECT count(*)::int AS counted
       FROM attendance_sessions
      WHERE ${SECTION_COL} = $1 AND status = 'finalized' AND session_date <= $2::date`,
    [sectionId, today],
  );
  return rows[0].counted;
}

/** A student that is enrolled in the section now, or that has attendance history in it. */
export async function findStudentInSection(sectionId, studentId) {
  const { rows } = await query(
    `SELECT st.student_id, st.university_id, u.full_name
       FROM students st
       JOIN users u ON u.user_id = st.user_id
      WHERE st.student_id = $2
        AND (EXISTS (SELECT 1 FROM enrollments e
                      WHERE e.student_id = st.student_id AND e.${SECTION_COL} = $1 AND e.status <> 'dropped')
          OR EXISTS (SELECT 1 FROM attendance_records r
                       JOIN attendance_sessions s ON s.session_id = r.session_id
                      WHERE r.student_id = st.student_id AND s.${SECTION_COL} = $1))`,
    [sectionId, studentId],
  );
  return rows[0] ?? null;
}

export async function findStudentHistory(sectionId, studentId) {
  const { rows } = await query(
    `SELECT s.session_id, s.session_date, s.session_number, s.status AS session_status, r.status AS record_status
       FROM attendance_records r
       JOIN attendance_sessions s ON s.session_id = r.session_id
      WHERE s.${SECTION_COL} = $1 AND r.student_id = $2
      ORDER BY s.session_date DESC, s.session_number DESC`,
    [sectionId, studentId],
  );
  return rows;
}

// ---------------------------------------------------------------------------------------------
// Writes: every function below receives the transaction client from inTransaction()
// ---------------------------------------------------------------------------------------------

export function inTransaction(work) {
  return withTransaction((client) => work(createTransaction(client)));
}

function createTransaction(client) {
  const run = async (text, params) => (await client.query(text, params)).rows;

  return {
    async nextSessionNumber(sectionId) {
      const rows = await run(
        `SELECT COALESCE(max(session_number), 0)::int + 1 AS next_number
           FROM attendance_sessions WHERE ${SECTION_COL} = $1 AND status <> 'cancelled'`,
        [sectionId],
      );
      return rows[0].next_number;
    },

    async insertSession({ sectionId, sessionDate, sessionNumber, staffId }) {
      const rows = await run(
        `INSERT INTO attendance_sessions (${SECTION_COL}, session_date, session_number, created_by)
         VALUES ($1, $2::date, $3, $4)
         RETURNING session_id, ${SECTION_COL} AS section_id, session_date, session_number, status, created_at, finalized_at`,
        [sectionId, sessionDate, sessionNumber, staffId],
      );
      return rows[0];
    },

    /** The roster snapshot: one 'unmarked' record per student enrolled in the section right now. */
    async snapshotRoster(sessionId, sectionId) {
      const rows = await run(
        `INSERT INTO attendance_records (session_id, student_id)
         SELECT $1, e.student_id
           FROM enrollments e
          WHERE e.${SECTION_COL} = $2 AND e.status <> 'dropped'
         RETURNING student_id`,
        [sessionId, sectionId],
      );
      return rows.length;
    },

    /** Locks the session row so state changes (save / finalize / correct / cancel) cannot interleave. */
    async lockSession(sessionId) {
      const rows = await run(
        `SELECT session_id, ${SECTION_COL} AS section_id, session_date, session_number, status
           FROM attendance_sessions
          WHERE session_id = $1 AND ${SECTION_COL} IS NOT NULL
          FOR UPDATE`,
        [sessionId],
      );
      return rows[0] ?? null;
    },

    async lockRecords(sessionId, studentIds) {
      return run(
        `SELECT student_id, status FROM attendance_records
          WHERE session_id = $1 AND student_id = ANY($2::int[])
          FOR UPDATE`,
        [sessionId, studentIds],
      );
    },

    async countRecords(sessionId) {
      const rows = await run(
        `SELECT count(*)::int AS roster_size,
                count(*) FILTER (WHERE status = 'present')::int  AS present_count,
                count(*) FILTER (WHERE status = 'absent')::int   AS absent_count,
                count(*) FILTER (WHERE status = 'unmarked')::int AS unmarked_count
           FROM attendance_records WHERE session_id = $1`,
        [sessionId],
      );
      return rows[0];
    },

    async updateRecords(sessionId, changes, staffId) {
      const rows = await run(
        `UPDATE attendance_records r
            SET status    = v.status,
                marked_by = CASE WHEN v.status = 'unmarked' THEN NULL ELSE $3::int END,
                marked_at = CASE WHEN v.status = 'unmarked' THEN NULL ELSE now() END
           FROM unnest($2::int[], $4::text[]) AS v(student_id, status)
          WHERE r.session_id = $1 AND r.student_id = v.student_id
          RETURNING r.student_id`,
        [sessionId, changes.map((c) => c.studentId), staffId, changes.map((c) => c.status)],
      );
      return rows.length;
    },

    async markFinalized(sessionId) {
      await run(
        `UPDATE attendance_sessions SET status = 'finalized', finalized_at = now() WHERE session_id = $1`,
        [sessionId],
      );
    },

    async markCancelled(sessionId) {
      await run(`UPDATE attendance_sessions SET status = 'cancelled' WHERE session_id = $1`, [sessionId]);
    },

    /** Audit rows written here commit or roll back together with the attendance change itself. */
    async audit({ userId, eventType, sessionId, details }) {
      await run(
        `INSERT INTO audit_logs (user_id, event_type, entity_type, entity_id, details)
         VALUES ($1, $2, 'attendance_session', $3, $4::jsonb)`,
        [userId, eventType, String(sessionId), JSON.stringify(details)],
      );
    },
  };
}
