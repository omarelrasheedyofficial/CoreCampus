const r=require('../08-final-report/results.json');
const run='RUN-20261204T114344Z-G01';const L=r.records.filter(x=>x.run_id===run);
for(const id of ['TC-11-API-01','TC-09-API-01'])console.log(id,L.find(x=>x.scenario_id===id)?.outcome,JSON.stringify(L.find(x=>x.scenario_id===id)?.observations??L.find(x=>x.scenario_id===id)?.actual).slice(0,300));
console.log(L.filter(x=>/^TC-11-/.test(x.scenario_id)).map(x=>x.scenario_id+':'+x.outcome).join(' '));
