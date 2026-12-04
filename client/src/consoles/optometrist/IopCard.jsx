// Intraocular pressure: timed rows (method, RE, LE, CCT per eye). The
// Corrected columns are AUTO: IOP + (545 − CCT) × 0.05 from @shared, shown
// live while typing; the server recomputes them for the saved row.
// Adding a row is one write (Enter or Add); out-of-range values are flagged.
import { useState } from 'react';
import { api } from '../../api/client.js';
import { useSave } from '../../hooks/useSaveTracker.jsx';
import { formatTimeIST } from '../../lib/dates.js';
import { parseDecimal, parseWhole } from '../../lib/rx.js';
import { correctedIop, rangeFlags } from '@shared/clinical.js';

const METHODS = ['NCT', 'GAT', 'iCare', 'Schiotz', 'Digital'];
const EMPTY = { method: 'NCT', reIop: '', leIop: '', reCct: '', leCct: '' };
const fmt = (n) => (n === null || n === undefined ? '—' : n.toFixed(1));

export default function IopCard({ visitId, rows, readOnly, onChanged }) {
  const { save } = useSave();
  const [draft, setDraft] = useState(EMPTY);
  const [error, setError] = useState('');

  const parsed = {
    reIop: parseDecimal(draft.reIop),
    leIop: parseDecimal(draft.leIop),
    reCct: parseWhole(draft.reCct),
    leCct: parseWhole(draft.leCct),
  };
  const clean = (n) => (Number.isNaN(n) ? null : n);
  const preview = {
    re: correctedIop(clean(parsed.reIop), clean(parsed.reCct)),
    le: correctedIop(clean(parsed.leIop), clean(parsed.leCct)),
  };
  const draftFlags = [
    ...rangeFlags({ iop: clean(parsed.reIop), cct: clean(parsed.reCct) }, 're'),
    ...rangeFlags({ iop: clean(parsed.leIop), cct: clean(parsed.leCct) }, 'le'),
  ];
  const badFields = Object.entries(parsed).filter(([, n]) => Number.isNaN(n)).map(([k]) => k);
  const canAdd = badFields.length === 0 && (parsed.reIop !== null || parsed.leIop !== null);

  async function add() {
    setError('');
    if (!canAdd) {
      setError(badFields.length ? 'Fix the highlighted value' : 'Enter IOP for at least one eye');
      return;
    }
    try {
      await save(() => api(`/api/visits/${visitId}/iop`, { method: 'POST', body: { method: draft.method, ...parsed } }));
      setDraft((d) => ({ ...EMPTY, method: d.method }));
      onChanged();
    } catch (err) {
      setError(err.details?.map((d) => d.message).join(', ') || err.message);
    }
  }

  const field = (key, label) => (
    <input
      aria-label={label}
      inputMode="decimal"
      className={badFields.includes(key) ? 'invalid' : draftFlags.some((f) => f.field === `${key.slice(0, 2)}.${key.endsWith('Cct') ? 'cct' : 'iop'}`) ? 'flagged' : ''}
      value={draft[key]}
      onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value.trim() }))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          add();
        }
      }}
    />
  );

  return (
    <section id="iop" className="card clinical-card" aria-labelledby="iop-title">
      <header className="card-head">
        <h2 id="iop-title">Intraocular pressure</h2>
        <span className="muted small">mmHg · corrected IOP uses CCT: IOP + (545 − CCT) × 0.05</span>
      </header>
      <table className="grid-table iop-table">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Method</th>
            <th scope="col" className="th-re">RE</th>
            <th scope="col" className="th-le">LE</th>
            <th scope="col" className="th-re">CCT RE</th>
            <th scope="col" className="th-le">CCT LE</th>
            <th scope="col">Corrected RE <span className="tag-auto">AUTO</span></th>
            <th scope="col">Corrected LE <span className="tag-auto">AUTO</span></th>
            <th scope="col">Flags</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{formatTimeIST(r.takenAt)}</td>
              <td>{r.method}</td>
              <td>{r.reIop ?? '—'}</td>
              <td>{r.leIop ?? '—'}</td>
              <td>{r.reCct ?? '—'}</td>
              <td>{r.leCct ?? '—'}</td>
              <td><output className="auto-value">{fmt(r.reCorrected)}</output></td>
              <td><output className="auto-value">{fmt(r.leCorrected)}</output></td>
              <td className="small flag-text">{r.flags.map((f) => f.message).join('; ')}</td>
            </tr>
          ))}
          {!readOnly && (
            <tr className="iop-new">
              <td className="muted small">now</td>
              <td>
                <select aria-label="Method" value={draft.method} onChange={(e) => setDraft((d) => ({ ...d, method: e.target.value }))}>
                  {METHODS.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </td>
              <td>{field('reIop', 'New IOP RE')}</td>
              <td>{field('leIop', 'New IOP LE')}</td>
              <td>{field('reCct', 'New CCT RE')}</td>
              <td>{field('leCct', 'New CCT LE')}</td>
              <td><output className="auto-value" aria-label="Corrected RE preview">{fmt(preview.re)}</output></td>
              <td><output className="auto-value" aria-label="Corrected LE preview">{fmt(preview.le)}</output></td>
              <td>
                <button type="button" className="btn btn-primary btn-sm" onClick={add} disabled={!canAdd}>
                  Add
                </button>
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {draftFlags.length > 0 && <p className="flag-text small">⚑ {draftFlags.map((f) => f.message).join('; ')} (will be saved, please check)</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
