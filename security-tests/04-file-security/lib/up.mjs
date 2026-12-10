// Upload test helpers shared by the Group 04 case modules.
import { makePdf, matState, subState, sha } from './g04.mjs';

export const bin = (res, cb) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); };
export const KIND = { LEC: 'lecture', LAB: 'lab' };
export const isTeacher = (code) => code !== 'STU';

/** Builds the real upload request for the portal: teachers POST a material to a section, a student PUTs a submission to an assignment. */
export function sendUpload(sh, code, token, id, o = {}) {
  const { title = 'G04 file', filename = 'doc.pdf', content = makePdf(), contentType = 'application/pdf', field = 'file', noFile = false, extra = [] } = o;
  const A = sh.A[code];
  if (o.raw) { const u = code === 'STU' ? `/api/assignments/${id}/submission` : `/api/${code === 'LEC' ? 'lecture-sections' : 'lab-sections'}/${id}/materials`; return A(code === 'STU' ? 'put' : 'post', u, token).set('Content-Type', o.raw.type).send(o.raw.body); }
  let r = code === 'STU' ? A('put', `/api/assignments/${id}/submission`, token) : A('post', `/api/${code === 'LEC' ? 'lecture-sections' : 'lab-sections'}/${id}/materials`, token);
  if (code !== 'STU' && title !== null) r = r.field('title', title);
  if (!noFile) r = r.attach(field, content, { filename, contentType });
  for (const e of extra) r = r.attach('file', e.content, { filename: e.filename, contentType: e.contentType });
  return r;
}
/** Where the upload lands: the fixture section for teachers; a fresh assignment for students (so each case starts from a clean prefix). */
export async function targetFor(sh, code, addAssignment) {
  if (code === 'LEC') return { id: sh.fx.c1.ls };
  if (code === 'LAB') return { id: sh.fx.c1.bs };
  return { id: await addAssignment(sh.env.pool, sh.fx, 'lecture', `G04 ${code} ${Math.random().toString(36).slice(2, 7)}`) };
}
export const stateOf = (sh, code, id) => (code === 'STU' ? subState(sh.env, id) : matState(sh.env, KIND[code], id));
export const tokenOwner = (sh, code) => ({ LEC: sh.T.lec, LAB: sh.T.lab, STU: sh.T.stu1 }[code]);
export const prefixOf = (code, id, sh) => (code === 'LEC' ? `lecture-sections/${id}/` : code === 'LAB' ? `lab-sections/${id}/` : `assignment-${id}/student-${sh.fx.stu1.student_id}/`);
export const dtoOf = (res) => res.body?.material ?? res.body?.assignment?.submission ?? res.body?.assignment ?? null;
export { sha };

/** Runs rejection cases [{name, opts, statuses?}] against the real upload route; returns rows + problems + before/after state. */
import { runCases } from './g04.mjs';
export async function rejectBatch(sh, code, id, token, list, statuses = [400]) {
  const before = await stateOf(sh, code, id);
  const { rows, problems } = await runCases(list.map((c) => ({ name: c.name, statuses: c.statuses, run: () => sendUpload(sh, code, token, id, c.opts) })), { statuses });
  const after = await stateOf(sh, code, id);
  return { rows, problems, before, after, unchanged: before.sig === after.sig };
}
