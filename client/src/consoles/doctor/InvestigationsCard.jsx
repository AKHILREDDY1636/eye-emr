// Investigations via the Add Services picker (Screen 7, inline): search by
// service, category or department; each result shows its rate; eye-related
// services need an eye before Add. Ordered investigations become billable
// "orders" for the billing desk.
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import Segmented from '../../components/Segmented.jsx';
import EyeTag from '../../components/clinical/EyeTag.jsx';
import { useSave } from '../../hooks/useSaveTracker.jsx';
import { formatPaise } from '../../lib/money.js';

const EYES = ['RE', 'LE', 'BE'];

export default function InvestigationsCard({ visitId, orders, readOnly, onChanged }) {
  const { save } = useSave();
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [eyes, setEyes] = useState({}); // serviceId → eye
  const [error, setError] = useState('');

  // Debounced search; a newer keystroke aborts the older request.
  useEffect(() => {
    if (readOnly) return undefined;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api(`/api/masters/services?orderable=1&q=${encodeURIComponent(q.trim())}`, { signal: ctrl.signal })
        .then((r) => setResults(r.services))
        .catch((err) => err.name !== 'AbortError' && setError(err.message));
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, readOnly]);

  const ordered = new Set(orders.map((o) => o.serviceId));

  async function add(svc) {
    setError('');
    const eye = eyes[svc.id];
    if (svc.eyeRelated && !eye) {
      setError(`Choose the eye for ${svc.name}`);
      return;
    }
    try {
      await save(() => api(`/api/visits/${visitId}/orders`, { method: 'POST', body: { serviceId: svc.id, ...(svc.eyeRelated ? { eye } : {}) } }));
      setEyes((m) => ({ ...m, [svc.id]: undefined }));
      onChanged();
    } catch (err) {
      setError(err.code === 'DUPLICATE' ? `${svc.name} is already ordered` : err.message);
    }
  }

  async function remove(o) {
    setError('');
    try {
      await save(() => api(`/api/visits/${visitId}/orders/${o.id}`, { method: 'DELETE' }));
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section id="investigations" className="card clinical-card" aria-labelledby="inv-title">
      <header className="card-head">
        <h2 id="inv-title">Investigations</h2>
        <span className="muted small">Billed later from these orders</span>
      </header>

      <h3 className="group-label">Selected services</h3>
      <table className="grid-table">
        <thead>
          <tr>
            <th scope="col">Service</th>
            <th scope="col">Category</th>
            <th scope="col">Eye</th>
            <th scope="col">Rate</th>
            <th scope="col" aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td>{o.name}</td>
              <td>{o.category}</td>
              <td>{o.eye ? <EyeTag eye={o.eye} /> : '—'}</td>
              <td>{formatPaise(o.generalRatePaise)}</td>
              <td>
                {!readOnly && (
                  <button type="button" className="chip-x" aria-label={`Remove ${o.name}`} onClick={() => remove(o)}>
                    ×
                  </button>
                )}
              </td>
            </tr>
          ))}
          {orders.length === 0 && (
            <tr>
              <td colSpan={5} className="muted small">No investigations ordered</td>
            </tr>
          )}
        </tbody>
      </table>

      {!readOnly && (
        <div className="service-picker">
          <h3 className="group-label">Add services</h3>
          <input
            className="picker-search"
            placeholder="Search by service, category or department"
            aria-label="Search services"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <table className="grid-table">
            <thead>
              <tr>
                <th scope="col">Service</th>
                <th scope="col">Category</th>
                <th scope="col">Department</th>
                <th scope="col">Rate</th>
                <th scope="col">Eye</th>
                <th scope="col" aria-label="Add" />
              </tr>
            </thead>
            <tbody>
              {results.map((s) => (
                <tr key={s.id} className={ordered.has(s.id) ? 'row-muted' : undefined}>
                  <td>{s.name}</td>
                  <td>{s.category}</td>
                  <td>{s.department}</td>
                  <td>{formatPaise(s.generalRatePaise)}</td>
                  <td>
                    {s.eyeRelated ? (
                      <Segmented label={`Eye for ${s.name}`} options={EYES} value={eyes[s.id] ?? null} onChange={(e) => setEyes((m) => ({ ...m, [s.id]: e }))} disabled={ordered.has(s.id)} />
                    ) : (
                      <span className="muted small">—</span>
                    )}
                  </td>
                  <td>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => add(s)} disabled={ordered.has(s.id)} aria-label={`Add ${s.name}`}>
                      {ordered.has(s.id) ? 'Added' : 'Add'}
                    </button>
                  </td>
                </tr>
              ))}
              {results.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted small">No matching services</td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="muted small">Rates shown are the General bed-category rate; billing prices from the bill's bed category.</p>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
