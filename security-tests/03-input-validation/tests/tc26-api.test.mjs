// TC-26 (API side, all four portals): a harmless script marker is sent through every kind of input channel. Verified: error
// responses never echo it, every API response is JSON with nosniff (the browser will not interpret it as HTML), the SPA
// fallback never reflects the URL, and values that ARE echoed come back as JSON data (inert), not markup.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { buildScenarios } from '../../shared/config/group03-scenarios.mjs';
import { ctxInit, startPortal, login, api, makeFixture, dropFixture, dropSyntheticUsers, recordEvidence, flushEnvRetries, MARKER, rid, q, slim } from '../lib/g03.mjs';

const S = buildScenarios();
const SHORT = '<img src=x onerror=window.__g03_xss=1>'; // 38 chars: fits the 60-character name fields
const ROLE = { ADM: 'ADMIN', STU: 'STUDENT', LEC: 'LECTURER', LAB: 'LAB_TEACHER' };
let env; let fx; let tag;
beforeAll(async () => { env = ctxInit(); tag = rid(); fx = await makeFixture(env.pool, tag); }, 120000);
afterAll(async () => { flushEnvRetries('tc26-api'); await dropSyntheticUsers(env.pool, env.cfg); if (fx) await dropFixture(env.pool, fx, env.cfg); await env.pool?.end(); }, 180000);

const hasMarker = (v) => /__g03_xss/.test(typeof v === 'string' ? v : JSON.stringify(v ?? '')); // the marker's unique token (the SPA's own index.html legitimately contains a <script> tag)

for (const code of ['ADM', 'STU', 'LEC', 'LAB']) describe(`${code} TC-26 API`, () => {
  const id = `TC-26-${code}-01`;
  let portal; let A; let tok;
  beforeAll(async () => {
    portal = await startPortal(code, { cfg: env.cfg, label: `tc26-${code}` }); A = api(portal.be);
    tok = (await login(env.ctx, portal, env.ctx.account(ROLE[code]), { admin: code === 'ADM' })).token;
  }, 240000);
  afterAll(async () => { await portal?.stop(); });

  test(`${id} ${S[id].title}`, async () => {
    const sec = code === 'LEC' ? fx.c1.ls : fx.c1.bs; const sp = code === 'LEC' ? 'lecture-sections' : 'lab-sections';
    const probes = [];
    const rec = (name, res, { expectEcho = false, expectStatus } = {}) => {
      const ct = String(res.headers['content-type'] ?? ''); const nosniff = res.headers['x-content-type-options'];
      const body = res.text ?? '';
      probes.push({ probe: name, status: res.status, contentType: ct.split(';')[0], nosniff, markerInBody: hasMarker(body), echoExpected: expectEcho });
      if (expectStatus) expect(res.status, name).toBe(expectStatus);
    };
    const enc = encodeURIComponent(MARKER);
    // 1. error paths: marker in path, query, malformed JSON, wrong content type -> never echoed
    rec('unknown API route with marker in the path', await A('get', `/api/${enc}`, tok), { expectStatus: 404 });
    rec('marker in the query string of a known route', await A('get', `/api/profile?q=${enc}&search=${enc}`, tok));
    rec('malformed JSON containing the marker', await A('post', '/api/profile', tok).set('content-type', 'application/json').send(`{"x":"${MARKER.replace(/"/g, '\\"')}`), { expectStatus: 400 });
    rec('invalid phone containing the marker (validation error)', await A('patch', '/api/profile', tok).send({ phoneNumber: MARKER }), { expectStatus: 400 });
    rec('marker in a numeric path id', await A('get', `/api/${code === 'ADM' ? 'users' : code === 'STU' ? 'courses' : 'assignments'}/${enc}`, tok));
    rec('marker as bearer token (authentication error)', await A('get', '/api/profile', MARKER.replace(/[^\x21-\x7e]/g, '')), { expectStatus: 401 });
    rec('Accept: text/html on an API error', await A('get', `/api/${enc}`, tok).set('Accept', 'text/html'), { expectStatus: 404 });
    // 2. SPA fallback must not reflect the URL (dist is served for non-API paths)
    const spa = await A('get', `/${enc}?x=${enc}`); const spaBase = await A('get', '/');
    probes.push({ probe: 'non-API path with marker (SPA fallback)', status: spa.status, contentType: String(spa.headers['content-type']).split(';')[0], markerInBody: hasMarker(spa.text ?? ''), identicalToRootDocument: spa.text === spaBase.text, note: 'static index.html, no server-side templating' });
    // 3. echoed data: a stored/echoed field comes back inside JSON
    let echo = null;
    if (code === 'LEC' || code === 'LAB') {
      const r = await A('post', `/api/${sp}/${sec}/announcements`, tok).send({ title: MARKER.slice(0, 190), message: MARKER });
      echo = { endpoint: `POST /api/${sp}/:id/announcements`, status: r.status, contentType: String(r.headers['content-type']).split(';')[0], nosniff: r.headers['x-content-type-options'], returnedAsJsonString: typeof r.body.announcement?.title === 'string', markerInTitle: hasMarker(r.body.announcement?.title) };
    } else if (code === 'ADM') {
      const r = await A('post', '/api/semesters', tok).send({ name: SHORT, startDate: '2032-01-01', endDate: '2032-06-01' });
      await q(env.pool, 'delete from semesters where name = $1', [SHORT]);
      echo = { endpoint: 'POST /api/semesters', status: r.status, contentType: String(r.headers['content-type']).split(';')[0], nosniff: r.headers['x-content-type-options'], returnedAsJsonString: typeof r.body.semester?.name === 'string', markerInTitle: hasMarker(r.body.semester?.name) };
    }
    const errorProbes = probes.filter((p) => !/SPA|numeric path id|query string/.test(p.probe));
    const reflected = probes.filter((p) => p.markerInBody && !p.echoExpected);
    const notJson = probes.filter((p) => p.contentType && !/application\/json/.test(p.contentType) && !/SPA/.test(p.probe));
    const noSniff = probes.filter((p) => /application\/json/.test(p.contentType) && p.nosniff !== 'nosniff');
    recordEvidence(id, {
      evidence_class: 'live API (Supertest) against the real backend', http_status: 'mixed (404/400/401/200/201)', preconditions: `${S[id].portal} backend started with test-only configuration; authenticated synthetic ${ROLE[code]} account${code === 'ADM' ? ' (real OTP step via loopback sink)' : ''}`,
      request: { marker: 'inert <img onerror>/<script> that would only set window.__g03_xss', channels: ['path', 'query', 'malformed JSON', 'validation value', 'bearer token', 'Accept: text/html', 'SPA fallback path', 'echoed field'] },
      response: { probes, echoedData: echo },
      checks: ['no error response (404, 400 validation, malformed JSON, 401) reflects the marker', 'all API responses are application/json with X-Content-Type-Options: nosniff', 'the SPA fallback (static index.html) does not reflect the URL or query', 'an echoed field is returned as a JSON string (data), never as an HTML document'],
      observations: 'Safe rendering of echoed values in the browser is verified separately (TC-26-*-UI-02, Playwright). This scenario makes no claim about other injection classes.',
    });
    expect(reflected.map((p) => p.probe)).toEqual([]); expect(notJson).toEqual([]); expect(noSniff).toEqual([]);
    expect(errorProbes.length).toBeGreaterThan(4);
    if (echo) { expect(echo.status).toBe(201); expect(echo.contentType).toBe('application/json'); expect(echo.nosniff).toBe('nosniff'); expect(echo.returnedAsJsonString).toBe(true); }
    expect(hasMarker(spa.text ?? '')).toBe(false); expect(spa.text).toBe(spaBase.text);
  }, 240000);
});
