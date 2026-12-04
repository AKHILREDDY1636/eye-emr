// Drug allergy, recorded by SALT (so every brand containing it is caught by
// the doctor's check in Step 4), or an explicit NKDA. NKDA and salts are
// mutually exclusive; the server enforces it under a patient-row lock.
import { useCallback, useState } from 'react';
import { api } from '../../api/client.js';
import TypeAhead from '../../components/TypeAhead.jsx';
import { useSave } from '../../hooks/useSaveTracker.jsx';

export default function AllergyCard({ patientId, allergies, readOnly, onChanged }) {
  const { save } = useSave();
  const [error, setError] = useState('');
  const salts = allergies.filter((a) => !a.isNkda);
  const nkda = allergies.find((a) => a.isNkda);

  // Known salts from the medicine master, plus the typed text as a free
  // entry when it isn't one of them (patients can be allergic to drugs we don't stock).
  const fetchItems = useCallback(async (q, signal) => {
    const { salts: known } = await api(`/api/masters/salts?q=${encodeURIComponent(q)}`, { signal });
    const items = known.map((s) => ({ salt: s, label: s }));
    if (q.length >= 2 && !known.some((s) => s.toLowerCase() === q.toLowerCase())) {
      items.push({ salt: q, label: `Add "${q}" as allergy`, free: true });
    }
    return items;
  }, []);

  async function post(body, label) {
    setError('');
    try {
      await save(() => api(`/api/patients/${patientId}/allergies`, { method: 'POST', body }));
      onChanged();
      return true;
    } catch (err) {
      setError(err.code === 'DUPLICATE' ? `${label} is already recorded` : err.message);
      return false;
    }
  }

  async function remove(a) {
    setError('');
    try {
      await save(() => api(`/api/patients/${patientId}/allergies/${a.id}`, { method: 'DELETE' }));
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section id="allergy" className="card clinical-card" aria-labelledby="allergy-title">
      <header className="card-head">
        <h2 id="allergy-title">Drug allergy</h2>
        <span className="muted small">By salt · shown on every console</span>
      </header>
      <ul className="chip-list" aria-label="Recorded allergies">
        {salts.map((a) => (
          <li key={a.id} className="chip chip-allergy">
            <span>{a.salt}</span>
            {!readOnly && (
              <button type="button" className="chip-x" aria-label={`Remove allergy ${a.salt}`} onClick={() => remove(a)}>
                ×
              </button>
            )}
          </li>
        ))}
        {nkda && (
          <li className="chip chip-ok">
            <span>NKDA · no known drug allergy</span>
            {!readOnly && (
              <button type="button" className="chip-x" aria-label="Remove NKDA" onClick={() => remove(nkda)}>
                ×
              </button>
            )}
          </li>
        )}
        {allergies.length === 0 && <li className="muted small">Not recorded yet: add a salt, or mark NKDA</li>}
      </ul>
      {!readOnly && (
        <div className="allergy-add">
          {!nkda && (
            <TypeAhead
              placeholder="Allergic to (salt), e.g. Moxifloxacin"
              fetchItems={fetchItems}
              itemKey={(i) => `${i.free ? 'free:' : ''}${i.salt}`}
              itemLabel={(i) => i.label}
              onPick={(i) => post({ salt: i.salt }, i.salt)}
            />
          )}
          {salts.length === 0 && !nkda && (
            <button type="button" className="btn btn-ghost" onClick={() => post({ nkda: true }, 'NKDA')}>
              Mark NKDA (no known drug allergy)
            </button>
          )}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
