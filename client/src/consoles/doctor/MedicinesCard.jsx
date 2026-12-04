// Medicines: type-ahead (default items first, default dose prefilled; eye
// only for eye-related drugs). The SERVER checks the medicine's salts against
// the patient's allergies. A clash is a RED row plus a blocking banner
// "Allergy: <salt>" with [Replace] (remove it and pick another) and
// [Override…] (a documented reason, ≥ 5 characters). Sign stays disabled
// while any clash is unresolved.
import { useCallback, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import Segmented from '../../components/Segmented.jsx';
import TypeAhead from '../../components/TypeAhead.jsx';
import EyeTag from '../../components/clinical/EyeTag.jsx';
import { useSave } from '../../hooks/useSaveTracker.jsx';

const EYES = ['RE', 'LE', 'BE'];

function OverrideForm({ med, onSubmit, onCancel }) {
  const [reason, setReason] = useState('');
  const ok = reason.trim().length >= 5;
  return (
    <form
      className="override-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSubmit(reason.trim());
      }}
    >
      <label>
        Reason for prescribing {med.name} despite the {med.clashSalt} allergy
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} autoFocus required />
      </label>
      <span className="muted small">{ok ? 'This reason is stored with your name.' : 'At least 5 characters.'}</span>
      <div className="actions">
        <button type="submit" className="btn btn-danger btn-sm" disabled={!ok}>
          Override allergy
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function MedicinesCard({ visitId, medicines, readOnly, onChanged }) {
  const { save } = useSave();
  const [extra, setExtra] = useState({ eye: null, dose: '' });
  const [hint, setHint] = useState('');
  const [error, setError] = useState('');
  const [overriding, setOverriding] = useState(null); // medicine row id
  const pickerRef = useRef(null);

  const fetchItems = useCallback(
    (q, signal) => api(`/api/masters/medicines?q=${encodeURIComponent(q)}`, { signal }).then((r) => r.medicines),
    [],
  );

  async function add(item) {
    setError('');
    if (item.eyeRelated && !extra.eye) {
      setHint('Choose the eye');
      return false;
    }
    setHint('');
    try {
      const dose = extra.dose.trim() || item.defaultDose || undefined;
      await save(() =>
        api(`/api/visits/${visitId}/medicines`, {
          method: 'POST',
          body: { medicineId: item.id, ...(item.eyeRelated ? { eye: extra.eye } : {}), ...(dose ? { dose } : {}) },
        }),
      );
      setExtra({ eye: null, dose: '' });
      onChanged();
      return true;
    } catch (err) {
      setError(err.code === 'DUPLICATE' ? `${item.name} is already prescribed` : err.message);
      return false;
    }
  }

  async function remove(m, { replace = false } = {}) {
    setError('');
    try {
      await save(() => api(`/api/visits/${visitId}/medicines/${m.id}`, { method: 'DELETE' }));
      onChanged();
      if (replace) pickerRef.current?.querySelector('input')?.focus(); // pick the replacement next
    } catch (err) {
      setError(err.message);
    }
  }

  async function override(m, reason) {
    setError('');
    try {
      await save(() => api(`/api/visits/${visitId}/medicines/${m.id}`, { method: 'PATCH', body: { overrideReason: reason } }));
      setOverriding(null);
      onChanged();
    } catch (err) {
      setError(err.details?.map((d) => d.message).join(', ') || err.message);
    }
  }

  const blocking = medicines.filter((m) => m.blocking);

  return (
    <section id="medicines" className="card clinical-card" aria-labelledby="med-title">
      <header className="card-head">
        <h2 id="med-title">Medicines</h2>
        <span className="muted small">Default items first · dose prefilled · allergy checked by salt</span>
      </header>

      {blocking.map((m) => (
        <div key={m.id} className="clash-banner" role="alert">
          <div>
            <strong>⚠ Allergy: {m.clashSalt}</strong> · {m.name} contains {m.clashSalt}. Sign is blocked until you replace it or override with a reason.
          </div>
          {!readOnly && overriding !== m.id && (
            <div className="actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(m, { replace: true })}>
                Replace
              </button>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => setOverriding(m.id)}>
                Override…
              </button>
            </div>
          )}
          {overriding === m.id && <OverrideForm med={m} onSubmit={(r) => override(m, r)} onCancel={() => setOverriding(null)} />}
        </div>
      ))}

      <table className="grid-table med-table">
        <thead>
          <tr>
            <th scope="col">Medicine</th>
            <th scope="col">Eye</th>
            <th scope="col">Dose</th>
            <th scope="col" aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {medicines.map((m) => (
            <tr key={m.id} className={m.blocking ? 'row-clash' : m.clashSalt ? 'row-overridden' : undefined}>
              <td>
                {m.name}
                {m.blocking && <span className="clash-tag"> ⚠ allergy</span>}
                {!m.blocking && m.overrideReason && <div className="small">Override: {m.overrideReason}</div>}
              </td>
              <td>{m.eye ? <EyeTag eye={m.eye} /> : '—'}</td>
              <td>{m.dose ?? '—'}</td>
              <td>
                {!readOnly && (
                  <button type="button" className="chip-x" aria-label={`Remove ${m.name}`} onClick={() => remove(m)}>
                    ×
                  </button>
                )}
              </td>
            </tr>
          ))}
          {medicines.length === 0 && (
            <tr>
              <td colSpan={4} className="muted small">No medicines yet</td>
            </tr>
          )}
        </tbody>
      </table>

      {!readOnly && (
        <div ref={pickerRef} className="med-picker">
          <TypeAhead
            placeholder="+ Medicine · Enter adds with the default dose"
            fetchItems={fetchItems}
            itemKey={(m) => m.id}
            itemLabel={(m) => m.name}
            onPick={add}
            renderDetails={(item, { pick }) => (
              <>
                {item.eyeRelated && (
                  <Segmented label="Eye" options={EYES} value={extra.eye} onChange={(eye) => { setExtra((x) => ({ ...x, eye })); setHint(''); }} />
                )}
                <input
                  className="dose-input"
                  aria-label="Dose"
                  placeholder={item.defaultDose ?? 'Dose'}
                  value={extra.dose}
                  onChange={(e) => setExtra((x) => ({ ...x, dose: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      pick();
                    }
                  }}
                />
                <button type="button" className="btn btn-primary btn-sm" onClick={pick}>
                  Add
                </button>
                {hint && <span className="error-text small" role="alert">{hint}</span>}
              </>
            )}
          />
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
