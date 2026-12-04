// Queue board: where every patient is right now (polling: see useQueue).
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext.jsx';
import { useQueue } from '../hooks/useQueue.js';
import { formatMinutes, formatTimeIST } from '../lib/dates.js';

const COLUMNS = [
  ['OPTOM', 'Optometrist'],
  ['DOCTOR', 'Doctor'],
  ['COUNSELOR', 'Counselor'],
  ['BILLING', 'Billing'],
  ['DONE', 'Done'],
];

export default function QueuePage() {
  const { data, error } = useQueue();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canOpen = user.role !== 'ADMIN'; // admin has no clinical access
  // Where a card leads: the optometrist works OPTOM patients, the doctor works
  // DOCTOR patients; everything else opens the Overview until that role's
  // console exists.
  const target = (stage, visitId) => {
    if (user.role === 'OPTOMETRIST' && stage === 'OPTOM') return `/visits/${visitId}/optometry`;
    if (user.role === 'DOCTOR' && stage === 'DOCTOR') return `/visits/${visitId}/doctor`;
    return `/visits/${visitId}/overview`;
  };

  return (
    <>
      <div className="page-head">
        <h1 className="page-title">Queue board</h1>
        <span className="muted" role="status">
          {error ? <span className="error-text">Refresh failed: {error}. Retrying…</span> : data ? `Today · updated ${formatTimeIST(data.generatedAt)} · refreshes every 5 s` : 'Loading…'}
        </span>
      </div>
      <div className="queue-board">
        {COLUMNS.map(([stage, label]) => {
          const items = data?.stages[stage] ?? [];
          return (
            <section key={stage} className="queue-col" aria-label={`${label} queue`}>
              <h2>
                {label} <span className="count">{items.length}</span>
              </h2>
              {items.length === 0 && <p className="muted small">No patients</p>}
              {items.map((v) => (
                <button
                  key={v.visitId}
                  type="button"
                  className="queue-card"
                  disabled={!canOpen}
                  onClick={() => navigate(target(stage, v.visitId))}
                >
                  <strong>{v.patientName}</strong>
                  <span>{v.uhid}</span>
                  <span>{v.doctorName}</span>
                  <span className={v.waitingMinutes >= 30 ? 'wait wait-long' : 'wait'}>
                    {stage === 'DONE' ? 'Done' : 'Waiting'} {formatMinutes(v.waitingMinutes)}
                  </span>
                </button>
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}
