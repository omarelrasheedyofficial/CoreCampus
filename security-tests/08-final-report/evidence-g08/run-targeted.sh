#!/bin/bash
# Targeted retests (sequential, locked). Args: pairs GROUP=ID1,ID2 ...
cd /d/LLMs_system/security-tests
LOCK=08-final-report/evidence-g08/runner.lock
if [ -e "$LOCK" ]; then echo "LOCKED by $(cat $LOCK)"; exit 3; fi
echo "$$ $(date -u +%FT%TZ)" > "$LOCK"; trap 'rm -f "$LOCK"' EXIT
export G07_PROJECT_ROOT="D:/CoreCampus-g07-candidate"
LOG=08-final-report/evidence-g08/${TARGET_LOG:-retest-targeted.log}; : > "$LOG"
for pair in "$@"; do g=${pair%%=*}; ids=${pair#*=}; dir=$(ls -d ${g}-*/ | head -1)
  node -e "import('./${dir}cleanup.mjs').then(m=>m.cleanup(new Date(Date.now()-6*3600e3).toISOString())).then(r=>console.log('cleanup ${g} ok')).catch(e=>console.log('cleanup ${g} ERR',e.message.slice(0,100)))" >> "$LOG" 2>&1
  echo "### GROUP $g --only $ids $(date -u +%FT%TZ)" >> "$LOG"
  node shared/reporting/run.mjs --group $g --only $ids 2>&1 | tail -25 | cut -c1-230 >> "$LOG"
done
echo DONE >> "$LOG"
