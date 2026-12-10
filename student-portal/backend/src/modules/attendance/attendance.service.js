import { AppError } from '../../middleware/error.middleware.js';
import { attendanceConfig, todayIso } from '../../config/attendance.js';
import { requiredId } from '../../utils/validation.js';
import * as repository from './attendance.repository.js';
import { buildStats, combineStats, isBelowThreshold } from './attendance.calculations.js';

function requireStudent(user) {
  if (!user.studentId) throw new AppError('No student profile is linked to this account.', 403);
}

function withWarning(stats) {
  return { ...stats, belowMinimum: isBelowThreshold(stats, attendanceConfig.minPercent) };
}

function toCourseDto(row) {
  const lecture = buildStats({ present: row.lecture_present, absent: row.lecture_absent });
  const lab = buildStats({ present: row.lab_present, absent: row.lab_absent });
  return {
    course: {
      courseId: row.course_id,
      code: row.course_code,
      title: row.title,
      semester: row.semester_name,
    },
    lectureSectionName: row.lecture_section_name,
    labSectionName: row.lab_section_id ? row.lab_section_name : null,
    hasLab: Boolean(row.lab_section_id),
    lecture: withWarning(lecture),
    lab: withWarning(lab),
    // Total attended / total eligible, NOT the average of the two percentages.
    combined: withWarning(combineStats(lecture, lab)),
  };
}

/** Attendance of the signed-in student for each enrolled course. */
export async function getMyAttendance(user) {
  requireStudent(user);
  const rows = await repository.findCourseStats(user.studentId, todayIso());
  return { minPercent: attendanceConfig.minPercent, courses: rows.map(toCourseDto) };
}

/** One overall picture across all the student's courses. */
export async function getMySummary(user) {
  requireStudent(user);
  const { minPercent, courses } = await getMyAttendance(user);
  return {
    minPercent,
    courseCount: courses.length,
    coursesBelowMinimum: courses.filter((c) => c.combined.belowMinimum).length,
    lecture: withWarning(combineStats(...courses.map((c) => c.lecture))),
    lab: withWarning(combineStats(...courses.map((c) => c.lab))),
    combined: withWarning(combineStats(...courses.map((c) => c.combined))),
  };
}

export async function getMyCourseAttendance(user, rawCourseId) {
  requireStudent(user);
  const courseId = requiredId(rawCourseId, 'course id');
  const today = todayIso();
  const [row] = await repository.findCourseStats(user.studentId, today, courseId);
  // Not enrolled (or dropped / archived) is indistinguishable from "does not exist".
  if (!row) throw new AppError('Course not found.', 404);

  const history = await repository.findCourseHistory(user.studentId, courseId, today);
  return {
    minPercent: attendanceConfig.minPercent,
    ...toCourseDto(row),
    history: history.map((h) => ({
      sessionId: h.session_id,
      sessionDate: h.session_date,
      sessionNumber: h.session_number,
      type: h.session_type,
      status: h.status,
    })),
  };
}
