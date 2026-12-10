import { formatPercent } from '../../utils/format.js';

/**
 * Progress bar for an attendance percentage. `percent === null` means there is nothing to measure yet
 * (shown as "N/A", never as 0%). `below` is decided by the server; the thin marker shows the required minimum.
 */
export default function AttendanceProgress({ label, percent, detail, minPercent, below = false, compact = false }) {
  const hasValue = percent !== null && percent !== undefined;
  return (
    <div className="progress">
      <div className="progress-head" style={compact ? { justifyContent: 'flex-end' } : undefined}>
        {!compact && <span className="progress-label">{label}</span>}
        <span className={`progress-value ${below ? 'is-low' : ''}`}>{formatPercent(percent)}</span>
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={hasValue ? percent : undefined}
        aria-valuetext={hasValue ? `${percent} percent` : 'Not available yet'}
      >
        {hasValue && <div className={`progress-fill ${below ? 'is-low' : ''}`} style={{ width: `${Math.min(100, percent)}%` }} />}
        {typeof minPercent === 'number' && (
          <span className="progress-marker" style={{ left: `${minPercent}%` }} aria-hidden="true" title={`Minimum ${minPercent}%`} />
        )}
      </div>
      {detail && <span className="progress-detail">{detail}</span>}
    </div>
  );
}
