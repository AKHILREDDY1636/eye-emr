// Printable prescription. "Print" calls window.print(); print CSS hides the
// app bar and buttons and lays the page out for A4. An unsigned visit
// prints with a DRAFT mark.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../api/client.js';
import { formatDate, formatTimeIST } from '../lib/dates.js';
import { formatAxis, formatNearSph, formatPower } from '../lib/rx.js';

const GENDER = { M: 'Male', F: 'Female', O: 'Other' };

/** One row of the Rx table. Near rows print Sph 0 as "Plano" and have no Add. */
function RxRow({ label, e, near = false }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>{e ? (near ? formatNearSph(e.sph) : formatPower(e.sph)) || '—' : '—'}</td>
      <td>{e ? formatPower(e.cyl) || '—' : '—'}</td>
      <td>{e ? formatAxis(e.axis) || '—' : '—'}</td>
      <td>{near ? '' : (e && formatPower(e.add)) || '—'}</td>
    </tr>
  );
}

export default function RxPage() {
  const { visitId } = useParams();
  const [rx, setRx] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const ctrl = new AbortController();
    api(`/api/visits/${visitId}/rx`, { signal: ctrl.signal })
      .then(setRx)
      .catch((err) => err.name !== 'AbortError' && setError(err.message));
    return () => ctrl.abort();
  }, [visitId]);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!rx) return <p className="muted">Loading…</p>;
  const { patient, visit, diagnoses, medicines, glassRx, orders, surgeryAdvice, reviewDate, allergies } = rx;
  const signed = visit.status === 'SIGNED';
  const salts = allergies.filter((a) => !a.isNkda).map((a) => a.salt);

  return (
    <div className="rx-page">
      <div className="no-print actions rx-toolbar">
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          Print
        </button>
        <Link className="btn btn-ghost" to={`/visits/${visit.id}/overview`}>Overview</Link>
      </div>

      <article className="rx-sheet" aria-label="Prescription">
        {!signed && <div className="rx-draft">DRAFT · NOT SIGNED</div>}
        <header className="rx-head">
          <div>
            <h1>Techdome Eye Hospital</h1>
            <p className="muted small">Outpatient prescription</p>
          </div>
          <div className="rx-meta">
            <div>Date: {formatDate(visit.visitDate)}</div>
            <div>{visit.doctorName}</div>
          </div>
        </header>

        <section className="rx-patient">
          <strong>{patient.fullName}</strong> · {GENDER[patient.gender]} · {patient.age} y · {patient.uhid}
          <div className={salts.length ? 'rx-allergy' : 'small'}>
            Drug allergy: {salts.length ? salts.join(', ') : allergies.some((a) => a.isNkda) ? 'NKDA' : 'not recorded'}
          </div>
        </section>

        <section>
          <h2>Diagnosis</h2>
          {diagnoses.length ? (
            <ol>
              {diagnoses.map((d) => (
                <li key={d.id}>
                  {d.icd ? `${d.icd} ` : ''}
                  {d.name}
                  {d.eye ? ` · ${d.eye}` : ''}
                  {d.isPrimary ? ' (primary)' : ''}
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted">—</p>
          )}
        </section>

        <section>
          <h2>Medicines</h2>
          {medicines.length ? (
            <table className="rx-table">
              <thead>
                <tr>
                  <th scope="col">Medicine</th>
                  <th scope="col">Eye</th>
                  <th scope="col">Dose</th>
                </tr>
              </thead>
              <tbody>
                {medicines.map((m) => (
                  <tr key={m.name}>
                    <td>
                      {m.name}
                      {m.overrideReason && <div className="small">Allergy override ({m.clashSalt}): {m.overrideReason}</div>}
                    </td>
                    <td>{m.eye ?? '—'}</td>
                    <td>{m.dose ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">—</p>
          )}
        </section>

        <section>
          <h2>Glass prescription</h2>
          {glassRx.version ? (
            <table className="rx-table">
              <thead>
                <tr>
                  <th scope="col" />
                  <th scope="col">Sph</th>
                  <th scope="col">Cyl</th>
                  <th scope="col">Axis</th>
                  <th scope="col">Add</th>
                </tr>
              </thead>
              <tbody>
                <RxRow label="RE · Distance" e={glassRx.re} />
                <RxRow label="RE · Near" e={glassRx.re.near} near />
                <RxRow label="LE · Distance" e={glassRx.le} />
                <RxRow label="LE · Near" e={glassRx.le.near} near />
              </tbody>
            </table>
          ) : (
            <p className="muted">—</p>
          )}
        </section>

        {orders.length > 0 && (
          <section>
            <h2>Investigations</h2>
            <p>{orders.map((o) => `${o.name}${o.eye ? ` (${o.eye})` : ''}`).join(' · ')}</p>
          </section>
        )}

        {surgeryAdvice && (
          <section>
            <h2>Surgery advised</h2>
            <p>
              {surgeryAdvice.packageName} · {surgeryAdvice.eye} · {surgeryAdvice.priority === 'URGENT' ? 'Urgent' : 'Routine'}
            </p>
          </section>
        )}

        <section className="rx-foot">
          <div>
            <h2>Review</h2>
            <p>{reviewDate ? formatDate(reviewDate) : '—'}</p>
          </div>
          <div className="rx-sign">
            <div className="rx-sign-line">{visit.signedByName ?? visit.doctorName}</div>
            <div className="small">{signed ? `Signed ${formatDate(visit.visitDate)} ${formatTimeIST(visit.signedAt)}` : 'Not signed'}</div>
          </div>
        </section>
      </article>
    </div>
  );
}
