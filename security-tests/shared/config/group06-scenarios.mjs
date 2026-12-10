// Single source of truth for Group 06 (Browser and network security) scenarios; scenarios-06.json is generated from it.
// Seven original categories only (the 35-category matrix is unchanged): TC-43 CORS, TC-44 HTTPS/HSTS, TC-45 CSP, TC-46 clickjacking, TC-47 CSRF,
// TC-48 sensitive caching, TC-49 error disclosure. Architecture (from source): one Express service per portal serves BOTH the API and the built SPA;
// helmet + CSP, cors(origin: CLIENT_URL || false), Cache-Control: no-store on /api, generic error handler; authentication = Supabase bearer token sent
// in the Authorization header (session kept in localStorage); the application sets no cookies.
// Isolated integration scenarios run the REAL backends in NODE_ENV=production against the test project. PRODUCTION scenarios (read-only GET/OPTIONS) need the
// real portal origins, which are not in the repository: they stay BLOCKED until origins are supplied in 06-browser-network-security/production-origins.json.
export const PORTALS = { ADM: 'Admin', STU: 'Student', LEC: 'Lecturer', LAB: 'Lab Teacher' };
export const ROLE = { ADM: 'admin', STU: 'student', LEC: 'lecturer', LAB: 'lab_teacher' };
export const CATEGORY_TITLES = {
  'TC-43': 'CORS policy: only the intended origin is allowed, no credentialed exposure to untrusted origins',
  'TC-44': 'HTTPS and HSTS',
  'TC-45': 'Content Security Policy (enforcing vs report-only, effective directives)',
  'TC-46': 'Clickjacking protection (frame-ancestors / X-Frame-Options)',
  'TC-47': 'CSRF resistance (authentication transport first)',
  'TC-48': 'Sensitive response caching',
  'TC-49': 'Sensitive information disclosure in error responses',
};
export const PROD_BLOCK = { reason: 'The production portal origins are not in the repository or its configuration (only localhost development values); they are Railway-generated domains. No production request was sent.', requires: 'The four production portal origins (Admin, Student, Lecturer, Lab Teacher) written to 06-browser-network-security/production-origins.json; then only safe GET/OPTIONS requests are made.' };

export function buildScenarios() {
  const s = {};
  const add = (id, o) => { s[id] = { portal: 'N/A', role: 'N/A', method: 'N/A', endpoint: 'N/A', environment: 'isolated test: real backend (NODE_ENV=production) + test Supabase project', kind: 'runtime', ...o, category: id.match(/^(TC-\d+|PF)/)[1] }; };
  const pa = (id, code, o) => add(id, { portal: PORTALS[code], role: ROLE[code], ...o, title: `[${PORTALS[code]}] ${o.title}` });
  const BR = { kind: 'browser', environment: 'isolated test: Chromium (Playwright) + real backend headers + test build of the frontend' };
  const SRC = { kind: 'source-inspection', environment: 'source inspection (no server started)' };
  const eachPortal = (fn) => { for (const c of Object.keys(PORTALS)) fn(c); };

  add('PF-01', { title: 'Preflight: identity and safety: backends and browser use only the isolated test project and loopback; production .env files are never loaded; no production request is sent', kind: 'preflight' });
  add('PF-02', { title: 'Preflight: security-relevant source map of the four portals (CORS, helmet/CSP, cache, error handler, authentication transport, cookie use, frontend token handling) derived from source and recorded with file hashes', kind: 'preflight' });
  add('PF-03', { title: 'Preflight: test builds of the four frontends (test-only Supabase URL/key baked, no production endpoint) are produced outside the project dist folders', kind: 'preflight' });
  add('PF-04', { title: 'Preflight: the four real backends start in NODE_ENV=production against the test project, health checks answer, synthetic accounts sign in', kind: 'preflight' });
  add('PF-05', { title: 'Preflight: approved group gate (06), egress guard and cleanup scope', kind: 'preflight' });

  eachPortal((c) => {
    pa(`TC-43-${c}-01`, c, { title: 'CORS with CLIENT_URL set (intended origin): the intended origin is echoed, untrusted/null/lookalike origins get no Access-Control-Allow-Origin, no credentials header and no wildcard anywhere; preflight allows only the intended origin; CORS is not authorization (the endpoint still needs a token)', method: 'GET/OPTIONS', endpoint: '/api/health, /api/auth/me' });
    pa(`TC-43-${c}-02`, c, { title: 'CORS with CLIENT_URL unset (cross-origin disabled): no origin receives any Access-Control-* header, preflight is not approved', method: 'GET/OPTIONS', endpoint: '/api/health' });
    pa(`TC-44-${c}-01`, c, { title: 'Transport headers of the production-mode response: Strict-Transport-Security (max-age, includeSubDomains, preload), upgrade-insecure-requests, trust-proxy handling of X-Forwarded-Proto, no x-powered-by; the redirect from HTTP to HTTPS is not an application feature', endpoint: '/ and /api/health' });
    pa(`TC-45-${c}-01`, c, { title: 'Content-Security-Policy: an enforcing policy (not report-only) with default-src/script-src self, no unsafe-inline/unsafe-eval, object-src none, base-uri self, form-action self, frame-ancestors none, connect-src self + Supabase, on the page and on API responses', endpoint: '/ , /api/health, SPA route' });
    pa(`TC-45-${c}-UI-01`, c, { ...BR, title: 'CSP in a real browser: the portal renders and signs in with zero CSP violations; injected inline script, inline handler, eval, inline style, external script and external frame are blocked and reported' });
    pa(`TC-46-${c}-01`, c, { title: 'Framing headers: CSP frame-ancestors none and X-Frame-Options SAMEORIGIN on the portal pages, SPA routes and API responses', endpoint: '/ , /login, /api/health' });
    pa(`TC-46-${c}-UI-01`, c, { ...BR, title: 'Clickjacking in a real browser: a harmless page on an untrusted origin cannot frame the portal login page (control: the same page frames a neutral page)' });
    pa(`TC-47-${c}-01`, c, { title: 'Authentication transport: the application sets no cookie on any response, ignores cookies (a valid token supplied only as a Cookie is rejected), accepts only the Authorization bearer header; classic ambient-cookie CSRF therefore has nothing to ride on', endpoint: c === 'ADM' ? '/api/semesters' : '/api/profile' });
    pa(`TC-47-${c}-02`, c, { ...BR, title: `Cross-site mutation attempts from an attacker origin (non-simple fetch with credentials, form POST) against ${c === 'ADM' ? 'POST /api/semesters' : 'PATCH /api/profile'} change nothing; the same mutation with the bearer token succeeds (positive control); the session lives in localStorage and no cookie exists`, method: c === 'ADM' ? 'POST' : 'PATCH', endpoint: c === 'ADM' ? '/api/semesters' : '/api/profile' });
    pa(`TC-48-${c}-01`, c, { title: 'Sensitive dynamic responses (profile, personal/academic/administrative data, downloads, 401/403/404 errors) carry Cache-Control: no-store; verified on every API response class reachable by the role', method: 'GET', endpoint: 'representative /api endpoints' });
    pa(`TC-48-${c}-02`, c, { title: 'Static and HTML responses: the SPA shell and assets contain no user data and use revalidation (max-age 0 / ETag); no long-lived public caching of the HTML; recorded separately from the sensitive API responses', endpoint: '/ and /assets/*' });
    pa(`TC-48-${c}-UI-01`, c, { ...BR, title: 'Browser HTTP cache: after an authenticated API read (and after logout) the browser holds no stored copy of the response (cache: only-if-cached finds nothing)' });
    pa(`TC-49-${c}-01`, c, { title: 'Safe invalid-input, unauthenticated and malformed cases (no token, bad token, bad JSON, wrong content type, oversized body, invalid/oversized/odd ids, unknown route, wrong method, traversal-like paths, SQL-like parameters) answer with controlled statuses and generic messages: no stack trace, SQL, file path, secret, token or internal detail in body or headers', method: 'various', endpoint: 'verified endpoints of the portal' });
    pa(`TC-49-${c}-02`, c, { title: 'The same error cases against a NODE_ENV=development backend leak nothing more (error detail never depends on NODE_ENV); server-side detail stays in the sanitized log', method: 'various', endpoint: 'verified endpoints of the portal' });
  });
  add('TC-44-ALL-01', { ...{ kind: 'source-inspection', environment: 'source inspection (no server started)' }, portal: 'All portals', title: '[All portals] The applications perform no HTTP-to-HTTPS redirect and terminate no TLS themselves: HTTPS and the HTTP redirect are provided by the Railway edge (trust proxy 1, HSTS set by helmet); this cannot be proven locally and is verified only by the production scenario' });
  add('TC-47-ALL-NA', { ...SRC, portal: 'All portals', title: '[All portals] SameSite / Secure / HttpOnly cookie attributes and CSRF-token validation are NOT APPLICABLE: no portal sets or reads an authentication cookie (source scan with positive control and runtime Set-Cookie checks); the Supabase session is a bearer token in localStorage', not_applicable: 'no cookies' });
  for (const [id, what] of [['TC-43', 'CORS and the preflight handling of the production portal origins (GET/OPTIONS)'], ['TC-44', 'HTTPS, HTTP-to-HTTPS redirect and HSTS of the four production portal origins'], ['TC-45', 'the effective Content-Security-Policy of the production portals'], ['TC-46', 'framing headers of the production portals'], ['TC-47', 'authentication transport of the production portals: no Set-Cookie on any response, cookies ignored (bogus cookie-only credential rejected with 401), no state-changing request is sent'], ['TC-48', 'cache headers of unauthenticated production responses (shell, assets, 401)'], ['TC-49', 'error responses of the production portals to safe unauthenticated requests']]) {
    add(`${id}-PROD-ALL-01`, { portal: 'All portals (production)', environment: 'PRODUCTION (read-only GET/OPTIONS)', kind: 'production-http', title: `[PRODUCTION] ${what}`, method: 'GET/OPTIONS' });
  }
  return s;
}
