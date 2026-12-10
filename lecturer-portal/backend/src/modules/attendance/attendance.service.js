import { AppError } from '../../middleware/error.middleware.js';
import { AUDIT_EVENTS } from '../../config/audit.js';
import { attendanceConfig, todayIso } from '../../config/attendance.js';
import { getOwnedSection, TEACHING } from '../../config/teaching.js';
import { oneOf, optionalInt, requiredDate, requiredId, requiredString } from '../../utils/validation.js';
import * as repository from './attendance.repository.js';
import {
  RECORD_STATUS,
  SESSION_STATUS,
  buildStats,
  combineStats,
  isBelowThreshold,
  isCountedSession,
  sessionRates,
} from './attendance.calculations.js';

const MAX_RECORDS_PER_REQUEST = 1000;
const MAX_SESSION_NUMBER = 200;
const MIN_SESSION_DATE = '2000-01-01';
const MAX_DAYS_AHEAD = 366;
const DRAFT_STATUSES = Object.values(RECORD_STATUS);
const FINAL_STATUSES = [RECORD_STATUS.PRESENT, RECORD_STATUS.ABSENT];
const NUMBER_UNIQUE_CONSTRAINTS = new Set([
  'attendance_sessions_lecture_number_unique',
  'attendance_sessions_lab_number_unique',
]);

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

function asObject(body) {
  return body !== null && typeof body === 'object' && !Array.isArray(body) ? body : {};
}

function addDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function parseSessionDate(value) {
  const date = requiredDate(value, 'Session date');
  if (date < MIN_SESSION_DATE || date > addDays(todayIso(), MAX_DAYS_AHEAD)) {
    throw new AppError('Session date is out of range.', 400);
  }
  return date;
}

function parseReason(value, { required }) {
  if (!required && (value === undefined || value === null || value === '')) return null;
  const reason = requiredString(value, 'Reason', { max: 500 });
  if (required && reason.length < 5) throw new AppError('Reason must be at least 5 characters.', 400);
  return reason;
}

/** [{ studentId, status }] -> validated, de-duplicated list. */
function parseStatusList(value, field, allowedStatuses) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new AppError(`${field} must be a non-empty list.`, 400);
  }
  if (value.length > MAX_RECORDS_PER_REQUEST) {
    throw new AppError(`${field} may contain at most ${MAX_RECORDS_PER_REQUEST} students.`, 400);
  }
  const seen = new Set();
  return value.map((item) => {
    const entry = asObject(item);
    const studentId = requiredId(entry.studentId, 'student id');
    if (seen.has(studentId)) throw new AppError('A student appears more than once in the list.', 400);
    seen.add(studentId);
    return { studentId, status: oneOf(entry.status, 'Status', allowedStatuses) };
  });
}

function toSessionDto(row, today) {
  const present = row.present_count ?? 0;
  const absent = row.absent_count ?? 0;
  const unmarked = row.unmarked_count ?? 0;
  const session = {
    sessionId: row.session_id,
    sectionId: row.section_id,
    sessionDate: row.session_date,
    sessionNumber: row.session_number,
    status: row.status,
    createdAt: row.created_at,
    finalizedAt: row.finalized_at,
    presentCount: present,
    absentCount: absent,
    unmarkedCount: unmarked,
    ...sessionRates({ present, absent, unmarked }),
  };
  return { ...session, countsTowardStatistics: isCountedSession(session, today) };
}

function toStatsDto(counts) {
  const stats = buildStats({ present: counts.present_count, absent: counts.absent_count });
  return { ...stats, belowMinimum: isBelowThreshold(stats, attendanceConfig.minPercent) };
}

async function requireSection(user, rawSectionId) {
  return getOwnedSection(user, requiredId(rawSectionId, 'section id'));
}

/**
 * Loads a session and proves it belongs to a section assigned to the signed-in staff member.
 * A session that is missing, of the other kind (lecture vs lab) or somebody else's is the same
 * 404, so ids cannot be probed.
 */
async function loadOwnedSession(user, rawSessionId) {
  if (!user.staffId) throw new AppError('No staff profile is linked to this account.', 403);
  const row = await repository.findSessionById(requiredId(rawSessionId, 'session id'));
  if (!row || row.is_archived || row.section_staff_id !== user.staffId) {
    throw new AppError('Attendance session not found.', 404);
  }
  return row;
}

async function lockOwnedSession(tx, sessionId, expectedSectionId) {
  const locked = await tx.lockSession(sessionId);
  if (!locked || locked.section_id !== expectedSectionId) {
    throw new AppError('Attendance session not found.', 404);
  }
  return locked;
}

function auditBase(row) {
  return { kind: TEACHING.kind, sectionId: row.section_id, sessionNumber: row.session_number, sessionDate: row.session_date };
}

// ---------------------------------------------------------------------------------------------
// sections and roster
// ---------------------------------------------------------------------------------------------

export async function listSections(user) {
  if (!user.staffId) throw new AppError('No staff profile is linked to this account.', 403);
  const rows = await repository.findSectionsByStaff(user.staffId);
  return rows.map((row) => ({
    sectionId: row.section_id,
    name: row.section_name,
    kind: TEACHING.kind,
    course: { courseId: row.course_id, code: row.course_code, title: row.title },
    semester: { name: row.semester_name, startDate: row.start_date, endDate: row.end_date },
    studentCount: row.student_count,
    finalizedSessions: row.finalized_sessions,
    draftSessions: row.draft_sessions,
  }));
}

export async function getSectionStudents(user, rawSectionId) {
  const section = await requireSection(user, rawSectionId);
  const sectionId = section[TEACHING.sectionColumn];
  const [students, nextSessionNumber] = await Promise.all([
    repository.findCurrentRoster(sectionId),
    repository.findNextSessionNumber(sectionId),
  ]);
  return {
    sectionId,
    nextSessionNumber,
    students: students.map((s) => ({ studentId: s.student_id, universityId: s.university_id, fullName: s.full_name })),
  };
}

// ---------------------------------------------------------------------------------------------
// sessions
// ---------------------------------------------------------------------------------------------

export async function createSession(user, body) {
  const input = asObject(body);
  const section = await requireSection(user, input.sectionId);
  const sectionId = section[TEACHING.sectionColumn];
  const sessionDate = parseSessionDate(input.sessionDate);
  const requestedNumber = optionalInt(input.sessionNumber, 'Session number', { min: 1, max: MAX_SESSION_NUMBER });

  let created;
  try {
    created = await repository.inTransaction(async (tx) => {
      const sessionNumber = requestedNumber ?? (await tx.nextSessionNumber(sectionId));
      if (sessionNumber > MAX_SESSION_NUMBER) throw new AppError('This section has reached the maximum number of sessions.', 409);

      const session = await tx.insertSession({ sectionId, sessionDate, sessionNumber, staffId: user.staffId });
      const rosterSize = await tx.snapshotRoster(session.session_id, sectionId);
      if (rosterSize === 0) {
        throw new AppError('This section has no enrolled students, so no attendance session can be created.', 409);
      }
      await tx.audit({
        userId: user.userId,
        eventType: AUDIT_EVENTS.ATTENDANCE_SESSION_CREATED,
        sessionId: session.session_id,
        details: { ...auditBase(session), rosterSize },
      });
      return { ...session, roster_size: rosterSize, present_count: 0, absent_count: 0, unmarked_count: rosterSize };
    });
  } catch (err) {
    if (err.code === '23505' && NUMBER_UNIQUE_CONSTRAINTS.has(err.constraint)) {
      throw new AppError('A session with this number already exists in this section.', 409);
    }
    throw err;
  }
  return toSessionDto(created, todayIso());
}

export async function listSessions(user, rawSectionId) {
  const section = await requireSection(user, rawSectionId);
  const rows = await repository.findSessionsBySection(section[TEACHING.sectionColumn]);
  const today = todayIso();
  return rows.map((row) => toSessionDto(row, today));
}

export async function getSession(user, rawSessionId) {
  const row = await loadOwnedSession(user, rawSessionId);
  const [records, corrections] = await Promise.all([
    repository.findSessionRecords(row.session_id, row.section_id),
    repository.findCorrections(row.session_id),
  ]);

  const names = new Map(records.map((r) => [r.student_id, r.full_name]));
  return {
    session: {
      ...toSessionDto(row, todayIso()),
      sectionName: row.section_name,
      course: { courseId: row.course_id, code: row.course_code, title: row.course_title },
    },
    records: records.map((r) => ({
      studentId: r.student_id,
      fullName: r.full_name,
      universityId: r.university_id,
      status: r.status,
      markedAt: r.marked_at,
      stillEnrolled: r.still_enrolled,
    })),
    corrections: corrections.map((c) => ({
      correctionId: c.log_id,
      correctedAt: c.created_at,
      correctedBy: c.corrected_by,
      reason: c.details?.reason ?? null,
      changes: (c.details?.changes ?? []).map((change) => ({
        studentId: change.studentId,
        fullName: names.get(change.studentId) ?? null,
        from: change.from,
        to: change.to,
      })),
    })),
    minPercent: attendanceConfig.minPercent,
  };
}

/** Draft only: sets the present / absent / unmarked state of some students of the session roster. */
export async function saveRecords(user, rawSessionId, body) {
  const row = await loadOwnedSession(user, rawSessionId);
  const changes = parseStatusList(asObject(body).records, 'Records', DRAFT_STATUSES);

  await repository.inTransaction(async (tx) => {
    const locked = await lockOwnedSession(tx, row.session_id, row.section_id);
    if (locked.status !== SESSION_STATUS.DRAFT) {
      throw new AppError(`Only a draft session can be edited (this one is ${locked.status}). Use a correction for finalized sessions.`, 409);
    }
    const existing = await tx.lockRecords(row.session_id, changes.map((c) => c.studentId));
    if (existing.length !== changes.length) {
      throw new AppError('One or more students are not on the roster of this session.', 400);
    }
    await tx.updateRecords(row.session_id, changes, user.staffId);
  });

  return getSession(user, row.session_id);
}

export async function finalizeSession(user, rawSessionId) {
  const row = await loadOwnedSession(user, rawSessionId);
  const today = todayIso();

  await repository.inTransaction(async (tx) => {
    const locked = await lockOwnedSession(tx, row.session_id, row.section_id);
    if (locked.status !== SESSION_STATUS.DRAFT) {
      throw new AppError(`Only a draft session can be finalized (this one is ${locked.status}).`, 409);
    }
    if (locked.session_date > today) {
      throw new AppError('A session dated in the future cannot be finalized yet.', 409);
    }
    const counts = await tx.countRecords(row.session_id);
    if (counts.roster_size === 0) {
      throw new AppError('This session has no students.', 409);
    }
    if (counts.unmarked_count > 0) {
      const n = counts.unmarked_count;
      throw new AppError(`${n} student${n === 1 ? ' is' : 's are'} still unmarked. Mark every student before finalizing.`, 409);
    }
    await tx.markFinalized(row.session_id);
    await tx.audit({
      userId: user.userId,
      eventType: AUDIT_EVENTS.ATTENDANCE_SESSION_FINALIZED,
      sessionId: row.session_id,
      details: { ...auditBase(row), present: counts.present_count, absent: counts.absent_count },
    });
  });

  return getSession(user, row.session_id);
}

/** Finalized only: changes statuses of finalized records. A reason is mandatory and every change is audited. */
export async function correctSession(user, rawSessionId, body) {
  const row = await loadOwnedSession(user, rawSessionId);
  const input = asObject(body);
  const reason = parseReason(input.reason, { required: true });
  const requested = parseStatusList(input.changes, 'Changes', FINAL_STATUSES);

  await repository.inTransaction(async (tx) => {
    const locked = await lockOwnedSession(tx, row.session_id, row.section_id);
    if (locked.status !== SESSION_STATUS.FINALIZED) {
      throw new AppError(`Only a finalized session can be corrected (this one is ${locked.status}).`, 409);
    }
    const existing = await tx.lockRecords(row.session_id, requested.map((c) => c.studentId));
    if (existing.length !== requested.length) {
      throw new AppError('One or more students are not on the roster of this session.', 400);
    }
    const before = new Map(existing.map((r) => [r.student_id, r.status]));
    const effective = requested.filter((c) => before.get(c.studentId) !== c.status);
    if (effective.length === 0) {
      throw new AppError('No changes: those students already have the requested status.', 400);
    }

    await tx.updateRecords(row.session_id, effective, user.staffId);
    await tx.audit({
      userId: user.userId,
      eventType: AUDIT_EVENTS.ATTENDANCE_CORRECTED,
      sessionId: row.session_id,
      details: {
        ...auditBase(row),
        reason,
        changes: effective.map((c) => ({ studentId: c.studentId, from: before.get(c.studentId), to: c.status })),
      },
    });
  });

  return getSession(user, row.session_id);
}

export async function cancelSession(user, rawSessionId, body) {
  const row = await loadOwnedSession(user, rawSessionId);
  const reason = parseReason(asObject(body).reason, { required: false });

  await repository.inTransaction(async (tx) => {
    const locked = await lockOwnedSession(tx, row.session_id, row.section_id);
    if (locked.status === SESSION_STATUS.CANCELLED) {
      throw new AppError('This session is already cancelled.', 409);
    }
    await tx.markCancelled(row.session_id);
    await tx.audit({
      userId: user.userId,
      eventType: AUDIT_EVENTS.ATTENDANCE_SESSION_CANCELLED,
      sessionId: row.session_id,
      details: { ...auditBase(row), previousStatus: locked.status, reason },
    });
  });

  return getSession(user, row.session_id);
}

// ---------------------------------------------------------------------------------------------
// statistics
// ---------------------------------------------------------------------------------------------

export async function getSectionSummary(user, rawSectionId) {
  const section = await requireSection(user, rawSectionId);
  const sectionId = section[TEACHING.sectionColumn];
  const today = todayIso();
  const [rows, countedSessions] = await Promise.all([
    repository.findStudentStats(sectionId, today),
    repository.countCountedSessions(sectionId, today),
  ]);

  const students = rows.map((r) => ({
    studentId: r.student_id,
    fullName: r.full_name,
    universityId: r.university_id,
    ...toStatsDto(r),
  }));
  const overall = combineStats(...students);

  return {
    sectionId,
    minPercent: attendanceConfig.minPercent,
    countedSessions,
    overall,
    belowMinimumCount: students.filter((s) => s.belowMinimum).length,
    students,
  };
}

export async function getStudentDetail(user, rawSectionId, rawStudentId) {
  const section = await requireSection(user, rawSectionId);
  const sectionId = section[TEACHING.sectionColumn];
  const studentId = requiredId(rawStudentId, 'student id');
  const student = await repository.findStudentInSection(sectionId, studentId);
  if (!student) throw new AppError('Student not found in this section.', 404);

  const today = todayIso();
  const history = await repository.findStudentHistory(sectionId, studentId);
  const sessions = history.map((h) => ({
    sessionId: h.session_id,
    sessionDate: h.session_date,
    sessionNumber: h.session_number,
    sessionStatus: h.session_status,
    status: h.record_status,
    countsTowardStatistics:
      isCountedSession({ status: h.session_status, sessionDate: h.session_date }, today) &&
      h.record_status !== RECORD_STATUS.UNMARKED,
  }));

  const counted = sessions.filter((s) => s.countsTowardStatistics);
  const stats = buildStats({
    present: counted.filter((s) => s.status === RECORD_STATUS.PRESENT).length,
    absent: counted.filter((s) => s.status === RECORD_STATUS.ABSENT).length,
  });

  return {
    student: { studentId: student.student_id, fullName: student.full_name, universityId: student.university_id },
    minPercent: attendanceConfig.minPercent,
    ...stats,
    belowMinimum: isBelowThreshold(stats, attendanceConfig.minPercent),
    sessions,
  };
}
