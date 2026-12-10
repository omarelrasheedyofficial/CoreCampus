import { RECORD_LABELS } from './attendanceLabels.js';

function StatusToggle({ name, value, disabled, onChange }) {
  return (
    <div className="attendance-toggle" role="group" aria-label={`Attendance of ${name}`}>
      <button
        type="button"
        className="is-present"
        aria-pressed={value === 'present'}
        disabled={disabled}
        onClick={() => onChange('present')}
      >
        Present
      </button>
      <button
        type="button"
        className="is-absent"
        aria-pressed={value === 'absent'}
        disabled={disabled}
        onClick={() => onChange('absent')}
      >
        Absent
      </button>
    </div>
  );
}

/**
 * The roster of one session. `marks` holds the statuses currently on screen (possibly edited);
 * `records` are the saved ones, so edited rows can be highlighted.
 */
export default function AttendanceTable({ records, marks, editable, disabled = false, onChange }) {
  const current = (r) => marks[r.studentId] ?? r.status;
  const counts = { present: 0, absent: 0, unmarked: 0 };
  for (const r of records) counts[current(r)] += 1;

  return (
    <>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Student</th>
              <th scope="col">University ID</th>
              <th scope="col">Attendance</th>
            </tr>
          </thead>
          <tbody>
            {records.length === 0 ? (
              <tr>
                <td colSpan={3} className="table-empty">
                  This session has no students.
                </td>
              </tr>
            ) : (
              records.map((r) => (
                <tr key={r.studentId} className={current(r) !== r.status ? 'row-changed' : undefined}>
                  <td data-label="Student">
                    <strong>{r.fullName}</strong>
                    {!r.stillEnrolled && <div className="muted small">No longer enrolled in this section</div>}
                  </td>
                  <td data-label="University ID">{r.universityId}</td>
                  <td data-label="Attendance">
                    {editable ? (
                      <StatusToggle name={r.fullName} value={current(r)} disabled={disabled} onChange={(status) => onChange(r.studentId, status)} />
                    ) : (
                      <span className={`badge badge-${current(r)}`}>{RECORD_LABELS[current(r)]}</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="attendance-counts" aria-live="polite">
        <span>
          <span className="badge badge-present">Present</span> {counts.present}
        </span>
        <span>
          <span className="badge badge-absent">Absent</span> {counts.absent}
        </span>
        <span>
          <span className="badge badge-unmarked">Unmarked</span> {counts.unmarked}
        </span>
      </p>
    </>
  );
}
