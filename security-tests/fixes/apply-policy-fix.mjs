// FIX-01 / FIX-02 / FIX-03 (approved): password policy consistency + Admin create-user error handling + sanitised Supabase errors.
// Every replacement must match exactly once, otherwise nothing is written for that file. Originals are archived in
// 08-final-report/archive/original-app-files-pre-fix (SHA-256 manifest). Line endings and encoding are preserved.
// Usage: node fixes/apply-policy-fix.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'D:/LLMs_system';
const PORTALS = ['admin-portal', 'student-portal', 'lecturer-portal', 'lab-teacher-portal'];
const SYMBOLS_RE = '/[!@#$%^&*()_+\\-=[\\]{};\':"\\\\|<>?,./' + String.fromCharCode(96) + '~]/';

const REQ = 'The password does not meet the requirements: 10–72 characters with an upper-case letter, a lower-case letter, a digit and a symbol (for example ! @ # $ %).';

const edits = [];
const add = (file, pairs) => edits.push({ file, pairs });

for (const p of PORTALS) {
  add(`${p}/backend/src/utils/validation.js`, [[
`export function requiredPassword(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 72) {
    throw new AppError('Password must be 10–72 characters long.', 400);
  }
  if (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/\\d/.test(value)) {
    throw new AppError('Password must include an upper-case letter, a lower-case letter and a digit.', 400);
  }
  return value;
}`,
`// Same symbol set Supabase Auth accepts when "symbols" is a required password character class.
const PASSWORD_SYMBOLS = ${SYMBOLS_RE};

// Shown when Supabase Auth itself refuses a password (its raw message is never sent to clients).
export const PASSWORD_REQUIREMENTS_MESSAGE =
  '${REQ}';

export function requiredPassword(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 72) {
    throw new AppError('Password must be 10–72 characters long.', 400);
  }
  if (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/\\d/.test(value) || !PASSWORD_SYMBOLS.test(value)) {
    throw new AppError('Password must include an upper-case letter, a lower-case letter, a digit and a symbol (for example ! @ # $ %).', 400);
  }
  return value;
}`]]);

  add(`${p}/backend/src/modules/auth/password.service.js`, [
    [`import { requiredPassword } from '../../utils/validation.js';`, `import { PASSWORD_REQUIREMENTS_MESSAGE, requiredPassword } from '../../utils/validation.js';`],
    [
`  if (error) {
    if (error.status === 422 || /password/i.test(error.message)) throw new AppError(error.message, 400);
    throw new Error(\`Supabase password update failed: \${error.message}\`);
  }`,
`  if (error) {
    // Sanitised diagnostics for operators (error code/status and the character classes Auth reported); no raw message, no password.
    console.warn('[auth] password update rejected by Supabase:', JSON.stringify({ code: error.code ?? null, status: error.status ?? null, reasons: error.weak_password?.reasons ?? undefined }));
    if (error.code === 'weak_password') throw new AppError(PASSWORD_REQUIREMENTS_MESSAGE, 400);
    if (error.code === 'same_password') throw new AppError('Choose a new password that is different from your current one.', 400);
    if (error.status === 422) throw new AppError('Your new password could not be accepted. Choose a different password that meets the requirements.', 400);
    throw new Error(\`Supabase password update failed: \${error.message}\`);
  }`]]);

  add(`${p}/src/api/password.api.js`, [[
`export function passwordProblem(pw) {
  if (pw.length < 10 || pw.length > 72) return 'The new password must be 10–72 characters long.';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\\d/.test(pw)) {
    return 'The new password must include an upper-case letter, a lower-case letter and a digit.';
  }
  return '';
}`,
`export function passwordProblem(pw) {
  // Same symbol set Supabase Auth accepts when "symbols" is a required password character class.
  const symbols = ${SYMBOLS_RE};
  if (pw.length < 10 || pw.length > 72) return 'The new password must be 10–72 characters long.';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\\d/.test(pw) || !symbols.test(pw)) {
    return 'The new password must include an upper-case letter, a lower-case letter, a digit and a symbol (for example ! @ # $ %).';
  }
  return '';
}`]]);

  add(`${p}/src/components/ChangePasswordForm.jsx`, [[
`At least 10 characters, with an upper-case letter, a lower-case letter and a digit.`,
`At least 10 characters, with an upper-case letter, a lower-case letter, a digit and a symbol (such as ! @ # $ %).`]]);
}

// FIX-02 (Admin only)
add('admin-portal/backend/src/config/identity.js', [[
`  if (error) {
    const err = new Error(error.message);
    err.authStatus = error.status;
    throw err;
  }
  return data.user.id;`,
`  if (error) {
    const err = new Error(error.message);
    err.authStatus = error.status;
    err.authCode = error.code; // e.g. weak_password, email_exists: lets callers tell the cases apart
    throw err;
  }
  return data.user.id;`]]);

add('admin-portal/backend/src/modules/users/users.service.js', [
  [`  oneOf,
  optionalInt,`, `  PASSWORD_REQUIREMENTS_MESSAGE,
  oneOf,
  optionalInt,`],
  [
`    if (err.authStatus === 422 || /already/i.test(err.message)) {
      throw new AppError('An account with this email already exists in the authentication service.', 409);
    }
    if (err.authStatus === 400 || /password/i.test(err.message)) {
      throw new AppError(\`The authentication service rejected the account: \${err.message}\`, 400);
    }
    throw err;`,
`    // Sanitised diagnostics for operators; the raw Supabase message is not returned to the client.
    console.warn('[users] auth account creation rejected:', JSON.stringify({ code: err.authCode ?? null, status: err.authStatus ?? null }));
    if (err.authCode === 'weak_password') throw new AppError(PASSWORD_REQUIREMENTS_MESSAGE, 400);
    if (err.authCode === 'email_exists' || err.authCode === 'user_already_exists' || (!err.authCode && /already/i.test(err.message))) {
      throw new AppError('An account with this email already exists in the authentication service.', 409);
    }
    if (err.authStatus === 400 || err.authStatus === 422) {
      throw new AppError('The authentication service rejected the account details. Check the email address and temporary password and try again.', 400);
    }
    throw err;`]]);

add('admin-portal/src/pages/users/NewUserPage.jsx', [
  [
`  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\\d/.test(pw)) {
    return 'Password must include an upper-case letter, a lower-case letter and a digit.';
  }`,
`  // Same symbol set Supabase Auth accepts when "symbols" is a required password character class.
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\\d/.test(pw) || !${SYMBOLS_RE}.test(pw)) {
    return 'Password must include an upper-case letter, a lower-case letter, a digit and a symbol (for example ! @ # $ %).';
  }`],
  [`10+ characters with upper-case, lower-case and a digit.`, `10+ characters with upper-case, lower-case, a digit and a symbol (such as ! @ # $ %).`]]);

let failures = 0;
for (const { file, pairs } of edits) {
  const full = path.join(ROOT, file);
  let text = fs.readFileSync(full, 'utf8');
  const crlf = text.includes('\r\n');
  let work = crlf ? text.replace(/\r\n/g, '\n') : text;
  let ok = true;
  for (const [from, to] of pairs) {
    const n = work.split(from).length - 1;
    if (n !== 1) { console.error(`NOT APPLIED ${file}: expected 1 match, found ${n} for: ${from.slice(0, 70).replace(/\n/g, '⏎')}…`); ok = false; break; }
    work = work.replace(from, () => to);
  }
  if (!ok) { failures++; continue; }
  fs.writeFileSync(full, crlf ? work.replace(/\n/g, '\r\n') : work, 'utf8');
  console.log(`applied  ${file} (${pairs.length} edit${pairs.length > 1 ? 's' : ''}, ${crlf ? 'CRLF' : 'LF'})`);
}
process.exit(failures ? 1 : 0);
