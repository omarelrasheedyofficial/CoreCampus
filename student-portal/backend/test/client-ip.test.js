import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { resolveClientIpMode, parseRealIp, isPrivatePeer, clientIpFromEdge } from '../src/config/clientIp.js';

// F-G07-03 (X-Real-IP source). SIMULATED: loopback test apps; the headers are chosen by the test. Not an observation of Railway.

test('mode: unset keeps the default; x-real-ip is opt-in; anything else refuses to start', () => {
  for (const v of [undefined, null, '', ' ', 'default', 'DEFAULT']) assert.equal(resolveClientIpMode(v), 'default');
  for (const v of ['x-real-ip', ' X-Real-IP ']) assert.equal(resolveClientIpMode(v), 'x-real-ip');
  for (const v of ['true', '2', 'x-forwarded-for', '100.64.0.0/10', 'xrealip']) assert.throws(() => resolveClientIpMode(v), /CLIENT_IP_SOURCE/);
});

test('parseRealIp accepts exactly one valid address (IPv4, IPv6, mapped) and nothing else', () => {
  assert.equal(parseRealIp('203.0.113.9'), '203.0.113.9'); assert.equal(parseRealIp(' 203.0.113.9 '), '203.0.113.9');
  assert.equal(parseRealIp('2001:db8:1::5'), '2001:db8:1::5'); assert.equal(parseRealIp('::ffff:203.0.113.9'), '203.0.113.9');
  for (const bad of [undefined, null, '', ' ', 'garbage', '203.0.113.9, 192.0.2.10', '203.0.113.9:443', '[2001:db8::1]', 'fe80::1%eth0', '0.0.0.0', '::', '203.0.113.256', '203.0.113.9 192.0.2.1', ['203.0.113.9']]) assert.equal(parseRealIp(bad), null, `should reject ${JSON.stringify(bad)}`);
});

test('isPrivatePeer: private, CGNAT, loopback, link-local, mapped; public addresses are not', () => {
  for (const a of ['100.64.0.1', '::ffff:100.64.0.7', '100.127.255.255', '10.1.2.3', '172.16.0.1', '172.31.9.9', '192.168.1.1', '127.0.0.1', '::ffff:127.0.0.1', '::1', 'fd12:3456::1', 'fe80::1', '169.254.1.1']) assert.equal(isPrivatePeer(a), true, a);
  for (const a of ['79.127.178.81', '203.0.113.9', '100.63.255.255', '100.128.0.1', '172.32.0.1', '2001:db8::1', '8.8.8.8', '', undefined, 'x']) assert.equal(isPrivatePeer(a), false, String(a));
});

test('middleware ignores X-Real-IP from a public peer (direct exposure) and invalid values', () => {
  const run = (peer, xri) => { const req = { socket: { remoteAddress: peer }, headers: xri === undefined ? {} : { 'x-real-ip': xri }, ip: 'express-value' }; clientIpFromEdge()(req, {}, () => {}); return req.ip; };
  assert.equal(run('100.64.0.5', '203.0.113.9'), '203.0.113.9');
  assert.equal(run('::ffff:100.64.0.5', '2001:db8:1::5'), '2001:db8:1::5');
  assert.equal(run('203.0.113.50', '192.0.2.99'), 'express-value', 'public peer: header not honoured');
  assert.equal(run('100.64.0.5', '192.0.2.99, 192.0.2.98'), 'express-value', 'list');
  assert.equal(run('100.64.0.5', undefined), 'express-value', 'missing header');
  assert.equal(run('100.64.0.5', 'junk'), 'express-value', 'malformed');
});

function startApp(useMiddleware) {
  const app = express(); app.set('trust proxy', 1); if (useMiddleware) app.use(clientIpFromEdge());
  app.use('/limited', rateLimit({ windowMs: 60000, limit: 2, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: (req) => ipKeyGenerator(req.ip) }));
  app.get('/limited', (req, res) => res.json({ ip: req.ip })); app.get('/ip', (req, res) => res.json({ ip: req.ip }));
  return new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve({ port: s.address().port, close: () => new Promise((r) => s.close(r)) })); });
}
const get = (port, path, headers = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path, headers }, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ status: res.statusCode, body: (() => { try { return JSON.parse(b); } catch { return { text: b }; } })() })); });
  r.on('error', reject); r.end();
});

test('real HTTP: X-Real-IP drives req.ip, forwarded headers and malformed values do not', async () => {
  const s = await startApp(true);
  try {
    const ip = async (h) => (await get(s.port, '/ip', h)).body.ip;
    assert.equal(await ip({ 'X-Real-IP': '203.0.113.9', 'X-Forwarded-For': '192.0.2.10, 198.51.100.81' }), '203.0.113.9', 'edge shape: client in X-Real-IP, forged/edge XFF ignored');
    assert.equal(await ip({ 'X-Forwarded-For': '203.0.113.9, 198.51.100.81' }), '198.51.100.81', 'no X-Real-IP: Express value (unchanged behaviour)');
    assert.equal(await ip({ 'X-Real-IP': '2001:db8:1::5' }), '2001:db8:1::5');
    assert.equal(await ip({ 'X-Real-IP': 'garbage', 'X-Forwarded-For': '203.0.113.9' }), '203.0.113.9', 'malformed X-Real-IP falls back to Express');
    assert.equal(await ip({ Forwarded: 'for=192.0.2.30', 'X-Real-IP': '203.0.113.9' }), '203.0.113.9');
  } finally { await s.close(); }
});

test('real HTTP: buckets follow X-Real-IP (IPv4, IPv6 /56); without the opt-in nothing changes', async () => {
  const s = await startApp(true);
  try {
    const h = (c, xff = '198.51.100.81') => ({ 'X-Real-IP': c, 'X-Forwarded-For': `${c}, ${xff}` });
    assert.deepEqual([(await get(s.port, '/limited', h('203.0.113.9'))).status, (await get(s.port, '/limited', h('203.0.113.9', '198.51.100.82'))).status, (await get(s.port, '/limited', h('203.0.113.9'))).status], [200, 200, 429]);
    assert.equal((await get(s.port, '/limited', h('203.0.113.10'))).status, 200, 'other client behind the same edge: own bucket');
    assert.equal((await get(s.port, '/limited', h('2001:db8:1::5'))).status, 200);
    assert.equal((await get(s.port, '/limited', h('2001:db8:1::99'))).status, 200, 'same /56 shares the IPv6 bucket (count 2)');
    assert.equal((await get(s.port, '/limited', h('2001:db8:1::77'))).status, 429, 'third address in the same /56: limited');
  } finally { await s.close(); }
  const d = await startApp(false);
  try { const r = await get(d.port, '/ip', { 'X-Real-IP': '203.0.113.9', 'X-Forwarded-For': '203.0.113.9, 198.51.100.81' }); assert.equal(r.body.ip, '198.51.100.81'); } finally { await d.close(); }
});
