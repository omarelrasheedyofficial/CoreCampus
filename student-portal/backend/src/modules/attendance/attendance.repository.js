import { query } from '../../config/db.js';

// Read-only. The student id always comes from the authenticated account on the server, never from the request.
// A session counts only when it is finalized and dated today or earlier; drafts, cancelled and future sessions
// never match. A student only has a record for sessions that existed while they were on the roster.

/**
 * Present/absent counts per lecture and lab for each of the student's non-dropped enrollments.
 * Sessions are matched through the COURSE of their section, so history survives a change of section.
 */
export async function findCourseStats(studentId, today, courseId = null) {
  const { rows } = await query(
    `SELECT e.enrollment_id, e.lab_section_id,
            c.course_id, c.course_code, c.title, c.description,
            sem.name AS semester_name, sem.start_date, sem.end_date,
            ls.section_name AS lecture_section_name,
            lab.section_name AS lab_section_name,
            cnt.lecture_present, cnt.lecture_absent, cnt.lab_present, cnt.lab_absent
       FROM enrollments e
       JOIN courses c           ON c.course_id = e.course_id AND c.is_archived = FALSE
       JOIN semesters sem       ON sem.semester_id = c.semester_id
       JOIN lecture_sections ls ON ls.lecture_section_id = e.lecture_section_id
       LEFT JOIN lab_sections lab ON lab.lab_section_id = e.lab_section_id
       LEFT JOIN LATERAL (
              SELECT count(*) FILTER (WHERE s.lecture_section_id IS NOT NULL AND r.status = 'present')::int AS lecture_present,
                     count(*) FILTER (WHERE s.lecture_section_id IS NOT NULL AND r.status = 'absent')::int  AS lecture_absent,
                     count(*) FILTER (WHERE s.lab_section_id IS NOT NULL AND r.status = 'present')::int     AS lab_present,
                     count(*) FILTER (WHERE s.lab_section_id IS NOT NULL AND r.status = 'absent')::int      AS lab_absent
                FROM attendance_records r
                JOIN attendance_sessions s ON s.session_id = r.session_id
                LEFT JOIN lecture_sections sl ON sl.lecture_section_id = s.lecture_section_id
                LEFT JOIN lab_sections sb     ON sb.lab_section_id = s.lab_section_id
               WHERE r.student_id = e.student_id
                 AND COALESCE(sl.course_id, sb.course_id) = e.course_id
                 AND s.status = 'finalized'
                 AND s.session_date <= $2::date
                 AND r.status IN ('present', 'absent')
            ) cnt ON TRUE
      WHERE e.student_id = $1
        AND e.status <> 'dropped'
        AND ($3::int IS NULL OR e.course_id = $3::int)
      ORDER BY sem.start_date DESC, c.course_code`,
    [studentId, today, courseId],
  );
  return rows;
}

export async function findCourseHistory(studentId, courseId, today) {
  const { rows } = await query(
    `SELECT s.session_id, s.session_date, s.session_number, r.status,
            CASE WHEN s.lecture_section_id IS NOT NULL THEN 'lecture' ELSE 'lab' END AS session_type
       FROM attendance_records r
       JOIN attendance_sessions s ON s.session_id = r.session_id
       LEFT JOIN lecture_sections sl ON sl.lecture_section_id = s.lecture_section_id
       LEFT JOIN lab_sections sb     ON sb.lab_section_id = s.lab_section_id
      WHERE r.student_id = $1
        AND COALESCE(sl.course_id, sb.course_id) = $2
        AND s.status = 'finalized'
        AND s.session_date <= $3::date
        AND r.status IN ('present', 'absent')
      ORDER BY s.session_date DESC, session_type, s.session_number DESC`,
    [studentId, courseId, today],
  );
  return rows;
}
