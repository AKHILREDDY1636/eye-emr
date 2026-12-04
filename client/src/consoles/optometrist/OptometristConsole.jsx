// ② Optometrist worklist: today's patients waiting for the optometrist, and
// those already sent to the doctor (still editable until the doctor signs).
// Same polling as the queue board.
import { useNavigate } from 'react-router';
import { useQueue } from '../../hooks/useQueue.js';
import { formatMinutes, formatTimeIST } from '../../lib/dates.js';

function Worklist({ title, hint, items, onOpen }) {
  return (
    <section className="card" aria-label={title}>
      <header className="card-head">
        <h2>
          {title} <span className="count">{items.length}</span>
        </h2>
        <span className="muted small">{hint}</span>
      </header>
      {items.length === 0 ? (
        <p className="muted">No patients</p>
      ) : (
        <ul className="worklist">
          {items.map((v) => (
            <li key={v.visitId}>
              <button type="button" onClick={() => onOpen(v.visitId)}>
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
  );
}

export default function OptometristConsole() {
  const { data, error } = useQueue();
  const navigate = useNavigate();
  const open = (visitId) => navigate(`/visits/${visitId}/optometry`);

  return (
    <>
      <div className="page-head">
        <h1 className="page-title">Optometrist</h1>
        <span className="muted" role="status">
          {error ? <span className="error-text">Refresh failed: {error}</span> : data ? `Today · updated ${formatTimeIST(data.generatedAt)}` : 'Loading…'}
        </span>
      </div>
      <Worklist title="Waiting for workup" hint="Oldest first" items={data?.stages.OPTOM ?? []} onOpen={open} />
      <Worklist title="Sent to doctor" hint="Still editable until the doctor signs" items={data?.stages.DOCTOR ?? []} onOpen={open} />
    </>
  );
}
