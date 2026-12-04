// Presenting complaints: type-ahead whose highlighted row carries the
// duration (number + D/W/M/Y) and, only for eye-related complaints, the
// site. Enter adds. The start date shown is today − duration (the shared
// formula); the server recomputes and stores it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import TypeAhead from '../../components/TypeAhead.jsx';
import EyeTag from '../../components/clinical/EyeTag.jsx';
import { useSave } from '../../hooks/useSaveTracker.jsx';
import { formatDate, startDate, todayIST } from '../../lib/dates.js';
import { EYE_SITES } from '@shared/clinical.js';

const UNITS = ['D', 'W', 'M', 'Y'];
const UNIT_KEYS = { d: 'D', w: 'W', m: 'M', y: 'Y' };
const EMPTY = { n: '', unit: 'D', eye: null };

function Segmented({ options, value, onChange, label, className = '' }) {
  return (
    <span className={`segmented ${className}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          className={`${value === o ? 'on' : ''} ${o === 'RE' ? 'seg-re' : o === 'LE' ? 'seg-le' : ''}`}
          aria-pressed={value === o}
          onClick={() => onChange(o)}
        >
          {o}
        </button>
      ))}
    </span>
  );
}

function ComplaintDetails({ item, extra, setExtra, hint, durationRef, onAdd }) {
  const n = extra.n === '' ? null : Number(extra.n);
  return (
    <>
      <label className="inline-field">
        <span className="muted small">for</span>
        <input
          ref={durationRef}
          className="duration-input"
          inputMode="numeric"
          aria-label="Duration"
          value={extra.n}
          onChange={(e) => setExtra((x) => ({ ...x, n: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
          onKeyDown={(e) => {
            // Keyboard-first: "6m" = 6 months; Enter adds.
            const unit = UNIT_KEYS[e.key.toLowerCase()];
            if (unit) {
              e.preventDefault();
              setExtra((x) => ({ ...x, unit }));
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              onAdd();
            }
          }}
        />
      </label>
      <Segmented label="Duration unit" options={UNITS} value={extra.unit} onChange={(unit) => setExtra((x) => ({ ...x, unit }))} />
      {item.eyeRelated && (
        <Segmented label="Site" className="sites" options={EYE_SITES} value={extra.eye} onChange={(eye) => setExtra((x) => ({ ...x, eye }))} />
      )}
      {n !== null && <span className="muted small">since {formatDate(startDate(todayIST(), n, extra.unit))}</span>}
      <button type="button" className="btn btn-primary btn-sm" onClick={onAdd}>
        Add
      </button>
      {hint && <span className="error-text small" role="alert">{hint}</span>}
    </>
  );
}

export default function ComplaintsCard({ visitId, complaints, readOnly, onChanged }) {
  const { save } = useSave();
  const [extra, setExtra] = useState(EMPTY);
  const [hint, setHint] = useState('');
  const [error, setError] = useState('');
  const durationRef = useRef(null);

  // A validation hint goes away as soon as the user changes duration or site.
  useEffect(() => setHint(''), [extra]);

  const fetchItems = useCallback(
    (q, signal) => api(`/api/masters/complaints?q=${encodeURIComponent(q)}`, { signal }).then((r) => r.complaints),
    [],
  );

  const add = useCallback(
    async (item) => {
      setError('');
      if (extra.n === '') {
        setHint('Enter how long (e.g. 6, then D/W/M/Y)');
        durationRef.current?.focus();
        return false;
      }
      if (item.eyeRelated && !extra.eye) {
        setHint('Choose the site');
        return false;
      }
      setHint('');
      try {
        await save(() =>
          api(`/api/visits/${visitId}/complaints`, {
            method: 'POST',
            body: {
              complaintId: item.id,
              durationN: Number(extra.n),
              durationUnit: extra.unit,
              ...(item.eyeRelated ? { eye: extra.eye } : {}),
            },
          }),
        );
        setExtra(EMPTY);
        onChanged();
        return true;
      } catch (err) {
        setError(err.status === 409 && err.code === 'DUPLICATE' ? `"${item.name}" is already recorded for this visit` : err.message);
        return false;
      }
    },
    [extra, save, visitId, onChanged],
  );

  async function remove(c) {
    setError('');
    try {
      await save(() => api(`/api/visits/${visitId}/complaints/${c.id}`, { method: 'DELETE' }));
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section id="complaints" className="card clinical-card" aria-labelledby="complaints-title">
      <header className="card-head">
        <h2 id="complaints-title">Presenting complaints</h2>
        <span className="muted small">Type · ↑↓ · duration · site · Enter</span>
      </header>
      <ul className="chip-list" aria-label="Recorded complaints">
        {complaints.map((c) => (
          <li key={c.id} className="chip">
            <span>
              {c.name} · {c.durationN} {c.durationUnit} <span className="muted">(since {formatDate(c.startDate)})</span>
            </span>
            <EyeTag eye={c.eye} />
            {!readOnly && (
              <button type="button" className="chip-x" aria-label={`Remove ${c.name}`} onClick={() => remove(c)}>
                ×
              </button>
            )}
          </li>
        ))}
        {complaints.length === 0 && <li className="muted small">No complaints yet</li>}
      </ul>
      {!readOnly && (
        <TypeAhead
          placeholder="Type a complaint, e.g. vision"
          fetchItems={fetchItems}
          itemKey={(c) => c.id}
          itemLabel={(c) => c.name}
          onPick={add}
          renderDetails={(item, { pick }) => (
            <ComplaintDetails item={item} extra={extra} setExtra={setExtra} hint={hint} durationRef={durationRef} onAdd={pick} />
          )}
        />
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
