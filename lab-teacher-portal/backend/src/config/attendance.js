import './env.js';

const DEFAULT_MIN_PERCENT = 75;
const DEFAULT_TIME_ZONE = 'UTC';

function parseMinPercent(raw) {
  if (raw === undefined || raw === '') return DEFAULT_MIN_PERCENT;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    console.warn(`Invalid ATTENDANCE_MIN_PERCENT "${raw}": using ${DEFAULT_MIN_PERCENT}.`);
    return DEFAULT_MIN_PERCENT;
  }
  return value;
}

function parseTimeZone(raw) {
  if (!raw) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: raw });
    return raw;
  } catch {
    console.warn(`Invalid ATTENDANCE_TIMEZONE "${raw}": using ${DEFAULT_TIME_ZONE}.`);
    return DEFAULT_TIME_ZONE;
  }
}

// Minimum attendance a student needs (percent) and the time zone that decides what "today" is
// when a session date is compared with the current date. Both are optional environment variables.
export const attendanceConfig = Object.freeze({
  minPercent: parseMinPercent(process.env.ATTENDANCE_MIN_PERCENT),
  timeZone: parseTimeZone(process.env.ATTENDANCE_TIMEZONE),
});

/** Today's calendar date (YYYY-MM-DD) in the configured time zone. */
export function todayIso(now = new Date(), timeZone = attendanceConfig.timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
