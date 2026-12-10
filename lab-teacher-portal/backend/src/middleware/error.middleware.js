import { AUDIT_EVENTS, logAuditEvent } from '../config/audit.js';

export class AppError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const CONSTRAINT_MESSAGES = {
  users_email_unique: 'A user with this email already exists.',
  staff_employee_number_key: 'This employee number is already in use.',
  students_university_id_key: 'This university ID is already in use.',
  semesters_name_key: 'A semester with this name already exists.',
  semesters_dates_check: 'The semester end date must be after its start date.',
  courses_code_per_semester_unique: 'This course code already exists in the selected semester.',
  courses_semester_code_unique: 'This course code already exists in the selected semester.',
  lecture_sections_name_unique: 'This course already has a lecture section with that name.',
  lab_sections_name_unique: 'This course already has a lab section with that name.',
  enrollments_student_course_unique: 'This student is already enrolled in the course.',
};

const PG_STATUS = {
  23505: 409,
  23503: 409,
  23514: 400,
};

// Log-safe text: strips tokens, keys and credentials from technical messages before they reach the logs.
function logSafe(value) {
  return String(value ?? '')
    .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, '[jwt]')
    .replace(/(postgres(?:ql)?:\/\/)[^\s"'@]+@/gi, '$1[redacted]@')
    .replace(/\bBearer\s+[\w.~+/=-]{10,}/gi, 'Bearer [redacted]')
    .replace(/((?:key|secret|password|token|authorization|apikey)["']?\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, '$1[redacted]')
    .slice(0, 500);
}

export function notFound(req, res) {
  res.status(404).json({ success: false, message: 'Endpoint not found.' });
}

export function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    if (err.statusCode === 401 || err.statusCode === 403) {
      logAuditEvent({
        userId: req.user?.userId ?? null,
        eventType: err.statusCode === 401 ? AUDIT_EVENTS.UNAUTHENTICATED_ACCESS : AUDIT_EVENTS.UNAUTHORIZED_ACCESS,
        entityType: 'endpoint',
        entityId: `${req.method} ${req.originalUrl.split('?')[0]}`.slice(0, 60),
        details: { reason: err.message, ip: req.ip },
      });
    }
    return res.status(err.statusCode).json({ success: false, message: err.message });
  }

  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Invalid JSON body.' });
  }

  if (err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'The request is too large.' });
  }

  if (err.name === 'MulterError') {
    const tooLarge = err.code === 'LIMIT_FILE_SIZE';
    return res.status(tooLarge ? 413 : 400).json({
      success: false,
      message: tooLarge ? 'The file is too large.' : 'Invalid file upload.',
    });
  }

  // Client errors raised by the framework itself (for example malformed percent-encoding in a URL, raised by the router with status 400) are 4xx, never a server error.
  if (Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ success: false, message: 'The request could not be processed.' });
  }

  if (PG_STATUS[err.code]) {
    const fallback =
      err.code === '23503'
        ? 'This record is linked to other records, so it cannot be changed or removed.'
        : err.code === '23505'
          ? 'A record with these details already exists.'
          : 'One of the values is not allowed.';
    return res.status(PG_STATUS[err.code]).json({
      success: false,
      message: CONSTRAINT_MESSAGES[err.constraint] ?? fallback,
    });
  }

  // Technical details stay in the server log (sanitised); clients only ever get the generic message, whatever NODE_ENV is.
  console.error('[error]', JSON.stringify({
    method: req.method,
    path: req.originalUrl.split('?')[0],
    name: err.name,
    code: err.code ?? null,
    status: err.status ?? err.authStatus ?? null,
    message: logSafe(err.message),
    stack: logSafe(String(err.stack ?? '').split('\n').slice(1, 4).join(' | ')),
  }));
  res.status(500).json({ success: false, message: 'An unexpected error occurred.' });
}
