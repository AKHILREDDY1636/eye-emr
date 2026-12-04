// Diagnosis: type-ahead by name or ICD. The eye selector appears only for
// eye-related diagnoses and is required there. The first one is Primary.
import { useCallback, useState } from 'react';
import { api } from '../../api/client.js';
import Segmented from '../../components/Segmented.jsx';
import TypeAhead from '../../components/TypeAhead.jsx';
import EyeTag from '../../components/clinical/EyeTag.jsx';
import { useSave } from '../../hooks/useSaveTracker.jsx';

const EYES = ['RE', 'LE', 'BE'];

export default function DiagnosisCard({ visitId, diagnoses, readOnly, onChanged }) {
  const { save } = useSave();
  const [eye, setEye] = useState(null);
  const [hint, setHint] = useState('');
  const [error, setError] = useState('');

  const fetchItems = useCallback(
    (q, signal) => api(`/api/masters/diagnoses?q=${encodeURIComponent(q)}`, { signal }).then((r) => r.diagnoses),
    [],
  );

  async function add(item) {
    setError('');
    if (item.eyeRelated && !eye) {
      setHint(`Choose the eye for ${item.name}`);
      return false;
    }
    setHint('');
    try {
      await save(() =>
        api(`/api/visits/${visitId}/diagnoses`, { method: 'POST', body: { diagnosisId: item.id, ...(item.eyeRelated ? { eye } : {}) } }),
      );
      setEye(null);
      onChanged();
      return true;
    } catch (err) {
      setError(err.code === 'DUPLICATE' ? `${item.name} is already recorded` : err.message);
      return false;
    }
  }

  async function remove(d) {
    setError('');
    try {
      await save(() => api(`/api/visits/${visitId}/diagnoses/${d.id}`, { method: 'DELETE' }));
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section id="diagnosis" className="card clinical-card" aria-labelledby="dx-title">
      <header className="card-head">
        <h2 id="dx-title">Diagnosis</h2>
        <span className="muted small">Name or ICD · first is Primary</span>
      </header>
      <ul className="dx-list" aria-label="Diagnoses">
        {diagnoses.map((d) => (
          <li key={d.id}>
            <span>
              {d.icd && <span className="muted">{d.icd} </span>}
              <strong>{d.name}</strong>
            </span>
            <span className="dx-tags">
              <EyeTag eye={d.eye} />
              {d.isPrimary && <span className="chip chip-primary">Primary</span>}
              {!readOnly && (
                <button type="button" className="chip-x" aria-label={`Remove ${d.name}`} onClick={() => remove(d)}>
                  ×
                </button>
              )}
            </span>
          </li>
        ))}
        {diagnoses.length === 0 && <li className="muted small">No diagnosis yet</li>}
      </ul>
      {!readOnly && (
        <TypeAhead
          placeholder="+ Diagnosis / ICD"
          fetchItems={fetchItems}
          itemKey={(d) => d.id}
          itemLabel={(d) => (d.icd ? `${d.icd} ${d.name}` : d.name)}
          onPick={add}
          renderDetails={(item, { pick }) => (
            <>
              {item.eyeRelated ? (
                <Segmented label="Eye" options={EYES} value={eye} onChange={(e) => { setEye(e); setHint(''); }} />
              ) : (
                <span className="muted small">not eye-related</span>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={pick}>
                Add
              </button>
              {hint && <span className="error-text small" role="alert">{hint}</span>}
            </>
          )}
        />
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
