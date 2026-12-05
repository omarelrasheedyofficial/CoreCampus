// TEMPORARY, LOG-ONLY diagnostic for F-G07-03: which client address does the platform really give to Express?
// It only READS the request. It never changes req, res, headers, trust proxy or the rate-limit key, and it never blocks a request.
// Disabled unless CLIENT_IP_DIAGNOSTICS=true. Only GET /api/health is observed, at most CLIENT_IP_DIAGNOSTICS_MAX lines per process (default 50).
// Privacy: no address is written in full. Each address is written masked (IPv4 /24, IPv6 /48) plus a short HMAC fingerprint made with a random key that
// exists only in this process (it is never logged or stored), so two lines can be compared for equality but an address cannot be recovered.
// Only the headers named below are read. Cookies, Authorization, request bodies, tokens and the query string are never read or logged.
import crypto from 'node:crypto';
import net from 'node:net';
import { ipKeyGenerator } from 'express-rate-limit';

const ENABLED = process.env.CLIENT_IP_DIAGNOSTICS === 'true';
const parsedMax = Number.parseInt(process.env.CLIENT_IP_DIAGNOSTICS_MAX ?? '50', 10);
const MAX = Number.isInteger(parsedMax) && parsedMax > 0 && parsedMax <= 500 ? parsedMax : 50;
const KEY = crypto.randomBytes(32); // per-process, never logged
let logged = 0;
let announcedStop = false;

const fp = (value) => (value == null || value === '' ? null : crypto.createHmac('sha256', KEY).update(String(value)).digest('hex').slice(0, 12));

function classify(ip) {
  const v = net.isIP(ip);
  if (!v) return 'invalid';
  if (v === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1') return 'loopback';
    if (lower.startsWith('::ffff:')) return `mapped-v4:${classify(lower.slice(7))}`;
    if (lower.startsWith('fe80')) return 'link-local';
    if (/^f[cd]/.test(lower)) return 'private';
    if (lower.startsWith('2001:db8')) return 'documentation';
    return 'public';
  }
  const [a, b, c] = ip.split('.').map(Number);
  if (a === 127) return 'loopback';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
  if (a === 100 && b >= 64 && b <= 127) return 'cgnat-100.64/10';
  if (a === 169 && b === 254) return 'link-local';
  if ((a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return 'documentation';
  return 'public';
}

function mask(ip) {
  const v = net.isIP(ip);
  if (v === 4) return `${ip.split('.').slice(0, 3).join('.')}.0/24`;
  if (v === 6) {
    if (ip.toLowerCase().startsWith('::ffff:') && net.isIP(ip.slice(7)) === 4) return `::ffff:${mask(ip.slice(7))}`;
    const groups = ip.split('::')[0].split(':').filter(Boolean);
    return `${groups.slice(0, 3).join(':') || '0'}::/48`;
  }
  return 'invalid';
}

const describe = (ip) => (ip == null || ip === '' ? null : { masked: mask(ip), class: classify(ip), fp: fp(ip) });
const headerLines = (req, name) => { const raw = req.rawHeaders || []; let n = 0; for (let i = 0; i < raw.length; i += 2) if (String(raw[i]).toLowerCase() === name) n += 1; return n; };
const single = (req, name) => { const v = req.headers[name]; return typeof v === 'string' ? v : null; };

export function clientIpDiagnostics(req, res, next) {
  try {
    if (ENABLED && req.method === 'GET' && req.path === '/api/health') {
      if (logged < MAX) {
        logged += 1;
        const xffRaw = single(req, 'x-forwarded-for');
        const xff = xffRaw ? xffRaw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10) : [];
        const realIp = single(req, 'x-real-ip');
        const limiterKey = ipKeyGenerator(req.ip); // exactly what the default express-rate-limit key generator derives from req.ip (read only)
        const line = {
          event: 'client-ip-diagnostic', n: logged, at: new Date().toISOString(),
          requestId: (single(req, 'x-railway-request-id') || '').slice(0, 64) || null,
          edge: (single(req, 'x-railway-edge') || '').slice(0, 16) || null,
          trustProxySetting: req.app.get('trust proxy'),
          reqIp: describe(req.ip),
          reqIps: (req.ips || []).slice(0, 10).map(describe),
          socketPeer: describe(req.socket?.remoteAddress),
          xForwardedFor: { headerLines: headerLines(req, 'x-forwarded-for'), entries: xff.map(describe) },
          xRealIp: { headerLines: headerLines(req, 'x-real-ip'), value: describe(realIp), equalsReqIp: realIp != null && realIp.trim() === req.ip, equalsXffEntry: realIp == null ? null : xff.map((e) => e === realIp.trim()) },
          forwardedHeaderPresent: headerLines(req, 'forwarded') > 0,
          cfConnectingIpPresent: headerLines(req, 'cf-connecting-ip') > 0,
          xForwardedProto: (single(req, 'x-forwarded-proto') || '').slice(0, 8) || null,
          rateLimitKeyFp: fp(limiterKey),
          rateLimitKeyEqualsRealIpFp: realIp != null && net.isIP(realIp.trim()) ? fp(ipKeyGenerator(realIp.trim())) === fp(limiterKey) : null,
        };
        console.log(JSON.stringify(line));
      } else if (!announcedStop) {
        announcedStop = true;
        console.log(JSON.stringify({ event: 'client-ip-diagnostic-stopped', reason: `limit of ${MAX} lines reached; restart or raise CLIENT_IP_DIAGNOSTICS_MAX` }));
      }
    }
  } catch (err) {
    // a diagnostic must never affect a request
    try { console.log(JSON.stringify({ event: 'client-ip-diagnostic-error', error: String(err?.message ?? err).slice(0, 120) })); } catch { /* ignore */ }
  }
  next();
}

if (ENABLED) console.log(JSON.stringify({ event: 'client-ip-diagnostic-enabled', max: MAX, note: 'log-only, GET /api/health only, addresses masked, no behaviour change' }));
