// LOCAL TEST DOUBLE of a Redis server, for isolated Group 07 tests only. It is NOT Redis: it speaks the RESP2 protocol on loopback and implements exactly the commands
// used by ioredis (connect), rate-limit-redis 6 (SCRIPT LOAD, EVALSHA of its two scripts, DECR, DEL) and the test harness (SELECT, FLUSHDB, KEYS, GET, TTL, PTTL, DBSIZE).
// The two Lua scripts are recognised by their text and emulated with the same semantics (PTTL <= 0 -> SET 1 PX window, else INCR; GET + PTTL).
// Why it exists: no real Redis can be started here (no Redis binary, Docker or WSL, and the owner decided not to install one). What a run against it proves: the real backends,
// the real ioredis client and the real rate-limit-redis store keep the counters in an EXTERNAL store (shared by processes, surviving a restart of the backend). What it does NOT prove:
// real Redis behaviour (that is covered by the production observations: keys, values, TTL and restart survival). Never reachable from outside: bound to 127.0.0.1 only.
// Usage: node lib/resp-test-redis.mjs --port 6390 [--log <jsonl file>]
import net from 'node:net';
import fs from 'node:fs';
import crypto from 'node:crypto';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
const PORT = Number(arg('--port', '6390')); const LOG = arg('--log', null);
const dbs = new Map(); // index -> Map(key -> {v: string, exp: number|null})
const scripts = new Map(); // sha -> kind
const db = (i) => { if (!dbs.has(i)) dbs.set(i, new Map()); return dbs.get(i); };
const now = () => Date.now();
const live = (m, k) => { const e = m.get(k); if (!e) return null; if (e.exp !== null && e.exp <= now()) { m.delete(k); return null; } return e; };
const pttl = (m, k) => { const e = live(m, k); return !e ? -2 : e.exp === null ? -1 : Math.max(0, e.exp - now()); };
const log = (db_, op, key, m) => { if (!LOG) return; const e = live(m, key); fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), db: db_, op, key, value: e ? Number(e.v) : null, pttlMs: pttl(m, key) }) + '\n'); };
const glob = (p) => new RegExp('^' + p.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');

const bulk = (s) => (s === null || s === false ? '$-1\r\n' : `$${Buffer.byteLength(String(s))}\r\n${s}\r\n`);
const int = (n) => `:${n}\r\n`; const simple = (s) => `+${s}\r\n`; const err = (s) => `-${s}\r\n`;
const arr = (items) => `*${items.length}\r\n${items.join('')}`;

function run(sock, st, cmd) {
  const name = String(cmd[0]).toUpperCase(); const a = cmd.slice(1).map(String); const m = db(st.db);
  switch (name) {
    case 'PING': return simple('PONG');
    case 'AUTH': case 'QUIT': case 'READONLY': return simple('OK');
    case 'HELLO': return err('ERR unknown command \'HELLO\'');
    case 'SELECT': st.db = Number(a[0]); return simple('OK');
    case 'CLIENT': return simple('OK');
    case 'INFO': return bulk('# Server\r\nredis_version:7.0.0-testdouble\r\nloading:0\r\n');
    case 'FLUSHDB': m.clear(); return simple('OK');
    case 'FLUSHALL': dbs.clear(); return simple('OK');
    case 'DBSIZE': return int([...m.keys()].filter((k) => live(m, k)).length);
    case 'KEYS': { const re = glob(a[0]); return arr([...m.keys()].filter((k) => re.test(k) && live(m, k)).map(bulk)); }
    case 'GET': { const e = live(m, a[0]); return bulk(e ? e.v : null); }
    case 'SET': { let exp = null; for (let i = 2; i < a.length; i++) { const o = a[i].toUpperCase(); if (o === 'PX') exp = now() + Number(a[++i]); else if (o === 'EX') exp = now() + Number(a[++i]) * 1000; } m.set(a[0], { v: a[1], exp }); log(st.db, 'SET', a[0], m); return simple('OK'); }
    case 'INCR': case 'DECR': { const e = live(m, a[0]); const n = (e ? Number(e.v) : 0) + (name === 'INCR' ? 1 : -1); m.set(a[0], { v: String(n), exp: e ? e.exp : null }); log(st.db, name, a[0], m); return int(n); }
    case 'DEL': { let n = 0; for (const k of a) if (live(m, k)) { m.delete(k); n++; } return int(n); }
    case 'EXISTS': return int(a.filter((k) => live(m, k)).length);
    case 'TTL': { const p = pttl(m, a[0]); return int(p < 0 ? p : Math.ceil(p / 1000)); }
    case 'PTTL': return int(pttl(m, a[0]));
    case 'EXPIRE': case 'PEXPIRE': { const e = live(m, a[0]); if (!e) return int(0); e.exp = now() + Number(a[1]) * (name === 'EXPIRE' ? 1000 : 1); return int(1); }
    case 'SCRIPT': {
      if (String(a[0]).toUpperCase() !== 'LOAD') return err('ERR unsupported SCRIPT subcommand');
      const text = a[1]; const sha = crypto.createHash('sha1').update(text).digest('hex');
      const kind = /redis\.call\("SET", KEYS\[1\], 1, "PX", windowMs\)/.test(text) && /redis\.call\("INCR", KEYS\[1\]\)/.test(text) ? 'increment' : /redis\.call\("GET", KEYS\[1\]\)/.test(text) && /PTTL/.test(text) ? 'get' : null;
      if (!kind) return err('ERR test double: unknown script');
      scripts.set(sha, kind); return bulk(sha);
    }
    case 'EVALSHA': {
      const kind = scripts.get(a[0]); if (!kind) return err('NOSCRIPT No matching script. Please use EVAL.');
      const key = a[2];
      if (kind === 'increment') {
        const windowMs = Number(a[3]); const t = pttl(m, key);
        if (t <= 0) { m.set(key, { v: '1', exp: now() + windowMs }); log(st.db, 'SET', key, m); return arr([int(1), int(windowMs)]); }
        const e = live(m, key); const n = Number(e.v) + 1; e.v = String(n); log(st.db, 'INCR', key, m); return arr([int(n), int(t)]);
      }
      const e = live(m, key); return arr([bulk(e ? e.v : null), int(pttl(m, key))]);
    }
    default: return err(`ERR test double: unsupported command '${name}'`);
  }
}

function parse(buf) { // returns {cmds, rest}
  const cmds = []; let i = 0;
  while (i < buf.length) {
    if (buf[i] !== 0x2a) return { cmds, rest: buf.subarray(i), bad: true }; // '*'
    const eol = buf.indexOf('\r\n', i); if (eol < 0) break; const n = Number(buf.toString('latin1', i + 1, eol)); let p = eol + 2; const parts = []; let ok = true;
    for (let k = 0; k < n; k++) {
      if (p >= buf.length || buf[p] !== 0x24) { ok = false; break; }
      const e2 = buf.indexOf('\r\n', p); if (e2 < 0) { ok = false; break; } const len = Number(buf.toString('latin1', p + 1, e2)); const start = e2 + 2;
      if (start + len + 2 > buf.length) { ok = false; break; } parts.push(buf.toString('utf8', start, start + len)); p = start + len + 2;
    }
    if (!ok) break; cmds.push(parts); i = p;
  }
  return { cmds, rest: buf.subarray(i) };
}

const server = net.createServer((sock) => {
  const st = { db: 0 }; let buf = Buffer.alloc(0);
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); const { cmds, rest, bad } = parse(buf); buf = rest; if (bad) { sock.destroy(); return; } for (const c of cmds) { let out; try { out = run(sock, st, c); } catch (e) { out = err(`ERR ${e.message}`); } sock.write(out); if (String(c[0]).toUpperCase() === 'QUIT') sock.end(); } });
  sock.on('error', () => {});
});
server.listen(PORT, '127.0.0.1', () => console.log(`test-double redis (NOT Redis) listening on 127.0.0.1:${PORT}${LOG ? ` log=${LOG}` : ''}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
