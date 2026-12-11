import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { after, before, mock, test } from 'node:test';
import { SignJWT } from 'jose';

const { name } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const studentPortal = name.includes('student');
const portalRole = studentPortal ? 'student' : 'lab_teacher';
const academicPath = studentPortal ? '/enrollments/me' : '/lab-sections/mine';
const supabaseUrl = 'https://campuscore.example';
const jwtSecret = 'test-only-signing-secret-at-least-32-bytes';
const registeredEmail = 'registered@example.test';
const sessions = new Map();
const deliveries = [];
const activityChecks = [];
let verificationLookupFails = false;
let issueAllowed = true;
let academicReads = 0;

mock.module('../src/config/env.js', { namedExports: { env: {
  nodeEnv: 'test', isProduction: false, supabaseUrl, supabaseJwtSecret: jwtSecret,
  supabaseServiceRoleKey: 'test-key', clientUrl: '',
} } });

mock.module('../src/config/db.js', { namedExports: {
  async query(sql, params) {
    if (sql.includes('WHERE u.auth_user_id = $1')) {
      const [id] = params;
      return { rows: [{
        user_id: 1, full_name: 'Test Account', email: registeredEmail,
        is_active: id !== 'inactive', roles: [id === 'wrong-role' ? 'lecturer' : portalRole],
        student_id: 1, staff_id: 1,
      }] };
    }
    if (sql.startsWith('INSERT INTO audit_logs') || sql.startsWith('SELECT user_id FROM users')) {
      return { rows: [] };
    }
    if (/FROM (enrollments|lab_sections)\b/.test(sql)) {
      academicReads += 1;
      return { rows: [] };
    }
    throw new Error('Unexpected database query in email OTP tests.');
  },
  async withTransaction() { throw new Error('Unexpected database transaction.'); },
  async testConnection() { return 'test'; },
} });

const sessionKey = (user, session) => JSON.stringify([user, session]);
mock.module('@supabase/supabase-js', { namedExports: { createClient: () => ({
  async rpc(name, params) {
    if (name === 'check_session_activity') {
      activityChecks.push(params);
      return { data: params.p_session_id !== 'expired' };
    }
    const { p_user, p_session, p_hash } = params;
    const key = sessionKey(p_user, p_session);
    const row = sessions.get(key);
    if (name === 'issue_email_otp') {
      if (!issueAllowed || row?.verified_at) return { data: false };
      sessions.set(key, { hash: p_hash });
      return { data: true };
    }
    assert.equal(name, 'verify_email_otp');
    if (!row || row.hash !== p_hash) return { data: false };
    row.verified_at = new Date().toISOString();
    return { data: true };
  },
  from(table) {
    assert.equal(table, 'login_email_otp');
    const filters = {};
    return {
      select(column) { assert.equal(column, 'verified_at'); return this; },
      eq(column, value) { filters[column] = value; return this; },
      async maybeSingle() {
        if (verificationLookupFails) return { error: { message: 'Private database error' } };
        const { auth_user_id, session_id } = filters;
        assert.ok(auth_user_id && session_id);
        const row = sessions.get(sessionKey(auth_user_id, session_id));
        return { data: row?.verified_at ? { verified_at: row.verified_at } : null };
      },
    };
  },
  auth: {
    async signInWithPassword() { return { error: null }; },
    async signOut() { return { error: null }; },
    admin: {
      async updateUserById(userId, update) {
        assert.equal(userId, 'account');
        assert.equal(update.app_metadata.must_change_password, false);
        return { error: null };
      },
    },
  },
}) } });

let server;
let origin;
const realFetch = globalThis.fetch;
before(async () => {
  process.env.OTP_SECRET = 'otp-test-only';
  process.env.MAILJET_API_KEY = 'test-key';
  process.env.MAILJET_API_SECRET = 'test-secret';
  process.env.SMTP_EMAIL = 'sender@example.test';

  const { default: app } = await import('../src/app.js');
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).startsWith(origin + '/')) return realFetch(url, options);
    assert.equal(url, 'https://api.mailjet.com/v3.1/send');
    deliveries.push(JSON.parse(options.body).Messages[0]);
    return new Response('{}');
  });
});
after(() => {
  mock.restoreAll();
  return new Promise((resolve) => server.close(resolve));
});

async function token(sessionId, { user = 'account', temporary = false } = {}) {
  return new SignJWT({ session_id: sessionId, email: 'jwt@example.test',
    app_metadata: { must_change_password: temporary } })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user)
    .setIssuer(supabaseUrl + '/auth/v1')
    .setAudience('authenticated')
    .setJti(randomUUID())
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(jwtSecret));
}

function request(path, bearer, body) {
  const headers = bearer ? { Authorization: 'Bearer ' + bearer } : {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(origin + '/api' + path, {
    method: body === undefined ? 'GET' : 'POST', headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('health, failed-login reporting and profile keep their existing auth requirements', async () => {
  assert.equal((await request('/health')).status, 200);
  assert.equal((await request('/auth/login-failed', null, { email: 'test@example.test' })).status, 204);
  assert.equal((await request('/auth/me')).status, 401);
  assert.equal((await request('/auth/me', await token('pending'))).status, 200);
  assert.equal((await request('/auth/me', await token('expired'))).status, 401);
  assert.equal((await request('/auth/me', await token('pending', { user: 'inactive' }))).status, 403);
});

test('OTP routes require an active session and the portal role', async () => {
  for (const [path, body] of [['status', undefined], ['send', {}], ['verify', { code: '123456' }]]) {
    assert.equal((await request('/auth/email-otp/' + path, null, body)).status, 401);
    assert.equal((await request('/auth/email-otp/' + path, await token('pending', { user: 'wrong-role' }), body)).status, 403);
  }
});

test('temporary password changes are allowed, then the new session needs OTP', async () => {
  const temporary = await token('temporary', { temporary: true });
  const profile = await request('/auth/me', temporary);
  assert.equal((await profile.json()).user.mustChangePassword, true);
  assert.equal((await request(academicPath, temporary)).status, 428);
  assert.equal((await request('/auth/email-otp/send', temporary, {})).status, 428);
  assert.equal((await request('/auth/password', temporary, {
    currentPassword: 'temporary', newPassword: 'TestPassword123',
  })).status, 200);

  const updated = await token('after-password-change');
  assert.equal((await (await request('/auth/me', updated)).json()).user.mustChangePassword, false);
  assert.deepEqual(await (await request('/auth/email-otp/status', updated)).json(), { verified: false });
  assert.equal((await request(academicPath, updated)).status, 403);
});

test('delivery uses the registered profile and only verifies its user and login session', async () => {
  const bearer = await token('otp-session');
  assert.equal((await request(academicPath, bearer)).status, 403);
  assert.equal(academicReads, 0);
  assert.equal((await request('/auth/email-otp/send', bearer, {})).status, 200);
  assert.deepEqual(deliveries[0].To, [{ Email: registeredEmail }]);
  assert.equal(deliveries[0].Subject, 'CampusCore Login Verification');
  const [code] = deliveries[0].TextPart.match(/\b\d{6}\b/);
  const row = sessions.get(sessionKey('account', 'otp-session'));
  assert.match(row.hash, /^[a-f0-9]{64}$/);

  const wrongCode = code === '000000' ? '000001' : '000000';
  assert.equal((await request('/auth/email-otp/verify', bearer, { code: wrongCode })).status, 400);
  assert.equal((await request('/auth/email-otp/verify', bearer, { code })).status, 200);
  const renewedBearer = await token('otp-session');
  assert.notEqual(renewedBearer, bearer);
  assert.deepEqual(await (await request('/auth/email-otp/status', renewedBearer)).json(), { verified: true });

  const checksBefore = activityChecks.length;
  assert.equal((await request(academicPath, renewedBearer)).status, 200);
  assert.equal(activityChecks.length - checksBefore, 1);
  assert.equal(academicReads, 1);

  for (const unverified of [await token('new-session'), await token('otp-session', { user: 'other-account' })]) {
    assert.deepEqual(await (await request('/auth/email-otp/status', unverified)).json(), { verified: false });
    assert.equal((await request(academicPath, unverified)).status, 403);
  }
});

test('issuance limits deny another delivery, and lookup errors block access', async () => {
  const bearer = await token('lookup-failure');
  sessions.set(sessionKey('account', 'lookup-failure'), { verified_at: new Date().toISOString() });
  const deliveryCount = deliveries.length;
  const readCount = academicReads;
  issueAllowed = false;
  verificationLookupFails = true;
  try {
    assert.equal((await request('/auth/email-otp/send', bearer, {})).status, 429);
    assert.equal(deliveries.length, deliveryCount);
    const response = await request(academicPath, bearer);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).message, 'Email verification is temporarily unavailable.');
    assert.equal((await request('/auth/email-otp/status', bearer)).status, 503);
    assert.equal(academicReads, readCount);
  } finally {
    issueAllowed = true;
    verificationLookupFails = false;
  }
});

test('sending and verification share the per-account request limit', async () => {
  const bearer = await token('rate-limit', { user: 'rate-limit-account' });
  const deliveryCount = deliveries.length;
  for (let count = 0; count < 15; count += 1) {
    const response = await request('/auth/email-otp/verify', bearer, { code: '' });
    assert.equal(response.status, 400);
  }
  const response = await request('/auth/email-otp/send', bearer, {});
  assert.equal(response.status, 429);
  assert.match((await response.json()).message, /Too many verification requests/);
  assert.equal(deliveries.length, deliveryCount);
});
