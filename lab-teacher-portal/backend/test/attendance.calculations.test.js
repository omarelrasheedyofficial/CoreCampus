import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildStats,
  combineStats,
  isBelowThreshold,
  isCountedSession,
  sessionRates,
  toPercent,
} from '../src/modules/attendance/attendance.calculations.js';

test('toPercent: one decimal, and null (N/A) when there is nothing to divide by', () => {
  assert.equal(toPercent(1, 3), 33.3);
  assert.equal(toPercent(2, 3), 66.7);
  assert.equal(toPercent(3, 3), 100);
  assert.equal(toPercent(0, 5), 0);
  assert.equal(toPercent(0, 0), null);
  assert.equal(toPercent(3, 0), null);
  assert.equal(toPercent(1, NaN), null);
});

test('buildStats: attendance % = present / eligible, absence % = absent / eligible', () => {
  assert.deepEqual(buildStats({ present: 7, absent: 3 }), {
    eligibleSessions: 10, attendedSessions: 7, absentSessions: 3, attendancePercent: 70, absencePercent: 30,
  });
  assert.deepEqual(buildStats({ present: 0, absent: 0 }), {
    eligibleSessions: 0, attendedSessions: 0, absentSessions: 0, attendancePercent: null, absencePercent: null,
  });
  assert.equal(buildStats().attendancePercent, null);
  assert.equal(buildStats({ present: 0, absent: 4 }).attendancePercent, 0, 'zero attendance is 0%, not N/A');
});

test('combineStats uses total attended / total eligible, NOT the average of the two percentages', () => {
  const lecture = buildStats({ present: 9, absent: 1 }); // 90%
  const lab = buildStats({ present: 1, absent: 1 });     // 50%
  const combined = combineStats(lecture, lab);
  assert.equal(combined.eligibleSessions, 12);
  assert.equal(combined.attendedSessions, 10);
  assert.equal(combined.attendancePercent, 83.3);        // 10/12; the average of 90 and 50 would be 70
  assert.notEqual(combined.attendancePercent, (lecture.attendancePercent + lab.attendancePercent) / 2);
});

test('combineStats copes with a missing lab, empty parts and no arguments', () => {
  const lecture = buildStats({ present: 3, absent: 1 });
  assert.equal(combineStats(lecture, buildStats()).attendancePercent, 75);
  assert.equal(combineStats(buildStats(), buildStats()).attendancePercent, null);
  assert.equal(combineStats().attendancePercent, null);
});

test('isBelowThreshold is exact at the boundary and never flags "no data"', () => {
  const at = (present, absent) => buildStats({ present, absent });
  assert.equal(isBelowThreshold(at(3, 1), 75), false, 'exactly 75% meets the requirement');
  assert.equal(isBelowThreshold(at(2, 1), 75), true, '66.7% is below');
  assert.equal(isBelowThreshold(at(74, 26), 75), true);
  assert.equal(isBelowThreshold(at(75, 25), 75), false);
  assert.equal(isBelowThreshold(at(0, 0), 75), false, 'N/A is not a warning');
  assert.equal(isBelowThreshold(at(0, 3), 0), false, 'a 0% requirement can never be missed');
  assert.equal(isBelowThreshold(at(1, 0), 100), false);
  assert.equal(isBelowThreshold(at(999, 1), 100), true, '99.9% still misses a 100% requirement (rounded display would say 99.9)');
  assert.equal(isBelowThreshold(at(7499, 2501), 75), true, '74.99% is below although a coarser display could round up');
  assert.equal(isBelowThreshold(null, 75), false);
});

test('isCountedSession: only finalized sessions dated today or earlier count', () => {
  const today = '2026-06-10';
  assert.equal(isCountedSession({ status: 'finalized', sessionDate: '2026-06-09' }, today), true);
  assert.equal(isCountedSession({ status: 'finalized', sessionDate: '2026-06-10' }, today), true);
  assert.equal(isCountedSession({ status: 'finalized', sessionDate: '2026-06-11' }, today), false, 'future');
  assert.equal(isCountedSession({ status: 'draft', sessionDate: '2026-06-01' }, today), false);
  assert.equal(isCountedSession({ status: 'cancelled', sessionDate: '2026-06-01' }, today), false);
});

test('sessionRates: share of the roster present / absent / unmarked', () => {
  assert.deepEqual(sessionRates({ present: 15, absent: 5, unmarked: 0 }), { rosterSize: 20, presentPercent: 75, absentPercent: 25 });
  assert.deepEqual(sessionRates({ present: 1, absent: 0, unmarked: 3 }), { rosterSize: 4, presentPercent: 25, absentPercent: 0 });
  assert.deepEqual(sessionRates({}), { rosterSize: 0, presentPercent: null, absentPercent: null });
});
