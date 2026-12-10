// Preloaded (node --import) into EVERY child process of a live group: backends, Vite dev servers, Vitest workers, Playwright runner.
// 1) Egress allowlist: any TCP connect to a host outside SECURITY_EGRESS_ALLOW is refused and logged (fail closed).
// 2) Optional synthetic JWKS: when SECURITY_SYNTHETIC_JWKS is set, a fetch of */.well-known/jwks.json returns that key set
//    so a backend instance can verify ES256 tokens minted by the test (the backend's own verification code is untouched).
import net from 'node:net';
import fs from 'node:fs';

const allow = new Set((process.env.SECURITY_EGRESS_ALLOW || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
const logFile = process.env.SECURITY_EGRESS_LOG || '';
const LOOP = /^(localhost|127\.0\.0\.1|::1|\[::1\]|0\.0\.0\.0|.*\.localhost)$/i;

function note(line) { if (logFile) { try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`); } catch { /* ignore */ } } }

// Returns the destination host, 'ipc' for unix-socket/pipe paths, or 'UNKNOWN' when the shape is not understood (blocked: fail closed).
function hostOf(args) {
  let [a, b] = args;
  if (Array.isArray(a)) a = a[0]; // net.connect() hands Socket.connect() a normalized [options, cb] array
  if (a && typeof a === 'object') {
    if (a.path) return 'ipc';
    return String(a.host ?? a.hostname ?? 'localhost'); // Node's own default for an options object without host
  }
  if (typeof a === 'string' && Number.isNaN(Number(a))) return 'ipc'; // pipe path
  if (typeof a === 'number' || (typeof a === 'string' && !Number.isNaN(Number(a)))) return typeof b === 'string' ? b : 'localhost';
  return 'UNKNOWN';
}

if (allow.size) {
  const orig = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    const host = String(hostOf(args)).toLowerCase();
    if (host !== 'ipc' && !LOOP.test(host) && !allow.has(host)) {
      note(`BLOCKED ${host}`);
      const err = new Error(`EGRESS_BLOCKED: connection to ${host} refused by security-tests guard`);
      err.code = 'EGRESS_BLOCKED';
      process.nextTick(() => this.destroy(err));
      return this;
    }
    if (host !== 'ipc' && !LOOP.test(host)) note(`allowed ${host}`);
    return orig.apply(this, args);
  };
}

if (process.env.SECURITY_SYNTHETIC_JWKS) {
  const keys = JSON.parse(process.env.SECURITY_SYNTHETIC_JWKS);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    if (/\/\.well-known\/jwks\.json$/.test(url.split('?')[0])) {
      note('synthetic-jwks served');
      return Promise.resolve(new Response(JSON.stringify({ keys }), { status: 200, headers: { 'content-type': 'application/json' } }));
    }
    return realFetch(input, init);
  };
}

// 3) Optional mail sink (Group 02): the Admin OTP e-mail goes out through the Resend HTTPS API (hardcoded host in the app).
//    When SECURITY_MAIL_SINK_URL (loopback only) is set, a fetch to exactly https://api.resend.com/emails is answered by the
//    local sink instead. Application code is untouched; the provider is stubbed at the fetch boundary (NOT a real delivery).
if (process.env.SECURITY_MAIL_SINK_URL) {
  const sink = new URL(process.env.SECURITY_MAIL_SINK_URL);
  if (!LOOP.test(sink.hostname)) throw new Error('SECURITY_MAIL_SINK_URL must be loopback');
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = (typeof input === 'string' ? input : input?.url ?? String(input)).split('?')[0];
    if (url === 'https://api.resend.com/emails') {
      note('mail-sink: provider call redirected to loopback sink');
      return prevFetch(sink.href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: init?.body, signal: init?.signal });
    }
    return prevFetch(input, init);
  };
}
