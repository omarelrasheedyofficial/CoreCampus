import { ClipboardCheck } from 'lucide-react';
import { useMyAttendance } from '../hooks/useAttendance.js';
import PageHeader from '../components/PageHeader.jsx';
import Loader from '../components/Loader.jsx';
import Alert from '../components/Alert.jsx';
import EmptyState from '../components/EmptyState.jsx';
import { CourseAttendance, OverallAttendance } from '../components/attendance/AttendanceSummary.jsx';

export default function MyAttendance() {
  const { attendance, summary, loading, error, reload } = useMyAttendance();

  return (
    <>
      <PageHeader
        title="My Attendance"
        subtitle={
          attendance
            ? `Your lecture and lab attendance. At least ${attendance.minPercent}% is required.`
            : 'Your lecture and lab attendance.'
        }
        actions={
          <button type="button" className="button button-ghost button-small" onClick={reload} disabled={loading}>
            Refresh
          </button>
        }
      />

      {loading && <Loader label="Loading your attendance…" />}
      {error && <Alert>{error}</Alert>}

      {!loading && !error && attendance.courses.length === 0 && (
        <EmptyState icon={ClipboardCheck} title="No courses yet">
          Your attendance appears here once you are enrolled in a course.
        </EmptyState>
      )}

      {!loading && !error && attendance.courses.length > 0 && (
        <>
          <OverallAttendance summary={summary} courses={attendance.courses} />
          <p className="muted small" style={{ margin: '0.9rem 0 1.25rem' }}>
            Only sessions that your teacher has completed count. Percentage = sessions attended ÷ completed sessions. “Combined” adds lecture and
            lab sessions together.
          </p>
          <section className="attendance-courses" aria-label="Attendance by course">
            {attendance.courses.map((item) => (
              <CourseAttendance key={item.course.courseId} item={item} minPercent={attendance.minPercent} />
            ))}
          </section>
        </>
      )}
    </>
  );
}
