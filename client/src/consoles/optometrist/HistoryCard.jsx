// Patient history: ocular / systemic / family chips (family with relation).
// Belongs to the patient, so it carries forward to every visit and has no eye.
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useSave } from '../../hooks/useSaveTracker.jsx';

const TYPES = [
  ['OCULAR', 'Ocular history'],
  ['SYSTEMIC', 'Systemic history'],
  ['FAMILY', 'Family history'],
];

function AddHistory({ type, options, relations, onAdd }) {
  const [text, setText] = useState('');
  const [relation, setRelation] = useState('');
  const listId = `history-options-${type}`;
  const submit = async () => {
    if (!text.trim() || (type === 'FAMILY' && !relation)) return;
    if (await onAdd({ type, text: text.trim(), ...(type === 'FAMILY' ? { relation } : {}) })) {
      setText('');
      setRelation('');
    }
  };
  return (
    <div className="history-add">
      <input
        list={listId}
        value={text}
        placeholder="+ Add"
        aria-label={`Add ${type.toLowerCase()} history`}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
        }}
      />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
      {type === 'FAMILY' && (
        <select aria-label="Relation" value={relation} onChange={(e) => setRelation(e.target.value)}>
          <option value="">Relation…</option>
          {relations.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      )}
      <button type="button" className="btn btn-ghost btn-sm" onClick={submit} disabled={!text.trim() || (type === 'FAMILY' && !relation)}>
        Add
      </button>
    </div>
  );
}

export default function HistoryCard({ patientId, history, readOnly, onChanged }) {
  const { save } = useSave();
  const [settings, setSettings] = useState({ historyOptions: {}, familyRelations: [] });
  const [error, setError] = useState('');

  useEffect(() => {
    const ctrl = new AbortController();
    api('/api/settings/history', { signal: ctrl.signal })
      .then(setSettings)
      .catch((err) => err.name !== 'AbortError' && setError(err.message));
    return () => ctrl.abort();
  }, []);

  async function add(body) {
    setError('');
    try {
      await save(() => api(`/api/patients/${patientId}/history`, { method: 'POST', body }));
      onChanged();
      return true;
    } catch (err) {
      setError(err.code === 'DUPLICATE' ? `"${body.text}" is already recorded` : err.details?.map((d) => d.message).join(', ') || err.message);
      return false;
    }
  }

  async function remove(h) {
    setError('');
    try {
      await save(() => api(`/api/patients/${patientId}/history/${h.id}`, { method: 'DELETE' }));
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section id="history" className="card clinical-card" aria-labelledby="history-title">
      <header className="card-head">
        <h2 id="history-title">History</h2>
        <span className="muted small">Carried forward to every visit</span>
      </header>
      <div className="history-grid">
        {TYPES.map(([type, label]) => {
          const entries = history.filter((h) => h.type === type);
          const taken = new Set(entries.map((h) => h.text.toLowerCase()));
          const options = (settings.historyOptions[type] ?? []).filter((o) => type === 'FAMILY' || !taken.has(o.toLowerCase()));
          return (
            <div key={type}>
              <h3 className="group-label">{label}</h3>
              <ul className="chip-list">
                {entries.map((h) => (
                  <li key={h.id} className="chip">
                    <span>
                      {h.text}
                      {h.relation ? ` · ${h.relation}` : ''}
                    </span>
                    {!readOnly && (
                      <button type="button" className="chip-x" aria-label={`Remove ${h.text}`} onClick={() => remove(h)}>
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {!readOnly && <AddHistory type={type} options={options} relations={settings.familyRelations} onAdd={add} />}
            </div>
          );
        })}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
