const r=require('../08-final-report/results.json');
const latest=r.records.filter(x=>x.run_id==='RUN-20261204T113934Z-G01');
for(const x of latest.filter(x=>['FAIL'].includes(x.outcome)))console.log(x.outcome,x.scenario_id,'|',String(x.observations||x.actual).slice(0,420).replace(/\s+/g,' '));


