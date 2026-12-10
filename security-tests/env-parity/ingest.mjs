import fs from 'node:fs';
// minimal RFC4180 parser
function parse(t){const rows=[];let r=[],f='',q=false;for(let i=0;i<t.length;i++){const c=t[i];if(q){if(c=='"'){if(t[i+1]=='"'){f+='"';i++}else q=false}else f+=c}else if(c=='"')q=true;else if(c==','){r.push(f);f=''}else if(c=='\n'||c=='\r'){if(c=='\r'&&t[i+1]=='\n')i++;r.push(f);rows.push(r);r=[];f=''}else f+=c}if(f.length||r.length){r.push(f);rows.push(r)}return rows}
const rows=parse(fs.readFileSync('production-snapshot.csv','utf8').replace(/^\uFEFF/,''));
const head=rows.shift(); console.log('header:',head.join('|'),'rows:',rows.length);
const out={}; for(const [s,d] of rows){ try{ out[s]=JSON.parse(d)}catch(e){ console.log('unparseable section',s)} }
fs.writeFileSync('production-snapshot.json',JSON.stringify(out,null,2));
console.log(Object.entries(out).map(([k,v])=>`${k}=${Array.isArray(v)?v.length:1}`).join(' '));
// secret-like scan over everything
const txt=JSON.stringify(out); const pats={jwt:/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,sb_keys:/sb_(secret|publishable)_[A-Za-z0-9_-]{10,}/,pgurl:/postgres(ql)?:\/\/[^\s"']+:[^\s"'@]+@/,longhex:/\b[a-f0-9]{40,}\b/i,bearer:/Bearer\s+[A-Za-z0-9._-]{20,}/,password_assign:/password\s*[:=]\s*'[^']{6,}'/i,secret_assign:/(secret|api_?key|token)\s*[:=]\s*'[^']{8,}'/i};
for(const [n,re] of Object.entries(pats)) console.log('secret-scan',n, re.test(txt)?'HIT':'clean');
