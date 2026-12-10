// Pure attendance rules and arithmetic (no I/O). The SQL in attendance.repository.js applies the
// same counting rule ("is this session counted?"); keep the two in step.

export const SESSION_STATUS = Object.freeze({
  DRAFT: 'draft',
  FINALIZED: 'finalized',
  CANCELLED: 'cancelled',
});

export const RECORD_STATUS = Object.freeze({
  PRESENT: 'present',
  ABSENT: 'absent',
  UNMARKED: 'unmarked',
});

/** part / total as a percentage with one decimal, or null (shown as "N/A") when total is 0. */
export function toPercent(part, total) {
  if (!Number.isFinite(total) || total <= 0) return null;
  return Math.round((part / total) * 1000) / 10;
}

/** Turns present/absent counts of ELIGIBLE sessions into the numbers shown to users. */
export function buildStats({ present = 0, absent = 0 } = {}) {
  const eligible = present + absent;
  return {
    eligibleSessions: eligible,
    attendedSessions: present,
    absentSessions: absent,
    attendancePercent: toPercent(present, eligible),
    absencePercent: toPercent(absent, eligible),
  };
}

/**
 * Combined attendance = total attended / total eligible, computed from the counts.
 * It is NOT the average of the lecture and lab percentages.
 */
export function combineStats(...parts) {
  return buildStats({
    present: parts.reduce((sum, p) => sum + (p?.attendedSessions ?? 0), 0),
    absent: parts.reduce((sum, p) => sum + (p?.absentSessions ?? 0), 0),
  });
}

/**
 * Below the minimum? Exact integer-style comparison (not on the rounded percentage), and never
 * "below" when there is nothing to measure yet.
 */
export function isBelowThreshold(stats, minPercent) {
  if (!stats || stats.eligibleSessions <= 0) return false;
  return stats.attendedSessions * 100 < minPercent * stats.eligibleSessions;
}

/** Only finalized sessions dated today or earlier affect percentages. Drafts, cancelled and future ones never do. */
export function isCountedSession(session, today) {
  return session.status === SESSION_STATUS.FINALIZED && session.sessionDate <= today;
}

/** Share of a session's roster that is present / absent / not yet marked. */
export function sessionRates({ present = 0, absent = 0, unmarked = 0 } = {}) {
  const total = present + absent + unmarked;
  return {
    rosterSize: total,
    presentPercent: toPercent(present, total),
    absentPercent: toPercent(absent, total),
  };
}
