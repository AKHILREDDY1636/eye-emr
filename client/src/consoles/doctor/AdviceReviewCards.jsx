// Surgery advised (package, eye, Routine/Urgent, note for the counselor) and
// Review (n + D/W/M/Y, default 1 W, showing the resulting date). Both save
// themselves shortly after a change; there is no Save button.
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import Segmented from '../../components/Segmented.jsx';
import { useDebouncedSave } from '../../hooks/useDebouncedSave.js';
import { useSave } from '../../hooks/useSaveTracker.jsx';
import { formatDate, todayIST } from '../../lib/dates.js';
import { formatPaise } from '../../lib/money.js';
import { reviewDate } from '@shared/dates.js';

export function SurgeryAdviceCard({ visitId, advice, doctorName, readOnly, onChanged }) {
  const { save } = useSave();
  const [packages, setPackages] = useState([]);
  const [form, setForm] = useState({
    packageServiceId: advice?.packageServiceId ?? '',
    eye: advice?.eye ?? null,
    priority: advice?.priority ?? 'ROUTINE',
    note: advice?.note ?? '',
  });
  const [removeError, setRemoveError] = useState('');

  useEffect(() => {
    const ctrl = new AbortController();
    api('/api/masters/services?type=PACKAGE', { signal: ctrl.signal })
      .then((r) => setPackages(r.services))
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  const complete = Boolean(form.packageServiceId && form.eye && form.priority);
  const { error } = useDebouncedSave(
    form,
    (f) =>
      api(`/api/visits/${visitId}/surgery-advice`, {
        method: 'PUT',
        body: { packageServiceId: f.packageServiceId, eye: f.eye, priority: f.priority, ...(f.note.trim() ? { note: f.note.trim() } : {}) },
      }).then(onChanged),
    { ready: () => complete, enabled: !readOnly },
  );

  async function clear() {
    setRemoveError('');
    try {
      if (advice) await save(() => api(`/api/visits/${visitId}/surgery-advice`, { method: 'DELETE' }));
      setForm({ packageServiceId: '', eye: null, priority: 'ROUTINE', note: '' });
      onChanged();
    } catch (err) {
      setRemoveError(err.message);
    }
  }

  const pkg = packages.find((p) => p.id === form.packageServiceId);

  return (
    <section id="surgery" className="card clinical-card" aria-labelledby="sx-title">
      <header className="card-head">
        <h2 id="sx-title">Surgery advised</h2>
        <span className="muted small">{advice ? `Advised by ${advice.advisedByName}` : `Will be advised by ${doctorName}`}</span>
      </header>
      <div className="stack">
        <label>
          Package
          <select value={form.packageServiceId} disabled={readOnly} onChange={(e) => setForm((f) => ({ ...f, packageServiceId: e.target.value }))}>
            <option value="">No surgery advised</option>
            {packages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} (General {formatPaise(p.generalRatePaise)})
              </option>
            ))}
          </select>
        </label>
        {form.packageServiceId && (
          <>
            <div className="inline-row">
              <span className="field-label">Eye</span>
              <Segmented label="Eye" options={['RE', 'LE', 'BE']} value={form.eye} disabled={readOnly} onChange={(eye) => setForm((f) => ({ ...f, eye }))} />
              <span className="field-label">Priority</span>
              <Segmented
                label="Priority"
                options={[['ROUTINE', 'Routine'], ['URGENT', 'Urgent']]}
                value={form.priority}
                disabled={readOnly}
                onChange={(priority) => setForm((f) => ({ ...f, priority }))}
              />
            </div>
            <label>
              Note for the counselor
              <textarea rows={2} maxLength={500} value={form.note} disabled={readOnly} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
            </label>
            {!complete && !readOnly && <p className="error-text small">Choose the eye to save the advice.</p>}
            {advice && pkg && <p className="success small">Advised: {pkg.name} · {advice.eye} · {advice.priority === 'URGENT' ? 'Urgent' : 'Routine'}. The patient goes to the counselor after signing.</p>}
            {!readOnly && advice && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={clear}>
                Remove surgery advice
              </button>
            )}
          </>
        )}
        {!form.packageServiceId && advice && !readOnly && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={clear}>
            Confirm: no surgery
          </button>
        )}
        {(error || removeError) && <p className="error" role="alert">{error || removeError}</p>}
      </div>
    </section>
  );
}

export function ReviewCard({ visitId, stored, readOnly, onChanged }) {
  const { save } = useSave();
  const [n, setN] = useState('1');
  const [unit, setUnit] = useState('W');
  const num = Number(n);
  const valid = Number.isInteger(num) && num >= 1 && num <= 120;
  const preview = valid ? reviewDate(todayIST(), num, unit) : null;

  // Default 1 W is applied the first time the doctor opens an un-reviewed visit.
  useEffect(() => {
    if (!stored && !readOnly) save(() => api(`/api/visits/${visitId}/review`, { method: 'PUT', body: { n: 1, unit: 'W' } })).then(onChanged).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, []);

  const { error } = useDebouncedSave(
    { n: num, unit },
    (v) => api(`/api/visits/${visitId}/review`, { method: 'PUT', body: v }).then(onChanged),
    { ready: () => valid, enabled: !readOnly },
  );

  return (
    <section id="review" className="card clinical-card" aria-labelledby="rv-title">
      <header className="card-head">
        <h2 id="rv-title">Review</h2>
        <span className="muted small">Next visit · today + n × D/W/M/Y</span>
      </header>
      <div className="inline-row">
        <input className="duration-input" aria-label="Review in" inputMode="numeric" value={n} disabled={readOnly} onChange={(e) => setN(e.target.value.replace(/\D/g, '').slice(0, 3))} />
        <Segmented label="Review unit" options={['D', 'W', 'M', 'Y']} value={unit} disabled={readOnly} onChange={setUnit} />
        <span className="review-date">
          {readOnly ? (stored ? formatDate(stored) : '—') : preview ? formatDate(preview) : 'Enter a number 1–120'}
        </span>
        {stored && !readOnly && <span className="muted small">saved: {formatDate(stored)}</span>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
