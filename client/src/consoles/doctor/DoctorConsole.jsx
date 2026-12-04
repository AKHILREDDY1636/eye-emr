// ③ Doctor worklist: today's patients the optometrist has sent (DOCTOR).
// Signing moves a patient to the counselor or billing, so they drop off here.
import { useNavigate } from 'react-router';
import { useQueue } from '../../hooks/useQueue.js';
import { formatMinutes, formatTimeIST } from '../../lib/dates.js';

export default function DoctorConsole() {
  const { data, error } = useQueue();
  const navigate = useNavigate();
  const items = data?.stages.DOCTOR ?? [];
  return (
    <>
      <div className="page-head">
        <h1 className="page-title">Doctor</h1>
        <span className="muted" role="status">
          {error ? <span className="error-text">Refresh failed: {error}</span> : data ? `Today · updated ${formatTimeIST(data.generatedAt)}` : 'Loading…'}
        </span>
      </div>
      <section className="card" aria-label="Waiting for the doctor">
        <header className="card-head">
          <h2>
            Waiting for the doctor <span className="count">{items.length}</span>
          </h2>
          <span className="muted small">Sent by the optometrist · oldest first</span>
        </header>
        {items.length === 0 ? (
          <p className="muted">No patients waiting</p>
        ) : (
          <ul className="worklist">
            {items.map((v) => (
              <li key={v.visitId}>
                <button type="button" onClick={() => navigate(`/visits/${v.visitId}/doctor`)}>
                  <strong>{v.patientName}</strong>
                  <span>{v.uhid}</span>
                  <span>{v.doctorName}</span>
                  <span className={v.waitingMinutes >= 30 ? 'wait wait-long' : 'wait'}>{formatMinutes(v.waitingMinutes)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
