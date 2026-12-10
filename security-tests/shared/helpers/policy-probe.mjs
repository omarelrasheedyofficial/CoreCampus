// Child-process probe: imports a portal's REAL backend validation module (read-only) and reports requiredPassword() verdicts.
// Run with a synthetic env supplied by the parent (no .env is read; cwd is the empty runtime dir).
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , validationPath, casesJson] = process.argv;
const mod = await import(pathToFileURL(path.resolve(validationPath)).href);
const cases = JSON.parse(casesJson);
const out = cases.map((c) => {
  const value = c.kind === 'undefined' ? undefined : c.kind === 'null' ? null : c.kind === 'number' ? 123456789012 : c.kind === 'array' ? ['Abcdefgh12'] : c.value;
  try { mod.requiredPassword(value); return { name: c.name, accepted: true }; } catch (e) { return { name: c.name, accepted: false, status: e.statusCode, message: e.message }; }
});
console.log(JSON.stringify(out));
process.exit(0);
