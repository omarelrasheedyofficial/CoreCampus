import net from 'node:net';

// F-G07-03: which address is "the client" behind the Railway edge.
//
// Default (CLIENT_IP_SOURCE unset): unchanged behaviour, `trust proxy` = 1, req.ip = right-most X-Forwarded-For entry (observed in production: an edge address).
//
// Opt-in CLIENT_IP_SOURCE=x-real-ip: req.ip becomes the single address in X-Real-IP, which Railway's public HTTP edge sets itself (it replaces any caller-supplied value).
// This does NOT depend on proxy address ranges or on a hop count (Railway publishes no stable ranges and does not promise a hop count). It is only safe under this trust boundary,
// which the operator must verify (see RAILWAY.md): (1) the service is reached from outside only through Railway's public HTTP edge, (2) it has no TCP proxy, and
// (3) no service that is not fully trusted can reach it over the private network (*.railway.internal skips the edge, so such a caller can send any X-Real-IP).
// Defence in depth that does not rely on Railway: X-Real-IP is honoured only when the socket peer is a private/loopback/CGNAT address (so a request that reached the process
// directly from a public address cannot choose its own bucket), and only when it is exactly one valid IP address (no list, port, zone or garbage). Otherwise req.ip stays what Express computed.
// The rate-limit key keeps using ipKeyGenerator(req.ip), so IPv6 clients are limited per /56.
const MODES = new Set(['', 'default', 'x-real-ip']);

export function resolveClientIpMode(raw = process.env.CLIENT_IP_SOURCE) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!MODES.has(v)) throw new Error(`CLIENT_IP_SOURCE: "${raw}" is not supported (use x-real-ip or leave it unset)`);
  return v === 'x-real-ip' ? 'x-real-ip' : 'default';
}

const unwrap = (a) => { const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a); return m ? m[1] : a; };

/** True for loopback, RFC 1918, CGNAT 100.64/10, link-local and IPv6 unique-local/link-local addresses (the addresses of a private ingress hop). */
export function isPrivatePeer(address) {
  if (typeof address !== 'string') return false;
  const a = unwrap(address.trim());
  if (net.isIPv4(a)) {
    const [o1, o2] = a.split('.').map(Number);
    return o1 === 10 || o1 === 127 || (o1 === 172 && o2 >= 16 && o2 <= 31) || (o1 === 192 && o2 === 168) || (o1 === 100 && o2 >= 64 && o2 <= 127) || (o1 === 169 && o2 === 254);
  }
  if (net.isIPv6(a)) { const l = a.toLowerCase(); return l === '::1' || /^f[cd][0-9a-f]{2}:/.test(l) || /^fe[89ab][0-9a-f]:/.test(l); }
  return false;
}

/** Exactly one valid IP address, or null. IPv4-mapped IPv6 is returned as IPv4. */
export function parseRealIp(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v || /[\s,%[\]]/.test(v)) return null; // lists (Node joins repeated headers with ", "), zones, brackets/ports
  const a = unwrap(v);
  if (!net.isIP(a)) return null;
  if (/^(0+\.){3}0+$/.test(a) || /^[0:]+$/.test(a)) return null; // unspecified
  return a;
}

/** Middleware: sets req.ip from X-Real-IP when the conditions above hold. Mount before the limiters. */
export function clientIpFromEdge() {
  return (req, res, next) => {
    const ip = isPrivatePeer(req.socket?.remoteAddress) ? parseRealIp(req.headers['x-real-ip']) : null;
    if (ip) Object.defineProperty(req, 'ip', { value: ip, configurable: true, enumerable: true, writable: true });
    next();
  };
}
