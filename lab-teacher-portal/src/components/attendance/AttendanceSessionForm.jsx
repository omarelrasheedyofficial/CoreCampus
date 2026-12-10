import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import Alert from '../Alert.jsx';

function todayLocal() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Creates a draft attendance session (date + session number) for the selected section. */
export default function AttendanceSessionForm({ nextSessionNumber, onCreate, creating, error }) {
  const [sessionDate, setSessionDate] = useState(todayLocal);
  const [sessionNumber, setSessionNumber] = useState(String(nextSessionNumber));
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    setSessionNumber(String(nextSessionNumber));
  }, [nextSessionNumber]);

  function handleSubmit(event) {
    event.preventDefault();
    const number = Number(sessionNumber);
    if (!sessionDate) return setLocalError('Choose the date of the session.');
    if (!Number.isInteger(number) || number < 1 || number > 200) {
      return setLocalError('Session number must be a whole number between 1 and 200.');
    }
    setLocalError('');
    onCreate({ sessionDate, sessionNumber: number });
  }

  return (
    <form className="card form-card" onSubmit={handleSubmit} noValidate>
      <h3>New attendance session</h3>
      {(localError || error) && <Alert>{localError || error}</Alert>}
      <div className="form-grid">
        <label className="field">
          Date
          <input type="date" value={sessionDate} onChange={(e) => setSessionDate(e.target.value)} required />
        </label>
        <label className="field">
          Session number
          <input
            type="number"
            min={1}
            max={200}
            step={1}
            inputMode="numeric"
            value={sessionNumber}
            onChange={(e) => setSessionNumber(e.target.value)}
            required
          />
        </label>
        <div className="field-actions">
          <button type="submit" className="button button-primary" disabled={creating}>
            <Plus size={16} aria-hidden="true" /> {creating ? 'Creating…' : 'Create session'}
          </button>
        </div>
      </div>
      <p className="muted small">
        The list of enrolled students is saved with the session. Students who enrol later are not part of it.
      </p>
    </form>
  );
}
