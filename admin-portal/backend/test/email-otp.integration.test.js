import assert from 'node:assert/strict';
import { after, before, beforeEach, mock, test } from 'node:test';
import { once } from 'node:events';
import { SignJWT } from 'jose';

const secret = new TextEncoder().encode('test-only-signing-secret-at-least-32-bytes');
const issuer = 'https://campuscore.example/auth/v1';
const accounts = new Map([
  ['admin-user', { user_id: 1, full_name: 'Admin', email: 'registered@example.com', is_active: true, roles: ['admin'] }],
  ['student-user', { user_id: 2, full_name: 'Student', email: 'student@example.com', is_active: true, roles: ['student'] }],
  ['inactive-user', { user_id: 3, full_name: 'Inactive', email: 'inactive@example.com', is_active: false, roles: ['admin'] }],
]);
let verifiedSessions;
let otpCalls;
let otpUnavailable;
let profileLookups;
const sessionKey = (identity) => `${identity.authUserId}:${identity.sessionId}`;

mock.module('../src/config/env.js', { namedExports: { env: {
  nodeEnv: 'test', isProduction: false, supabaseUrl: 'https://campuscore.example',
  supabaseJwtSecret: new TextDecoder().decode(secret), clientUrl: '',
} } });
mock.module('../src/config/db.js', { defaultExport: {}, namedExports: {
  async query(sql, params = []) {
    if (sql.includes('WHERE u.auth_user_id = $1')) {
      profileLookups++;
      const account = accounts.get(params[0]);
      return { rows: account ? [account] : [] };
    }
    if (/INSERT INTO audit_logs|SELECT user_id FROM users/.test(sql)) return { rows: [] };
    if (sql.includes('AS active_users')) return { rows: [{ active_users: 2 }] };
    throw new Error(`Unexpected application query: ${sql}`);
  },
  async testConnection() { return 'test'; },
  async withTransaction() { throw new Error('Unexpected application write'); },
} });
mock.module('../src/modules/auth/session.service.js', { namedExports: {
  async checkSessionActivity() {},
} });
mock.module('../src/modules/auth/emailOtp.service.js', { namedExports: {
  async isEmailVerified(identity) {
    otpCalls.push({ operation: 'status', identity });
    if (otpUnavailable) throw new Error('OTP store unavailable');
    return verifiedSessions.has(sessionKey(identity));
  },
  async generateOTP(identity) { otpCalls.push({ operation: 'send', identity }); },
  async verifyOTP(identity, code) {
    otpCalls.push({ operation: 'verify', identity, code });
    const { AppError } = await import('../src/middleware/error.middleware.js');
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new AppError('Enter a six-digit code.', 400);
    if (code !== '123456') throw new AppError('Incorrect or expired verification code.', 400);
    verifiedSessions.add(sessionKey(identity));
  },
} });

const { default: app } = await import('../src/app.js');
let server;
let baseUrl;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  verifiedSessions = new Set();
  otpCalls = [];
  otpUnavailable = false;
  profileLookups = 0;
});

async function token(claims = {}, signingSecret = secret) {
  return new SignJWT({
    sub: 'admin-user', session_id: 'session-one', email: 'old-address@example.com',
    iss: issuer, aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 300,
    ...claims,
  }).setProtectedHeader({ alg: 'HS256' }).sign(signingSecret);
}

async function request(path, bearer, { method = 'GET', body } = {}) {
  const headers = {};
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

test('OTP endpoints require a verified JWT before accessing account or OTP data', async () => {
  for (const [method, path] of [['GET', '/status'], ['POST', '/send'], ['POST', '/verify']]) {
    assert.equal((await request(`/api/auth/email-otp${path}`, undefined, { method })).status, 401);
  }
  const invalidTokens = [
    await token({}, new TextEncoder().encode('wrong-secret-at-least-32-bytes-long')),
    await token({ exp: 1 }),
    await token({ iss: 'https://other-project.example/auth/v1' }),
    await token({ aud: 'other-audience' }),
    await token({ sub: null }),
    await token({ session_id: null }),
    await token({ session_id: '' }),
  ];
  for (const invalidToken of invalidTokens) {
    assert.equal((await request('/api/auth/email-otp/status', invalidToken)).status, 401);
  }
  assert.equal(profileLookups, 0);
  assert.deepEqual(otpCalls, []);
});

test('OTP routes are reachable before verification and use the registered account email', async () => {
  const bearer = await token({ amr: [{ method: 'password', timestamp: 1 }] });
  assert.deepEqual(await request('/api/auth/email-otp/status', bearer), { status: 200, body: { verified: false } });
  assert.equal((await request('/api/auth/email-otp/send', bearer, {
    method: 'POST', body: { email: 'attacker@example.com', sessionId: 'forged-session' },
  })).status, 200);
  const identity = otpCalls.find((call) => call.operation === 'send').identity;
  assert.equal(identity.authUserId, 'admin-user');
  assert.equal(identity.sessionId, 'session-one');
  assert.equal(identity.trustedEmail, 'registered@example.com');
  assert.equal(identity.email, 'old-address@example.com');
  assert.equal(identity.mustChangePassword, false);
  assert.deepEqual(identity.amr, [{ method: 'password', timestamp: 1 }]);
  assert.equal((await request('/api/auth/email-otp/verify', bearer, { method: 'POST', body: { code: '123456' } })).status, 200);
  assert.deepEqual(await request('/api/auth/email-otp/status', bearer), { status: 200, body: { verified: true } });
  assert.equal((await request('/api/dashboard/summary', bearer)).status, 200);
});

test('all admin application routers reject sessions that have not completed OTP', async () => {
  const bearer = await token();
  const endpoints = [
    ['GET', '/api/profile'], ['PATCH', '/api/profile'], ['GET', '/api/dashboard/summary'],
    ['GET', '/api/users'], ['POST', '/api/users'], ['GET', '/api/roles'],
    ['GET', '/api/semesters'], ['DELETE', '/api/semesters/1'],
    ['GET', '/api/courses'], ['PUT', '/api/courses/1'],
    ['GET', '/api/courses/1/sections'], ['POST', '/api/courses/1/sections/lecture'],
    ['PUT', '/api/sections/lecture/1'], ['DELETE', '/api/sections/lab/1'],
    ['GET', '/api/courses/1/enrollments'], ['POST', '/api/courses/1/enrollments'],
    ['PUT', '/api/enrollments/1'],
  ];
  for (const [method, path] of endpoints) {
    const response = await request(path, bearer, { method });
    assert.equal(response.status, 403, `${method} ${path}`);
    assert.equal(response.body.message, 'Email verification required.', `${method} ${path}`);
  }
});

test('verification is isolated by both user and session, and role checks still apply', async () => {
  verifiedSessions.add('admin-user:session-one');
  assert.equal((await request('/api/dashboard/summary', await token())).status, 200);
  assert.equal((await request('/api/dashboard/summary', await token({ session_id: 'session-two' }))).status, 403);
  assert.equal((await request('/api/dashboard/summary', await token({ sub: 'student-user' }))).body.message, 'Email verification required.');
  verifiedSessions.add('student-user:session-one');
  const denied = await request('/api/dashboard/summary', await token({ sub: 'student-user' }));
  assert.equal(denied.status, 403);
  assert.equal(denied.body.message, 'You do not have permission to perform this action.');
});

test('unregistered and deactivated accounts cannot reach OTP services', async () => {
  for (const sub of ['unknown-user', 'inactive-user']) {
    assert.equal((await request('/api/auth/email-otp/status', await token({ sub }))).status, 403);
  }
  assert.deepEqual(otpCalls, []);
});

test('invalid or missing OTP codes do not unlock application routes', async () => {
  const bearer = await token();
  for (const body of [undefined, {}, { code: '000000' }]) {
    assert.equal((await request('/api/auth/email-otp/verify', bearer, { method: 'POST', body })).status, 400);
  }
  assert.equal((await request('/api/dashboard/summary', bearer)).status, 403);
});

test('OTP storage errors fail closed', async () => {
  otpUnavailable = true;
  const consoleError = mock.method(console, 'error', () => {});
  try {
    assert.equal((await request('/api/dashboard/summary', await token())).status, 500);
  } finally {
    consoleError.mock.restore();
  }
});

test('health, account bootstrap, failed-login reporting, and password change remain reachable', async () => {
  assert.equal((await request('/api/health')).status, 200);
  assert.equal((await request('/api/auth/me', await token())).status, 200);
  assert.equal((await request('/api/auth/login-failed', undefined, {
    method: 'POST', body: { email: 'unknown@example.com' },
  })).status, 204);
  const firstLogin = await token({ app_metadata: { must_change_password: true } });
  assert.equal((await request('/api/auth/me', firstLogin)).status, 200);
  const passwordResponse = await request('/api/auth/password', firstLogin, {
    method: 'POST', body: { newPassword: 'NewPassword12345!' },
  });
  assert.equal(passwordResponse.status, 400);
  assert.equal(passwordResponse.body.message, 'Enter your current password.');
  assert.equal((await request('/api/auth/email-otp/status', firstLogin)).status, 428);
  assert.deepEqual(otpCalls, []);
});
