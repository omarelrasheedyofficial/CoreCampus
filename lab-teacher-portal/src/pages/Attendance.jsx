import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Ban, CheckCheck, ClipboardCheck, Lock, Pencil, Save, X } from 'lucide-react';
import { TEACHING } from '../config/teaching.js';
import { cancelSession, correctSession, createSession, finalizeSession, saveRecords } from '../api/attendanceApi.js';
import {
  useAttendanceSections,
  useSectionRoster,
  useSectionSummary,
  useSessionDetail,
  useSessions,
} from '../hooks/useAttendance.js';
import { formatDate, formatDateTime } from '../utils/format.js';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import Loader from '../components/Loader.jsx';
import Alert from '../components/Alert.jsx';
import EmptyState from '../components/EmptyState.jsx';
import AttendanceTable from '../components/attendance/AttendanceTable.jsx';
import AttendanceSessionForm from '../components/attendance/AttendanceSessionForm.jsx';
import AttendanceHistory from '../components/attendance/AttendanceHistory.jsx';
import AttendanceSummary from '../components/attendance/AttendanceSummary.jsx';
import { SESSION_LABELS } from '../components/attendance/attendanceLabels.js';

const UNSAVED_MESSAGE = 'You have unsaved attendance changes. Leave without saving?';

/** One session: mark (draft), finalize, correct (finalized) or cancel. */
function SessionWorkspace({ sessionId, onClose, onChanged, onDirtyChange }) {
  const { data, loading, error, setData } = useSessionDetail(sessionId);
  const [marks, setMarks] = useState({});
  const [correcting, setCorrecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    if (data) setMarks(Object.fromEntries(data.records.map((r) => [r.studentId, r.status])));
  }, [data]);

  const records = data?.records ?? [];
  const session = data?.session;
  const changes = useMemo(
    () => records.filter((r) => marks[r.studentId] !== undefined && marks[r.studentId] !== r.status).map((r) => ({ studentId: r.studentId, status: marks[r.studentId] })),
    [records, marks],
  );
  const unmarked = records.filter((r) => (marks[r.studentId] ?? r.status) === 'unmarked').length;
  const dirty = changes.length > 0;

  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  if (loading) return <Loader label="Loading session…" />;
  if (error) return <Alert>{error}</Alert>;
  if (!session) return null;

  const isDraft = session.status === 'draft';
  const isFinalized = session.status === 'finalized';
  const editable = isDraft || (isFinalized && correcting);
  const label = `Session ${session.sessionNumber} · ${formatDate(session.sessionDate)}`;

  function setMark(studentId, status) {
    setNotice('');
    setMarks((current) => {
      // in a draft, pressing the active button again clears the mark; finalized records can only flip
      const next = isDraft && current[studentId] === status ? 'unmarked' : status;
      return { ...current, [studentId]: next };
    });
  }

  function markAllPresent() {
    const overwrites = records.filter((r) => marks[r.studentId] === 'absent').length;
    if (overwrites > 0 && !window.confirm(`Mark all ${records.length} students as present? ${overwrites} student${overwrites === 1 ? '' : 's'} currently marked absent will be changed.`)) {
      return;
    }
    setNotice('');
    setMarks(Object.fromEntries(records.map((r) => [r.studentId, 'present'])));
  }

  async function run(name, action, successText) {
    setBusy(name);
    setActionError('');
    setNotice('');
    try {
      const result = await action();
      if (result) setData(result);
      if (successText) setNotice(successText);
      onChanged();
      return true;
    } catch (err) {
      setActionError(err.message);
      return false;
    } finally {
      setBusy('');
    }
  }

  const saveDraft = () => run('save', () => saveRecords(sessionId, changes), 'Draft saved.');

  async function finalize() {
    if (unmarked > 0) return;
    const present = records.filter((r) => marks[r.studentId] === 'present').length;
    const absent = records.length - present;
    if (!window.confirm(`Finalize ${label}?\n\n${present} present, ${absent} absent.\nAfter finalizing, attendance can only be changed through an audited correction.`)) return;
    await run('finalize', async () => {
      if (dirty) await saveRecords(sessionId, changes);
      return finalizeSession(sessionId);
    }, 'Attendance finalized. It now counts toward the statistics.');
  }

  async function submitCorrection() {
    if (reason.trim().length < 5) return setActionError('Enter a reason of at least 5 characters for the correction.');
    if (!dirty) return setActionError('Change at least one student before saving a correction.');
    if (!window.confirm(`Save a correction for ${changes.length} student${changes.length === 1 ? '' : 's'}?\n\nThis is recorded in the audit log together with your reason.`)) return;
    const ok = await run('correct', () => correctSession(sessionId, reason.trim(), changes), 'Correction saved and recorded in the audit log.');
    if (ok) {
      setCorrecting(false);
      setReason('');
    }
  }

  function startCorrecting() {
    setActionError('');
    setCorrecting(true);
  }

  function stopCorrecting() {
    if (dirty && !window.confirm('Discard your uncorrected changes?')) return;
    setMarks(Object.fromEntries(records.map((r) => [r.studentId, r.status])));
    setCorrecting(false);
    setReason('');
    setActionError('');
  }

  async function cancel() {
    const text = window.prompt(
      `Cancel ${label}?\n\nIt will no longer count toward attendance statistics and cannot be edited again. Optionally enter a reason, then press OK.`,
      '',
    );
    if (text === null) return;
    await run('cancel', () => cancelSession(sessionId, text.trim() || undefined), 'Session cancelled.');
  }

  return (
    <section className="card form-card" aria-label={label}>
      <div className="section-header">
        <h2>
          {label} <span className={`badge badge-${session.status}`}>{SESSION_LABELS[session.status]}</span>
        </h2>
        <button type="button" className="link-button" onClick={onClose}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to sessions
        </button>
      </div>

      {notice && <Alert variant="success">{notice}</Alert>}
      {actionError && <Alert>{actionError}</Alert>}
      {session.status === 'cancelled' && <Alert variant="info">This session was cancelled. It does not count toward attendance statistics.</Alert>}
      {isFinalized && !correcting && (
        <Alert variant="info">
          Finalized {session.finalizedAt ? formatDateTime(session.finalizedAt) : ''}. To change a mark, use “Correct attendance”: you must give a reason, and the change is audited.
        </Alert>
      )}

      <div className="attendance-actions">
        {isDraft && (
          <>
            <button type="button" className="button button-ghost" onClick={markAllPresent} disabled={Boolean(busy) || records.length === 0}>
              <CheckCheck size={16} aria-hidden="true" /> Mark all present
            </button>
            <button type="button" className="button button-ghost" onClick={saveDraft} disabled={Boolean(busy) || !dirty}>
              <Save size={16} aria-hidden="true" /> {busy === 'save' ? 'Saving…' : 'Save draft'}
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={finalize}
              disabled={Boolean(busy) || unmarked > 0 || records.length === 0}
              title={unmarked > 0 ? `${unmarked} student${unmarked === 1 ? ' is' : 's are'} still unmarked` : undefined}
            >
              <Lock size={16} aria-hidden="true" /> {busy === 'finalize' ? 'Finalizing…' : 'Finalize'}
            </button>
          </>
        )}
        {isFinalized && !correcting && (
          <button type="button" className="button button-ghost" onClick={startCorrecting} disabled={Boolean(busy)}>
            <Pencil size={16} aria-hidden="true" /> Correct attendance
          </button>
        )}
        {isFinalized && correcting && (
          <button type="button" className="button button-ghost" onClick={stopCorrecting} disabled={Boolean(busy)}>
            <X size={16} aria-hidden="true" /> Stop correcting
          </button>
        )}
        <span className="spacer" />
        {session.status !== 'cancelled' && (
          <button type="button" className="button button-ghost" onClick={cancel} disabled={Boolean(busy)}>
            <Ban size={16} aria-hidden="true" /> Cancel session
          </button>
        )}
      </div>
      {isDraft && unmarked > 0 && (
        <p className="muted small">
          {unmarked} student{unmarked === 1 ? ' is' : 's are'} still unmarked. Mark everyone before finalizing{dirty ? ' (unsaved changes are saved when you finalize)' : ''}.
        </p>
      )}

      {isFinalized && correcting && (
        <div className="stack">
          <label className="field">
            Reason for the correction
            <textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: medical certificate received" />
          </label>
          <div className="form-actions">
            <button type="button" className="button button-primary" onClick={submitCorrection} disabled={Boolean(busy) || !dirty}>
              {busy === 'correct' ? 'Saving…' : `Save correction${dirty ? ` (${changes.length})` : ''}`}
            </button>
          </div>
        </div>
      )}

      <AttendanceTable records={records} marks={marks} editable={editable} disabled={Boolean(busy)} onChange={setMark} />

      {data.corrections.length > 0 && (
        <div>
          <h3>Corrections</h3>
          <ul className="correction-list">
            {data.corrections.map((c) => (
              <li key={c.correctionId}>
                <strong>{formatDateTime(c.correctedAt)}</strong>
                {c.correctedBy ? ` · ${c.correctedBy}` : ''}
                <div className="pre-wrap">“{c.reason}”</div>
                <div className="muted small">
                  {c.changes.map((ch) => `${ch.fullName ?? `Student ${ch.studentId}`}: ${ch.from} → ${ch.to}`).join('; ')}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function sectionLabel(s) {
  return `${s.course.code} · ${s.course.title} — ${TEACHING.sectionLabel} ${s.name} (${s.semester.name})`;
}

export default function Attendance() {
  const sections = useAttendanceSections();
  const [sectionId, setSectionId] = useState(null);
  const [tab, setTab] = useState('sessions');
  const [openSessionId, setOpenSessionId] = useState(null);
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);
  const dirtyRef = useRef(false);

  const list = sections.data ?? [];
  useEffect(() => {
    if (sectionId === null && list.length > 0) setSectionId(list[0].sectionId);
  }, [list, sectionId]);

  const section = list.find((s) => s.sectionId === sectionId) ?? null;
  const roster = useSectionRoster(sectionId);
  const sessions = useSessions(sectionId);
  const summary = useSectionSummary(tab === 'statistics' ? sectionId : null);

  const onDirtyChange = useCallback((dirty) => {
    dirtyRef.current = dirty;
  }, []);
  const leaveOk = () => !dirtyRef.current || window.confirm(UNSAVED_MESSAGE);

  const refreshLists = useCallback(() => {
    sessions.reload({ silent: true });
    roster.reload({ silent: true });
    sections.reload({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions.reload, roster.reload, sections.reload]);

  function chooseSection(value) {
    if (!leaveOk()) return;
    setSectionId(Number(value));
    setOpenSessionId(null);
    setCreateError('');
  }

  function openSession(id) {
    if (id !== openSessionId && !leaveOk()) return;
    setOpenSessionId(id);
  }

  function closeSession() {
    if (!leaveOk()) return;
    setOpenSessionId(null);
  }

  function changeTab(next) {
    if (next !== tab && !leaveOk()) return;
    setTab(next);
    if (next !== 'sessions') setOpenSessionId(null);
  }

  async function handleCreate({ sessionDate, sessionNumber }) {
    if (!leaveOk()) return;
    setCreating(true);
    setCreateError('');
    try {
      const created = await createSession({ sectionId, sessionDate, sessionNumber });
      refreshLists();
      setOpenSessionId(created.sessionId);
    } catch (err) {
      setCreateError(err.message);
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <PageHeader title="Attendance" subtitle={`Take and review attendance for your ${TEACHING.kind} sections.`} />

      {sections.loading && <Loader label="Loading your sections…" />}
      {sections.error && <Alert>{sections.error}</Alert>}

      {!sections.loading && !sections.error && list.length === 0 && (
        <EmptyState icon={ClipboardCheck} title={`No ${TEACHING.kind} sections assigned`}>
          Attendance can be taken once an administrator assigns a {TEACHING.kind} section to you.
        </EmptyState>
      )}

      {section && (
        <>
          <div className="attendance-picker">
            <label className="field">
              {TEACHING.sectionLabel} section
              <select className="select" value={sectionId} onChange={(e) => chooseSection(e.target.value)}>
                {list.map((s) => (
                  <option key={s.sectionId} value={s.sectionId}>
                    {sectionLabel(s)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <section className="stat-grid" aria-label="Section overview">
            <StatCard icon={ClipboardCheck} label="Enrolled students" value={section.studentCount} />
            <StatCard icon={Lock} label="Finalized sessions" value={section.finalizedSessions} />
            <StatCard icon={Pencil} label="Draft sessions" value={section.draftSessions} />
          </section>

          <nav className="tabs section" aria-label="Attendance views" style={{ marginBottom: '1.25rem' }}>
            <button type="button" className={`tab tab-button ${tab === 'sessions' ? 'active' : ''}`} onClick={() => changeTab('sessions')}>
              Sessions
            </button>
            <button type="button" className={`tab tab-button ${tab === 'statistics' ? 'active' : ''}`} onClick={() => changeTab('statistics')}>
              Statistics
            </button>
          </nav>

          {tab === 'sessions' && (
            <>
              {openSessionId === null && (
                <AttendanceSessionForm
                  nextSessionNumber={roster.data?.nextSessionNumber ?? 1}
                  onCreate={handleCreate}
                  creating={creating}
                  error={createError}
                />
              )}

              {openSessionId !== null && (
                <SessionWorkspace
                  key={openSessionId}
                  sessionId={openSessionId}
                  onClose={closeSession}
                  onChanged={refreshLists}
                  onDirtyChange={onDirtyChange}
                />
              )}

              {openSessionId === null && (
                <section className="section">
                  <div className="section-header">
                    <h2>Previous sessions</h2>
                  </div>
                  {sessions.loading && <Loader label="Loading sessions…" />}
                  {sessions.error && <Alert>{sessions.error}</Alert>}
                  {!sessions.loading && !sessions.error && (
                    <AttendanceHistory sessions={sessions.data ?? []} selectedId={openSessionId} onOpen={openSession} />
                  )}
                </section>
              )}
            </>
          )}

          {tab === 'statistics' && (
            <>
              {summary.loading && <Loader label="Calculating statistics…" />}
              {summary.error && <Alert>{summary.error}</Alert>}
              {summary.data && <AttendanceSummary key={sectionId} summary={summary.data} sectionId={sectionId} />}
            </>
          )}
        </>
      )}
    </>
  );
}
