// Group 03 preflight: structured diff production snapshot vs the CURRENT test project snapshot (read-only inputs, no DB access).
import fs from 'node:fs';
const P = JSON.parse(fs.readFileSync('production-snapshot.json', 'utf8'));
const T = JSON.parse(fs.readFileSync(process.argv[2] ?? 'test-project-snapshot-g03-before.json', 'utf8'));
const by = (a, f) => new Map(a.map((x) => [f(x), x]));
const sections = {
  columns: [(x) => `${x.table}.${x.column}`, (x) => ({ type: x.type, nullable: x.nullable, default: x.default, max_len: x.max_len })],
  constraints: [(x) => `${x.table}.${x.name}`, (x) => x.definition],
  indexes: [(x) => x.name, (x) => x.definition],
  functions: [(x) => x.name, (x) => x.definition],
  triggers: [(x) => `${x.schema}.${x.table}.${x.name}`, (x) => x.definition],
  views: [(x) => x.name, (x) => x.definition],
  relations: [(x) => `${x.schema}.${x.name}`, (x) => ({ kind: x.kind, rls: x.rls_enabled, acl: x.acl })],
  policies: [(x) => `${x.table ?? x.tablename}.${x.name ?? x.policyname}`, (x) => x],
};
const out = {};
for (const [name, [key, pick]] of Object.entries(sections)) {
  const p = by(P[name] ?? [], key); const t = by(T[name] ?? [], key);
  const norm = (v) => JSON.stringify(v).replace(/\r\n/g, ' ').replace(/\s+/g, ' ');
  out[name] = {
    prodOnly: [...p.keys()].filter((k) => !t.has(k)), testOnly: [...t.keys()].filter((k) => !p.has(k)),
    changed: [...p.keys()].filter((k) => t.has(k) && norm(pick(p.get(k))) !== norm(pick(t.get(k)))).map((k) => ({ key: k, prod: pick(p.get(k)), test: pick(t.get(k)) })),
  };
}
fs.writeFileSync('g03-drift.json', JSON.stringify(out, null, 2));
for (const [n, d] of Object.entries(out)) console.log(n, 'prodOnly', d.prodOnly.length, 'testOnly', d.testOnly.length, 'changed', d.changed.length);
