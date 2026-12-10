import fs from 'node:fs'; import path from 'node:path';
const arc = 'D:/LLMs_system/security-tests/08-final-report/archive/original-app-files-pre-fix';
const man = JSON.parse(fs.readFileSync(`${arc}/MANIFEST.json`, 'utf8').replace(/^\uFEFF/, ''));
let tot = [0, 0];
for (const { file } of man) {
  const o = fs.readFileSync(`${arc}/${file}`), n = fs.readFileSync(`D:/LLMs_system/${file}`);
  const lo = o.toString('utf8').split(/\r?\n/), ln = n.toString('utf8').split(/\r?\n/);
  const so = new Set(lo), sn = new Set(ln);
  const removed = lo.filter((l) => !sn.has(l)).length, added = ln.filter((l) => !so.has(l)).length; tot[0] += added; tot[1] += removed;
  const bom = (b) => (b[0] === 0xEF && b[1] === 0xBB ? 'BOM' : 'noBOM'), crlf = (b) => (b.includes('\r\n') ? 'CRLF' : 'LF');
  console.log(`${file.padEnd(66)} +${String(added).padStart(2)} -${String(removed).padStart(2)}  ${bom(o)}->${bom(n)} ${crlf(o.toString())}->${crlf(n.toString())}`);
}
console.log('total lines added/removed (set-diff):', tot.join(' / '));
