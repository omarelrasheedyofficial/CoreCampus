import { useState } from 'react';
import { CalendarCheck, CircleCheck, CircleX, ListChecks, TriangleAlert } from 'lucide-react';
import { formatPercent } from '../../utils/format.js';
import StatCard from '../StatCard.jsx';
import Alert from '../Alert.jsx';
import AttendanceProgress from './AttendanceProgress.jsx';
import AttendanceHistory from './AttendanceHistory.jsx';

/** Overall numbers across all courses, with a warning when the requirement is missed somewhere. */
export function OverallAttendance({ summary, courses }) {
  const warned = courses.filter((c) => c.combined.belowMinimum || c.lecture.belowMinimum || c.lab.belowMinimum);
  const combined = summary.combined;

  return (
    <>
      {warned.length > 0 && (
        <Alert variant="warning">
          <TriangleAlert size={16} aria-hidden="true" /> Your attendance is below the required {summary.minPercent}% in:{' '}
          <strong>{warned.map((c) => c.course.code).join(', ')}</strong>. Please speak to your teacher.
        </Alert>
      )}
      <section className="stat-grid" aria-label="Overall attendance">
        <StatCard icon={CalendarCheck} label="Overall attendance" value={formatPercent(combined.attendancePercent)} />
        <StatCard icon={ListChecks} label="Completed sessions" value={combined.eligibleSessions} />
        <StatCard icon={CircleCheck} label="Sessions attended" value={combined.attendedSessions} />
        <StatCard icon={CircleX} label="Sessions absent" value={combined.absentSessions} />
      </section>
    </>
  );
}

function detailText(stats) {
  return stats.eligibleSessions === 0
    ? 'No completed sessions yet'
    : `${stats.attendedSessions} attended · ${stats.absentSessions} absent · ${stats.eligibleSessions} completed`;
}

/** One course: lecture, lab and combined attendance with progress bars, plus the session history on demand. */
export function CourseAttendance({ item, minPercent }) {
  const [showHistory, setShowHistory] = useState(false);
  const { course, lecture, lab, combined, hasLab } = item;
  const warning = combined.belowMinimum || lecture.belowMinimum || lab.belowMinimum;
  const belowIn = [lecture.belowMinimum && 'lecture', lab.belowMinimum && 'lab', combined.belowMinimum && 'overall'].filter(Boolean);

  return (
    <article className={`card attendance-course ${warning ? 'is-warning' : ''}`}>
      <div className="attendance-course-head">
        <div>
          <span className="course-code">{course.code}</span>
          <h3 style={{ marginTop: '0.4rem' }}>{course.title}</h3>
          <p className="muted small">{course.semester}</p>
        </div>
        {warning && <span className="badge badge-below">Below {minPercent}%</span>}
      </div>

      {warning && (
        <Alert variant="warning">
          Below the required {minPercent}% ({belowIn.join(', ')}).
        </Alert>
      )}

      <AttendanceProgress label="Lecture" percent={lecture.attendancePercent} below={lecture.belowMinimum} minPercent={minPercent} detail={detailText(lecture)} />
      {hasLab ? (
        <AttendanceProgress label="Lab" percent={lab.attendancePercent} below={lab.belowMinimum} minPercent={minPercent} detail={detailText(lab)} />
      ) : (
        <p className="muted small">No lab section for this course.</p>
      )}
      <AttendanceProgress label="Combined" percent={combined.attendancePercent} below={combined.belowMinimum} minPercent={minPercent} detail={detailText(combined)} />

      <div>
        <button type="button" className="button button-ghost button-small" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory}>
          {showHistory ? 'Hide history' : 'View history'}
        </button>
      </div>
      {showHistory && <AttendanceHistory courseId={course.courseId} />}
    </article>
  );
}
