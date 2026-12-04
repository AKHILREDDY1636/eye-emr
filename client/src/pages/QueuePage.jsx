// Queue board: where every patient is right now. Polls every 5 s while the
// tab is visible; each poll cancels the previous one, and polling stops
// when the page is hidden (no traffic from background tabs).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { formatMinutes, formatTimeIST } from '../lib/dates.js';

const POLL_MS = 5000;
const COLUMNS = [
  ['OPTOM', 'Optometrist'],
  ['DOCTOR', 'Doctor'],
  ['COUNSELOR', 'Counselor'],
  ['BILLING', 'Billing'],
  ['DONE', 'Done'],
];

function useQueue() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const timer = useRef(null);
  const ctrl = useRef(null);

  const stop = useCallback(() => {
    clearTimeout(timer.current);
    ctrl.current?.abort();
  }, []);

  const poll = useCallback(async () => {
    stop();
    ctrl.current = new AbortController();
    try {
      setData(await api('/api/queue', { signal: ctrl.current.signal }));
      setError('');
    } catch (err) {
      if (err.name === 'AbortError') return;
      setError(err.message);
    }
    if (document.visibilityState === 'visible') timer.current = setTimeout(poll, POLL_MS);
  }, [stop]);

  useEffect(() => {
    const onVisibility = () => (document.visibilityState === 'visible' ? poll() : stop());
    document.addEventListener('visibilitychange', onVisibility);
    poll();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [poll, stop]);

  return { data, error };
}

export default function QueuePage() {
  const { data, error } = useQueue();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canOpen = user.role !== 'ADMIN'; // admin has no clinical access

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
                  onClick={() => navigate(`/visits/${v.visitId}/overview`)}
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
