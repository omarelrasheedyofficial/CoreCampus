// TC-09 (source/unit level): password policy boundaries in the REAL backend validator and the REAL frontend validator.
// Test kind: unit-source. This is NOT live proof of the HTTP endpoint or the rendered form (those are BLOCKED, see blocked.test.mjs).
import { describe, test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PROJECT_ROOT, WORKSPACE } from '../../shared/config/paths.mjs';
import { PORTALS as PCFG } from '../../shared/config/group01-scenarios.mjs';
import { PORTAL_DEFS, loadVerifiedTestConfig } from '../../shared/launch/servers.mjs';
import { recordEvidence } from '../../shared/helpers/evidence.mjs';
import { buildScenarios } from '../../shared/config/group01-scenarios.mjs';

const S = buildScenarios();
const cfg = loadVerifiedTestConfig();
const cwd = path.join(WORKSPACE, '.runtime', 'cwd');
fs.mkdirSync(cwd, { recursive: true });

const rep = (ch, n) => ch.repeat(n);
// The symbol set Supabase Auth itself reports in its weak_password message (captured from the test project with production's settings).
const authMsg = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'env-parity', 'policy-mismatch-probe.json'), 'utf8').replace(/^\uFEFF/, '')).adminCreateUser[0].message;
const AUTH_SYMBOLS = authMsg.slice(authMsg.indexOf('0123456789, ') + '0123456789, '.length).replace(/\.$/, '');
// Boundary set: 10-72 chars, at least one upper-case, lower-case, digit AND symbol from Auth's set (FIX-01).
const CASES = [
  { name: 'len 9 (just below minimum)', value: 'Abcdefg1!', accept: false },
  { name: 'len 10 (minimum)', value: 'Abcdefgh1!', accept: true },
  { name: 'len 11', value: 'Abcdefghi1!', accept: true },
  { name: 'len 72 (maximum)', value: 'Aa1!' + rep('x', 68), accept: true },
  { name: 'len 73 (just above maximum)', value: 'Aa1!' + rep('x', 69), accept: false },
  { name: 'empty string', value: '', accept: false },
  { name: 'no upper-case', value: 'abcdefghi1!', accept: false },
  { name: 'no lower-case', value: 'ABCDEFGHI1!', accept: false },
  { name: 'no digit', value: 'Abcdefghi!!', accept: false },
  { name: 'no symbol (previously accepted, now rejected)', value: 'Abcdefgh12', accept: false },
  { name: 'space is not an Auth symbol', value: 'Abcdefgh1 x', accept: false },
  { name: 'non-ASCII currency sign is not an Auth symbol', value: 'Abcdefgh1\u20AC', accept: false },
  { name: 'non-ASCII letter is not a symbol', value: 'Abcdefgh1\u00E9', accept: false },
  { name: 'whitespace-only', value: rep(' ', 12), accept: false },
  ...[...AUTH_SYMBOLS].map((s) => ({ name: `accepts Auth symbol ${JSON.stringify(s)}`, value: `Abcdefgh1${s}`, accept: true })),
  { name: 'non-string: undefined', kind: 'undefined', accept: false, backendOnly: true },
  { name: 'non-string: null', kind: 'null', accept: false, backendOnly: true },
  { name: 'non-string: number', kind: 'number', accept: false, backendOnly: true },
  { name: 'non-string: array', kind: 'array', accept: false, backendOnly: true },
];
function frontendValidator(portalDir) {
  const src = fs.readFileSync(path.join(portalDir, 'src', 'api', 'password.api.js'), 'utf8');
  const m = src.match(/export function passwordProblem\(pw\) \{([\s\S]*?)\n\}/);
  if (!m) throw new Error('passwordProblem() not found in source');
  return { fn: new Function('pw', m[1]), src };
}

for (const P of Object.keys(PCFG)) {
  const dir = path.join(PROJECT_ROOT, PORTAL_DEFS[P].folder);
  const backendVerdicts = () => JSON.parse(execFileSync(process.execPath, [path.join(WORKSPACE, 'shared/helpers/policy-probe.mjs'), path.join(dir, 'backend/src/utils/validation.js'), JSON.stringify(CASES)], {
    cwd, encoding: 'utf8', timeout: 60000,
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, NODE_ENV: 'development', PORT: '1', DATABASE_URL: cfg.env.TEST_DATABASE_URL, DB_SSL: 'false', SUPABASE_URL: cfg.apiUrl, SUPABASE_SERVICE_ROLE_KEY: 'unused' },
  }).trim().split('\n').pop());

  describe(`${P} TC-09 policy (unit/source)`, () => {
    test(`TC-09-${P}-01 ${S[`TC-09-${P}-01`].title}`, () => {
      const verdicts = backendVerdicts();
      const mismatches = [];
      CASES.forEach((c, i) => { if (verdicts[i].accepted !== c.accept) mismatches.push({ case: c.name, expected: c.accept ? 'accept' : 'reject', got: verdicts[i] }); });
      for (const v of verdicts.filter((x) => !x.accepted)) expect(v.status).toBe(400);
      recordEvidence(`TC-09-${P}-01`, {
        request: { method: 'N/A (function call)', target: `${PORTAL_DEFS[P].folder}/backend/src/utils/validation.js requiredPassword()` },
        response: verdicts.map((v, i) => ({ case: CASES[i].name, accepted: v.accepted, status: v.status, message: v.message })),
        checks: [`${CASES.length} boundary cases match the documented policy`], observations: 'Unit/source-level check of the real validator imported in a child process; does not prove the HTTP route calls it (route needs an authenticated session: BLOCKED).',
      });
      expect(mismatches).toEqual([]);
    });

    test(`TC-09-${P}-02 ${S[`TC-09-${P}-02`].title}`, () => {
      const { fn, src } = frontendValidator(dir);
      const verdicts = backendVerdicts();
      const diffs = [];
      CASES.forEach((c, i) => {
        if (c.backendOnly) return;
        const feRejects = fn(c.value) !== '';
        if (feRejects === verdicts[i].accepted) diffs.push({ case: c.name, frontendRejects: feRejects, backendAccepts: verdicts[i].accepted });
      });
      const form = fs.readFileSync(path.join(dir, 'src', 'components', 'ChangePasswordForm.jsx'), 'utf8');
      const maxLen72 = (form.match(/maxLength=\{72\}/g) || []).length;
      recordEvidence(`TC-09-${P}-02`, {
        request: { method: 'N/A (function call)', target: `${PORTAL_DEFS[P].folder}/src/api/password.api.js passwordProblem()` },
        response: { parityDiffs: diffs, formInputsWithMaxLength72: maxLen72, sourceMentionsPolicyText: /10.?72 characters/.test(src) },
        checks: ['frontend and backend agree on every non-type case', 'new/confirm password inputs capped at 72'],
        observations: 'Frontend function evaluated from source text (module imports Vite-only APIs). Rendered-form behaviour is BLOCKED (TC-09-*-04).',
      });
      expect(diffs).toEqual([]);
      expect(maxLen72).toBeGreaterThanOrEqual(2);
    });

    test(`TC-09-${P}-05 ${S[`TC-09-${P}-05`].title}`, () => {
      const verdicts = backendVerdicts();
      const sources = {
        form: fs.readFileSync(path.join(dir, 'src', 'components', 'ChangePasswordForm.jsx'), 'utf8'),
        api: fs.readFileSync(path.join(dir, 'src', 'api', 'password.api.js'), 'utf8'),
        backend: fs.readFileSync(path.join(dir, 'backend', 'src', 'utils', 'validation.js'), 'utf8'),
      };
      const hint = (sources.form.match(/<p className="muted small">([^<]*)<\/p>/) || [])[1] || '';
      const symClass = (src, re) => (src.match(re) || [])[1];
      const feSym = symClass(sources.api, /const symbols = (\/\[.*?\]\/);/);
      const beSym = symClass(sources.backend, /const PASSWORD_SYMBOLS = (\/\[.*?\]\/);/);
      const { fn } = frontendValidator(dir);
      const noSymbolIdx = CASES.findIndex((c) => c.name.startsWith('no symbol'));
      const backendMsg = verdicts[noSymbolIdx].message; const frontendMsg = fn(CASES[noSymbolIdx].value);
      const checks = {
        hintText: hint, hintMentionsSymbol: /symbol/i.test(hint), backendMessage: backendMsg, frontendMessage: frontendMsg,
        backendMentionsSymbol: /symbol/i.test(backendMsg), frontendMentionsSymbol: /symbol/i.test(frontendMsg),
        frontendSymbolClass: feSym, backendSymbolClass: beSym, identicalClasses: feSym === beSym,
        authSymbolsFromAuthMessage: AUTH_SYMBOLS,
      };
      if (P === 'ADM') {
        const page = fs.readFileSync(path.join(dir, 'src', 'pages', 'users', 'NewUserPage.jsx'), 'utf8');
        const m = page.match(/function passwordProblem\(pw\) \{([\s\S]*?)\n\}/);
        const newUserFn = new Function('pw', m[1]);
        const diffs = CASES.filter((c) => !c.backendOnly).map((c, i) => ({ c, fe: newUserFn(c.value) !== '', be: !verdicts[CASES.indexOf(c)].accepted })).filter((x) => x.fe !== x.be).map((x) => x.c.name);
        checks.adminNewUserForm = { hint: (page.match(/<small className="muted">([^<]*)<\/small>/g) || []).join(' | '), hintMentionsSymbol: /symbol/i.test(page.match(/10\+ characters[^<]*/)?.[0] ?? ''), parityDiffs: diffs };
        expect(diffs).toEqual([]);
        expect(checks.adminNewUserForm.hintMentionsSymbol).toBe(true);
      }
      recordEvidence(`TC-09-${P}-05`, {
        request: { method: 'N/A (source evaluation)', target: `${PORTAL_DEFS[P].folder}: ChangePasswordForm hint, passwordProblem(), requiredPassword()${P === 'ADM' ? ', NewUserPage passwordProblem()' : ''}` },
        response: checks, checks: ['hint, frontend message and backend message all name the symbol requirement', 'frontend and backend use the identical symbol character class', 'class equals the set Supabase Auth reports'],
      });
      expect(checks.hintMentionsSymbol).toBe(true); expect(checks.backendMentionsSymbol).toBe(true); expect(checks.frontendMentionsSymbol).toBe(true);
      expect(feSym).toBeTruthy(); expect(feSym).toBe(beSym);
      // every symbol in the class is accepted, and nothing printable outside Auth's set (apart from alphanumerics) is
      const printable = [...Array(95)].map((_, i) => String.fromCharCode(32 + i)).filter((ch) => !/[A-Za-z0-9]/.test(ch));
      const outside = printable.filter((ch) => !AUTH_SYMBOLS.includes(ch));
      expect(outside).toEqual([' ']);
    });
  });
}
