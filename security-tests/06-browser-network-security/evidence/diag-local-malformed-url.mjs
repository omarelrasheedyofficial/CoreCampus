import { loadVerifiedTestConfig, testContext, start, raw } from '../06-browser-network-security/lib/g06.mjs';
const cfg = loadVerifiedTestConfig(); const p = await start('LEC', { cfg, label: 'dbg502' });
try { for (const u of ['/api/%E0%A4%A','/api/%zz','/%E0%A4%A']) { const r = await raw(p.url+u); console.log(u, r.status, r.headers['content-type'], r.text.slice(0,140).replace(/\s+/g,' ')); } } finally { await p.stop(); }
