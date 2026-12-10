import DataTable from '../DataTable.jsx';
import { formatDate, formatPercent } from '../../utils/format.js';
import { SESSION_LABELS } from './attendanceLabels.js';

/** Previous attendance sessions of a section, newest first, with the share of students present / absent. */
export default function AttendanceHistory({ sessions, selectedId, onOpen }) {
  const columns = [
    { key: 'sessionNumber', header: '#', render: (s) => <strong>{s.sessionNumber}</strong> },
    { key: 'sessionDate', header: 'Date', render: (s) => formatDate(s.sessionDate) },
    {
      key: 'status',
      header: 'Status',
      render: (s) => <span className={`badge badge-${s.status}`}>{SESSION_LABELS[s.status]}</span>,
    },
    { key: 'presentPercent', header: 'Present', render: (s) => `${formatPercent(s.presentPercent)} (${s.presentCount})` },
    { key: 'absentPercent', header: 'Absent', render: (s) => `${formatPercent(s.absentPercent)} (${s.absentCount})` },
    {
      key: 'unmarkedCount',
      header: 'Unmarked',
      render: (s) => (s.status === 'draft' ? s.unmarkedCount : '—'),
    },
    {
      key: 'open',
      header: '',
      render: (s) => (
        <button type="button" className="link-button" onClick={() => onOpen(s.sessionId)} aria-current={selectedId === s.sessionId}>
          {selectedId === s.sessionId ? 'Open' : s.status === 'draft' ? 'Mark attendance' : 'View'}
        </button>
      ),
    },
  ];

  return (
    <DataTable
      columns={columns}
      rows={sessions}
      rowKey={(s) => s.sessionId}
      emptyMessage="No attendance sessions yet. Create the first one above."
    />
  );
}
