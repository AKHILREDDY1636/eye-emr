// Screen 4 · Overview: "where is my patient". Journey bar Registration →
// Optometrist → Doctor → Counselor → Billing, with the time and person for
// each stage reached, and the current stage highlighted.
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../api/client.js';
import { formatDate, formatMinutes, formatTimeIST } from '../lib/dates.js';

const STEPS = [
  ['REGISTRATION', 'Registration'],
  ['OPTOM', 'Optometrist'],
  ['DOCTOR', 'Doctor'],
  ['COUNSELOR', 'Counselor'],
  ['BILLING', 'Billing'],
];
const ORDER = ['REGISTRATION', 'OPTOM', 'DOCTOR', 'COUNSELOR', 'BILLING', 'DONE'];

/** One entry per step: reached (time, by), current, skipped. */
function buildJourney({ visit, journey }) {
  const entered = { REGISTRATION: { at: visit.registeredAt, byName: visit.registeredBy } };
  for (const j of journey) entered[j.stage] ??= j;
  const currentIdx = ORDER.indexOf(visit.queueStage);
  const now = Date.now();

  return STEPS.map(([key, label], i) => {
    const reached = entered[key];
    const isCurrent = key === visit.queueStage;
    // Minutes spent in this stage: until the next stage was entered, or until now.
    const nextAt = ORDER.slice(i + 1).map((k) => entered[k]?.at).find(Boolean);
    const minutes = reached && key !== 'REGISTRATION' ? Math.max(0, Math.floor(((nextAt ? Date.parse(nextAt) : now) - Date.parse(reached.at)) / 60000)) : null;
    return {
      key,
      label,
      reached,
      isCurrent,
      minutes,
      // e.g. no surgery advised: Doctor → Billing, Counselor never entered.
      skipped: !reached && i < currentIdx,
    };
  });
}

export default function OverviewPage() {
  const { visitId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(
    (signal) =>
      api(`/api/visits/${visitId}/overview`, { signal })
        .then((d) => {
          setData(d);
          setError('');
        })
        .catch((err) => err.name !== 'AbortError' && setError(err.message)),
    [visitId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  if (error) {
    return (
      <section className="card">
        <p className="error" role="alert">{error}</p>
        <Link to="/queue">Back to queue</Link>
      </section>
    );
  }
  if (!data) return <p className="muted">Loading…</p>;

  const { patient, visit, alerts } = data;
  const steps = buildJourney(data);

  return (
    <>
      <section className="patient-banner" aria-label="Patient">
        <strong className="patient-name">{patient.fullName}</strong>
        <span>{patient.uhid}</span>
        <span>
          {patient.age} y · {patient.gender}
          {patient.dobIsEstimated ? ' (age estimated)' : ` · DOB ${formatDate(patient.dob)}`}
        </span>
        <span>{patient.mobile}</span>
        <span className="muted">
          Today's visit · {formatDate(visit.visitDate)} · {visit.doctor.fullName}
        </span>
        {alerts.map((a) => (
          <span key={a.code} className="alert-chip">{a.label}</span>
        ))}
      </section>

      <div className="page-head">
        <h1 className="page-title">Overview</h1>
        <div className="actions">
          <button type="button" className="btn btn-ghost" onClick={() => load()}>
            Refresh
          </button>
          <Link className="btn btn-ghost" to="/queue">
            Queue board
          </Link>
        </div>
      </div>

      <ol className="journey" aria-label="Visit journey">
        {steps.map((s) => (
          <li key={s.key} className={`journey-step ${s.isCurrent ? 'current' : ''} ${s.reached ? 'reached' : ''} ${s.skipped ? 'skipped' : ''}`} aria-current={s.isCurrent ? 'step' : undefined}>
            <span className="journey-label">{s.label}</span>
            <span className="journey-meta">
              {s.reached ? formatTimeIST(s.reached.at) : s.skipped ? 'Skipped' : 'Not yet'}
            </span>
          </li>
        ))}
      </ol>
      {visit.queueStage === 'DONE' && <p className="success">Visit complete.</p>}

      <div className="stage-cards">
        {steps.map((s) => (
          <section key={s.key} className={`card stage-card ${s.isCurrent ? 'current' : ''}`}>
            <h2>{s.label}</h2>
            {s.reached ? (
              <dl>
                <dt>{s.key === 'REGISTRATION' ? 'Registered' : 'Entered'}</dt>
                <dd>{formatTimeIST(s.reached.at)}</dd>
                <dt>By</dt>
                <dd>{s.reached.byName ?? '-'}</dd>
                {s.minutes !== null && (
                  <>
                    <dt>{s.isCurrent ? 'Waiting' : 'Time in stage'}</dt>
                    <dd>{formatMinutes(s.minutes)}</dd>
                  </>
                )}
              </dl>
            ) : (
              <p className="muted">{s.skipped ? 'Skipped' : 'Not reached yet'}</p>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
