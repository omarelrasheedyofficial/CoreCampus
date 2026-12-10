#!/bin/bash
# Sequential regression of groups 02,03,04,06 against fix/release-reconcile-g01-g07 with a lock so two runners can never overlap.
cd /d/LLMs_system/security-tests
LOCK=08-final-report/evidence-g08/runner.lock
if [ -e "$LOCK" ]; then echo "LOCKED by $(cat $LOCK)"; exit 3; fi
echo "$$ $(date -u +%FT%TZ)" > "$LOCK"; trap 'rm -f "$LOCK"' EXIT
export G07_PROJECT_ROOT="D:/CoreCampus-g07-candidate"
LOG=08-final-report/evidence-g08/regression-reconcile-branch-run3.log; : > "$LOG"
for g in 02 03 04 06; do
  dir=$(ls -d ${g}-*/ | head -1)
  node -e "import('./${dir}cleanup.mjs').then(m=>m.cleanup(new Date(Date.now()-6*3600e3).toISOString())).then(r=>console.log('cleanup ${g}',JSON.stringify(r).slice(0,120))).catch(e=>console.log('cleanup ${g} ERR',e.message.slice(0,100)))" >> "$LOG" 2>&1
  echo "### GROUP $g $(date -u +%FT%TZ)" >> "$LOG"
  node shared/reporting/run.mjs --group $g 2>&1 | tail -40 | cut -c1-230 >> "$LOG"
done
node -e "import('./05-database-security/cleanup.mjs').catch(()=>{})" > /dev/null 2>&1
echo DONE >> "$LOG"
