import { useCourseAttendanceHistory } from '../../hooks/useAttendance.js';
import { formatDate } from '../../utils/format.js';
import Loader from '../Loader.jsx';
import Alert from '../Alert.jsx';
import DataTable from '../DataTable.jsx';
import { RECORD_LABELS } from './attendanceLabels.js';

const COLUMNS = [
  { key: 'sessionDate', header: 'Date', render: (h) => formatDate(h.sessionDate) },
  { key: 'type', header: 'Type', render: (h) => (h.type === 'lab' ? 'Lab' : 'Lecture') },
  { key: 'sessionNumber', header: 'Session' },
  {
    key: 'status',
    header: 'Status',
    render: (h) => <span className={`badge badge-${h.status}`}>{RECORD_LABELS[h.status]}</span>,
  },
];

/** Dates and results of every completed session of one course (loaded when the student opens it). */
export default function AttendanceHistory({ courseId }) {
  const { data, loading, error } = useCourseAttendanceHistory(courseId);

  if (loading) return <Loader label="Loading history…" />;
  if (error) return <Alert>{error}</Alert>;

  return (
    <DataTable
      columns={COLUMNS}
      rows={data.history}
      rowKey={(h) => h.sessionId}
      emptyMessage="No completed sessions yet. They appear here once your teacher finalizes attendance."
    />
  );
}
