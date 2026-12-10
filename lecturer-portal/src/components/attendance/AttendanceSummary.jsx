import { useState } from 'react';
import { CalendarCheck, TriangleAlert, Users } from 'lucide-react';
import { useStudentAttendance } from '../../hooks/useAttendance.js';
import { formatDate, formatPercent } from '../../utils/format.js';
import StatCard from '../StatCard.jsx';
import Alert from '../Alert.jsx';
import Loader from '../Loader.jsx';
import EmptyState from '../EmptyState.jsx';
import AttendanceProgress from './AttendanceProgress.jsx';
import { RECORD_LABELS } from './attendanceLabels.js';

function StudentDetail({ sectionId, studentId, minPercent }) {
  const { data, loading, error } = useStudentAttendance(sectionId, studentId);
  if (loading) return <Loader label="Loading student attendance…" />;
  if (error) return <Alert>{error}</Alert>;

  return (
    <section className="card form-card" aria-label={`Attendance of ${data.student.fullName}`}>
      <h3>
        {data.student.fullName} <span className="muted small">{data.student.universityId}</span>
      </h3>
      <AttendanceProgress
        label="Attendance"
        percent={data.attendancePercent}
        below={data.belowMinimum}
        minPercent={minPercent}
        detail={`${data.attendedSessions} attended · ${data.absentSessions} absent · ${data.eligibleSessions} counted sessions`}
      />
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Date</th>
              <th scope="col">Status</th>
              <th scope="col">Counts</th>
            </tr>
          </thead>
          <tbody>
            {data.sessions.length === 0 ? (
              <tr>
                <td colSpan={4} className="table-empty">
                  No sessions recorded for this student yet.
                </td>
              </tr>
            ) : (
              data.sessions.map((s) => (
                <tr key={s.sessionId} className={s.countsTowardStatistics ? undefined : 'row-muted'}>
                  <td data-label="#">{s.sessionNumber}</td>
                  <td data-label="Date">{formatDate(s.sessionDate)}</td>
                  <td data-label="Status">
                    <span className={`badge badge-${s.status}`}>{RECORD_LABELS[s.status]}</span>
                  </td>
                  <td data-label="Counts">
                    {s.countsTowardStatistics ? 'Yes' : <span className="muted">No ({s.sessionStatus})</span>}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Per-student attendance statistics of a section, including who is below the minimum requirement. */
export default function AttendanceSummary({ summary, sectionId }) {
  const [belowOnly, setBelowOnly] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  const students = belowOnly ? summary.students.filter((s) => s.belowMinimum) : summary.students;

  return (
    <>
      <section className="stat-grid" aria-label="Attendance summary">
        <StatCard icon={CalendarCheck} label="Counted sessions" value={summary.countedSessions} />
        <StatCard icon={Users} label="Section attendance" value={formatPercent(summary.overall.attendancePercent)} />
        <StatCard icon={TriangleAlert} label={`Below ${summary.minPercent}% minimum`} value={summary.belowMinimumCount} />
      </section>

      <p className="muted small" style={{ margin: '0.9rem 0' }}>
        Only finalized sessions dated today or earlier are counted. Drafts, cancelled and future sessions are ignored. A student is only
        measured against sessions that existed when they were enrolled.
      </p>

      <div className="toolbar">
        <label className="checkbox-inline">
          <input type="checkbox" checked={belowOnly} onChange={(e) => setBelowOnly(e.target.checked)} />
          Show only students below the minimum
        </label>
        <span className="muted small toolbar-count">
          {students.length} of {summary.students.length} students
        </span>
      </div>

      {summary.students.length === 0 ? (
        <EmptyState icon={Users} title="No students are enrolled in this section" />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Student</th>
                <th scope="col">University ID</th>
                <th scope="col">Attended / counted</th>
                <th scope="col">Attendance</th>
                <th scope="col">Absence</th>
                <th scope="col">Requirement</th>
              </tr>
            </thead>
            <tbody>
              {students.length === 0 ? (
                <tr>
                  <td colSpan={6} className="table-empty">
                    Nobody is below the minimum.
                  </td>
                </tr>
              ) : (
                students.map((s) => (
                  <tr key={s.studentId}>
                    <td data-label="Student">
                      <button
                        type="button"
                        className={`link-button ${selectedId === s.studentId ? 'is-selected' : ''}`}
                        onClick={() => setSelectedId(selectedId === s.studentId ? null : s.studentId)}
                        aria-expanded={selectedId === s.studentId}
                      >
                        {s.fullName}
                      </button>
                    </td>
                    <td data-label="University ID">{s.universityId}</td>
                    <td data-label="Attended / counted">
                      {s.attendedSessions} / {s.eligibleSessions}
                    </td>
                    <td data-label="Attendance">
                      <AttendanceProgress compact label={`Attendance of ${s.fullName}`} percent={s.attendancePercent} below={s.belowMinimum} minPercent={summary.minPercent} />
                    </td>
                    <td data-label="Absence">{formatPercent(s.absencePercent)}</td>
                    <td data-label="Requirement">
                      {s.eligibleSessions === 0 ? (
                        <span className="muted">N/A</span>
                      ) : s.belowMinimum ? (
                        <span className="badge badge-below">Below minimum</span>
                      ) : (
                        <span className="badge badge-ok">OK</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {selectedId !== null && (
        <div style={{ marginTop: '1.25rem' }}>
          <StudentDetail sectionId={sectionId} studentId={selectedId} minPercent={summary.minPercent} />
        </div>
      )}
    </>
  );
}
