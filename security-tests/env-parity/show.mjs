import fs from 'node:fs';
const P=JSON.parse(fs.readFileSync('production-snapshot.json','utf8'));
console.log('FUNCTION KEYS', Object.keys(P.functions[0]));
for(const f of P.functions){console.log('\n=== FUNCTION',f.schema+'.'+f.name,'| secdef',f.security_definer,'| owner',f.owner,'| exec',JSON.stringify(f.execute_grants??f.acl??f.privileges));console.log(f.definition);}
console.log('\n=== TRIGGERS');for(const t of P.triggers)console.log(t.schema+'.'+t.table,t.name,'::',t.definition);
console.log('\n=== VIEW');for(const v of P.views)console.log(JSON.stringify(v,null,1));
console.log('\n=== STORAGE');console.log(JSON.stringify(P.storage_buckets));
console.log('\n=== relations acl for prod-only tables');for(const r of P.relations.filter(r=>['login_email_otp','profiles','session_activity'].includes(r.name)))console.log(JSON.stringify(r));
console.log('\n=== event triggers');console.log(JSON.stringify(P.event_triggers));
console.log('\n=== meta');console.log(JSON.stringify(P.meta));
