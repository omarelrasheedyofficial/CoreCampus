// Group 04 live API checks (Supertest + pg + Storage API): TC-30..TC-34 for the portals that upload files.
// One backend per portal per category block (the upload limiter, 40 requests / 15 min per process, is in memory), sessions reused across blocks.
import { describe, beforeAll, afterAll } from 'vitest';
import { ctxInit, startPortal, login, api, flushEnvRetries, makeFixture, dropFixture } from '../lib/g04.mjs';
import * as tc30 from '../lib/cases/tc30.mjs';
import * as tc31 from '../lib/cases/tc31.mjs';
import * as tc32 from '../lib/cases/tc32.mjs';
import * as tc33 from '../lib/cases/tc33.mjs';
import * as tc34 from '../lib/cases/tc34.mjs';
import * as tc37 from '../lib/cases/tc37.mjs';

const BLOCKS = [['TC-30', tc30], ['TC-31', tc31], ['TC-32', tc32], ['TC-33', tc33], ['TC-34', tc34], ['TC-37', tc37]];
const only = process.env.G04_ONLY?.split(',');
const sh = { A: {}, p: {}, T: {} };

beforeAll(async () => {
  sh.env = ctxInit(); sh.fx = await makeFixture(sh.env.pool);
  const a = (r) => sh.env.ctx.account(r); const pw = sh.env.ctx.sharedPassword;
  const who = { lec: a('LECTURER'), lab: a('LAB_TEACHER'), stu1: a('STUDENT'), lec2: { email: 'l.nabil@campuscore.test', password: pw }, lab2: { email: 'n.adel@campuscore.test', password: pw }, stu2: { email: 'student2@campuscore.test', password: pw }, stu3: { email: 'student3@campuscore.test', password: pw } };
  for (const [k, acct] of Object.entries(who)) sh.T[k] = (await login(sh.env.ctx, null, acct)).token;
}, 600000);
afterAll(async () => {
  flushEnvRetries('group04-uploads');
  if (sh.fx) await dropFixture(sh.env.pool, sh.fx, sh.env.cfg);
  await sh.env.pool?.end();
}, 300000);

for (const [name, mod] of BLOCKS) {
  if (only && !only.includes(name)) continue;
  describe(name, () => {
    beforeAll(async () => {
      for (const c of ['LEC', 'LAB', 'STU']) { sh.p[c] = await startPortal(c, { cfg: sh.env.cfg, label: `${name.toLowerCase()}-${c}` }); sh.A[c] = api(sh.p[c].be); }
    }, 300000);
    afterAll(async () => { for (const c of ['LEC', 'LAB', 'STU']) await sh.p[c]?.stop(); }, 120000);
    mod.register(sh);
  });
}
