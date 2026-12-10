// FIX-04 (app part), FIX-06, FIX-07 (approved). Each replacement must match exactly once or the file is not written.
// Originals: 08-final-report/archive/original-files-pre-fix04-06-07 (SHA-256 manifest). Line endings are preserved.
import fs from 'node:fs';
import path from 'node:path';
const ROOT = 'D:/LLMs_system';
const edits = [];
const add = (file, pairs) => edits.push({ file, pairs });
const BT = String.fromCharCode(96);

for (const p of ['admin', 'student', 'lecturer', 'lab-teacher']) {
  add(`${p}-portal/backend/src/middleware/error.middleware.js`, [
    [`import { env } from '../config/env.js';\n`, ``],
    [`export function notFound(`, `// Log-safe text: strips tokens, keys and credentials from technical messages before they reach the logs.
function logSafe(value) {
  return String(value ?? '')
    .replace(/eyJ[\\w-]{8,}\\.[\\w-]{8,}\\.[\\w-]*/g, '[jwt]')
    .replace(/(postgres(?:ql)?:\\/\\/)[^\\s"'@]+@/gi, '$1[redacted]@')
    .replace(/\\bBearer\\s+[\\w.~+/=-]{10,}/gi, 'Bearer [redacted]')
    .replace(/((?:key|secret|password|token|authorization|apikey)["']?\\s*[:=]\\s*["']?)[^\\s"',;]{6,}/gi, '$1[redacted]')
    .slice(0, 500);
}

export function notFound(`],
    [`  console.error(err);
  res.status(500).json({
    success: false,
    message: 'An unexpected error occurred.',
    ...(!env.isProduction && { detail: err.message }),
  });`, `  // Technical details stay in the server log (sanitised); clients only ever get the generic message, whatever NODE_ENV is.
  console.error('[error]', JSON.stringify({
    method: req.method,
    path: req.originalUrl.split('?')[0],
    name: err.name,
    code: err.code ?? null,
    status: err.status ?? err.authStatus ?? null,
    message: logSafe(err.message),
    stack: logSafe(String(err.stack ?? '').split('\\n').slice(1, 4).join(' | ')),
  }));
  res.status(500).json({ success: false, message: 'An unexpected error occurred.' });`]]);
}

add('admin-portal/backend/src/config/identity.js', [[`    const err = new Error(error.message);
    err.authStatus = error.status;
    throw err;
  }
}

export async function deleteAuthUser`, `    const err = new Error(error.message);
    err.authStatus = error.status;
    err.authCode = error.code; // e.g. email_address_invalid
    throw err;
  }
}

export async function deleteAuthUser`]]);

add('admin-portal/backend/src/modules/users/users.service.js', [[`    if (err.authStatus === 429) {
      throw new AppError('Too many emails were sent recently. Please wait a while and try again.', 429);
    }
    throw err;`, `    if (err.authStatus === 429) {
      throw new AppError('Too many emails were sent recently. Please wait a while and try again.', 429);
    }
    // FIX-07: Auth refusing the address (e.g. email_address_invalid) is a client-correctable 400, not a server error.
    if (err.authCode === 'email_address_invalid' || err.authStatus === 400 || err.authStatus === 422) {
      console.warn('[users] password reset rejected by Auth:', JSON.stringify({ code: err.authCode ?? null, status: err.authStatus ?? null }));
      throw new AppError('The authentication service rejected the e-mail address of this account, so no reset e-mail was sent. Check the address and try again.', 400);
    }
    throw err;`]]);

add('admin-portal/backend/src/modules/auth/emailOtp.service.js', [
  [`export async function isEmailVerified(identity) {`, `// FIX-04: seconds of OTP cooldown left for the user (0 = none). Never fails the request: if the DB function is not
// there yet (app deployed before migration 005) the old messages are used.
async function lockSeconds(identity) {
    try {
        const { data, error } = await createSupabaseAdmin().rpc('email_otp_lock_seconds', { p_user: identity.authUserId });
        return error ? 0 : Number(data) || 0;
    } catch {
        return 0;
    }
}

function lockedError(seconds) {
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return new AppError(\`Too many incorrect verification codes. Try again in about \${minutes} minute\${minutes === 1 ? '' : 's'}.\`, 429);
}

export async function isEmailVerified(identity) {`],
  [`    if (!data) {
        console.warn('[OTP] issue refused (already sent <60s ago, 5 sends used, or session verified)');
        throw new AppError(`, `    if (!data) {
        const locked = await lockSeconds(identity);
        if (locked > 0) {
            console.warn('[OTP] issue refused (user locked out after repeated incorrect codes)');
            throw lockedError(locked);
        }
        console.warn('[OTP] issue refused (already sent <60s ago, 5 sends used, or session verified)');
        throw new AppError(`],
  [`    if (!data) {
        throw new AppError(
            'Incorrect or expired verification code.',`, `    if (!data) {
        const locked = await lockSeconds(identity);
        if (locked > 0) throw lockedError(locked);
        throw new AppError(
            'Incorrect or expired verification code.',`]]);

let failures = 0;
for (const { file, pairs } of edits) {
  const full = path.join(ROOT, file);
  const text = fs.readFileSync(full, 'utf8');
  const crlf = text.includes('\r\n');
  let work = crlf ? text.replace(/\r\n/g, '\n') : text;
  let ok = true;
  for (const [from, to] of pairs) {
    const n = work.split(from).length - 1;
    if (n !== 1) { console.error(`NOT APPLIED ${file}: expected 1 match, found ${n} for: ${from.slice(0, 60).replace(/\n/g, '⏎')}…`); ok = false; break; }
    work = work.replace(from, () => to);
  }
  if (!ok) { failures++; continue; }
  fs.writeFileSync(full, crlf ? work.replace(/\n/g, '\r\n') : work, 'utf8');
  console.log(`applied  ${file} (${pairs.length} edit${pairs.length > 1 ? 's' : ''}, ${crlf ? 'CRLF' : 'LF'})`);
}
process.exit(failures ? 1 : 0);
