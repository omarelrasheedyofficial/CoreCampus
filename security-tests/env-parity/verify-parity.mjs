import fs from 'node:fs';
const P=JSON.parse(fs.readFileSync('production-snapshot.json','utf8')), T=JSON.parse(fs.readFileSync('test-project-snapshot-after-parity.json','utf8'));
let bad=0; const ok=(n,c,d='')=>{console.log((c?'MATCH   ':'MISMATCH'),n,c?'':d); if(!c)bad++;};
const by=(a,k)=>new Map(a.map(x=>[k(x),x]));
const pf=by(P.functions,f=>f.name),tf=by(T.functions,f=>f.name);
for(const [n,f] of pf){const t=tf.get(n); if(!t){ok('function '+n,false,'missing');continue;}
  ok(`function ${n} definition`,f.definition.trim()===t.definition.trim());
  ok(`function ${n} secdef/owner/config/volatility`,JSON.stringify([f.security_definer,f.owner,f.config,f.volatility,f.returns,f.args])===JSON.stringify([t.security_definer,t.owner,t.config,t.volatility,t.returns,t.args]));
  ok(`function ${n} execute anon/auth/service`,JSON.stringify([f.anon_can_execute,f.authenticated_can_execute,f.service_role_can_execute])===JSON.stringify([t.anon_can_execute,t.authenticated_can_execute,t.service_role_can_execute]),JSON.stringify([f.anon_can_execute,f.authenticated_can_execute,f.service_role_can_execute])+' vs '+JSON.stringify([t.anon_can_execute,t.authenticated_can_execute,t.service_role_can_execute]));
  ok(`function ${n} acl`,f.acl===t.acl,f.acl+' vs '+t.acl);}
const pr=by(P.relations,r=>r.name),tr=by(T.relations,r=>r.name);
for(const [n,r] of pr){const t=tr.get(n); ok(`relation ${n} kind/rls/acl`,!!t&&r.kind===t.kind&&r.rls_enabled===t.rls_enabled&&r.rls_forced===t.rls_forced&&r.acl===t.acl,t?`${r.acl} vs ${t.acl}`:'missing');}
for(const t of ['session_activity','login_email_otp']){
  const k=a=>JSON.stringify(a.filter(c=>c.table===t).map(c=>[c.column,c.type,c.default,c.nullable]));
  ok(`columns ${t}`,k(P.columns)===k(T.columns));
  const kc=a=>JSON.stringify(a.filter(c=>c.table===t).map(c=>[c.name,c.definition]).sort());
  ok(`constraints ${t}`,kc(P.constraints)===kc(T.constraints));}
const ki=a=>JSON.stringify(a.filter(i=>/session_activity|login_email/.test(i.name)).map(i=>i.definition).sort());
ok('indexes (new tables)',ki(P.indexes)===ki(T.indexes));
const kt=a=>JSON.stringify(a.filter(t=>t.schema==='public').map(t=>t.definition));
ok('public triggers',kt(P.triggers)===kt(T.triggers));
ok('view profiles definition',P.views[0].definition.trim()===T.views[0].definition.trim());
ok('event triggers',JSON.stringify(P.event_triggers)===JSON.stringify(T.event_triggers));
ok('policies both zero',P.policies.length===0&&T.policies.length===0);
ok('storage buckets',JSON.stringify(P.storage_buckets.map(b=>[b.id,b.public,b.file_size_limit,b.allowed_mime_types]))===JSON.stringify(T.storage_buckets.map(b=>[b.id,b.public,b.file_size_limit,b.allowed_mime_types])));
console.log('\nrelations only in test:',[...tr.keys()].filter(k=>!pr.has(k)));
console.log('mismatches:',bad);
