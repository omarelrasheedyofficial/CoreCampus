import fs from 'node:fs';
const P=JSON.parse(fs.readFileSync('production-snapshot.json','utf8')), T=JSON.parse(fs.readFileSync('test-project-snapshot.json','utf8'));
const keyed=(a,f)=>new Map(a.map(x=>[f(x),x]));
function diff(name,key,pick){const p=keyed(P[name],key),t=keyed(T[name],key);const onlyP=[...p.keys()].filter(k=>!t.has(k)),onlyT=[...t.keys()].filter(k=>!p.has(k));const chg=[...p.keys()].filter(k=>t.has(k)&&JSON.stringify(pick(p.get(k)))!==JSON.stringify(pick(t.get(k))));console.log(`\n## ${name}: prod-only=${onlyP.length} test-only=${onlyT.length} changed=${chg.length}`);for(const k of onlyP)console.log('  PROD-ONLY',k);for(const k of onlyT)console.log('  TEST-ONLY',k);for(const k of chg)console.log('  CHANGED  ',k,'\n    prod:',JSON.stringify(pick(p.get(k))).slice(0,300),'\n    test:',JSON.stringify(pick(t.get(k))).slice(0,300));}
diff('extensions',x=>x.name,x=>x.version);
diff('relations',x=>`${x.schema}.${x.name}`,x=>({kind:x.kind,rls:x.rls_enabled,forced:x.rls_forced,acl:x.acl}));
diff('columns',x=>`${x.table}.${x.column}`,x=>[x.type,x.nullable,x.default,x.max_len]);
diff('constraints',x=>`${x.table}.${x.name}`,x=>x.definition);
diff('indexes',x=>x.name,x=>x.definition);
diff('triggers',x=>`${x.schema}.${x.table}.${x.name}`,x=>x.definition);
diff('event_triggers',x=>x.name,x=>x.function);
diff('views',x=>x.name,x=>x.definition);
diff('storage_buckets',x=>x.id,x=>({public:x.public,limit:x.file_size_limit,mime:x.allowed_mime_types}));
diff('roles',x=>x.name,x=>({s:x.superuser,l:x.can_login,b:x.bypass_rls,c:x.config}));
diff('default_privileges',x=>`${x.for_role}.${x.schema}.${x.object_type}`,x=>x.acl);
diff('schema_privileges',x=>x.schema,x=>x.acl);
diff('db_settings',x=>x.name,x=>x.value);
diff('managed_schema_functions',x=>`${x.schema}.${x.name}`,x=>[x.owner,x.security_definer]);
console.log('\n## policies prod:',P.policies.length,'test:',T.policies.length);
