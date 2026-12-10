const o='https://campuscore-admin-production.up.railway.app';
for (const p of ['/api/%E0%A4%A','/api/%zz','/%E0%A4%A','/api/ok%20x','/api/%C0%AF']) {
  const r=await fetch(o+p,{redirect:'manual',headers:{'user-agent':'campuscore-security-verification/1.0 (read-only)'}}); const t=await r.text();
  const h={};r.headers.forEach((v,k)=>{if(/^(server|content-type|x-railway|via|cache-control|x-powered-by|content-length)/i.test(k))h[k]=v});
  console.log(p,r.status,JSON.stringify(h),t.slice(0,160).replace(/\s+/g,' '));
}
