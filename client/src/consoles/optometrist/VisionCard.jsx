// Vision: Distance and Near × RE and LE × Unaided / Pinhole / With glasses /
// BCVA. Typed (normalised to upper case) or quick-picked from the panel for
// the focused cell. Auto-saved; a value outside the accepted list is shown
// as invalid and left out of the save until fixed.
import { useState } from 'react';
import { api } from '../../api/client.js';
import { useAutoSave } from '../../hooks/useAutoSave.js';
import { DISTANCE_VA, NEAR_VA, VISION_ROWS } from '@shared/clinical.js';

const ROW_LABELS = { unaided: 'Unaided', pinhole: 'Pinhole', withGlasses: 'With glasses', bcva: 'BCVA' };
// Column order = Tab order: Distance RE → Distance LE → Near RE → Near LE.
const COLUMNS = [
  ['distance', 're', 'Distance RE'],
  ['distance', 'le', 'Distance LE'],
  ['near', 're', 'Near RE'],
  ['near', 'le', 'Near LE'],
];
const ALLOWED = { distance: DISTANCE_VA, near: NEAR_VA };

const get = (doc, block, row, eye) => doc?.[block]?.[row]?.[eye] ?? '';
const normalise = (t) => t.toUpperCase().replace(/\s+/g, '');
const isValid = (block, v) => v === '' || ALLOWED[block].includes(v);

/** Only valid, non-empty cells go to the server. */
function toPayload(doc) {
  const out = {};
  for (const block of ['distance', 'near']) {
    for (const row of VISION_ROWS) {
      for (const eye of ['re', 'le']) {
        const v = get(doc, block, row, eye);
        if (v && isValid(block, v)) {
          out[block] ??= {};
          out[block][row] ??= {};
          out[block][row][eye] = v;
        }
      }
    }
  }
  return out;
}

export default function VisionCard({ visitId, vision, readOnly, onSaved, onReload }) {
  const [focus, setFocus] = useState(null); // { block, row, eye }
  const { value, setValue, status } = useAutoSave({
    id: 'vision',
    initialValue: vision.data ?? {},
    initialVersion: vision.version,
    send: async (doc, version) => {
      const { vision: saved } = await api(`/api/visits/${visitId}/vision`, { method: 'PUT', body: { version, data: toPayload(doc) } });
      return saved;
    },
    onSaved,
  });

  const setCell = (block, row, eye, v) =>
    setValue((doc) => ({ ...doc, [block]: { ...doc[block], [row]: { ...doc[block]?.[row], [eye]: v } } }));

  const invalid = [];
  for (const [block, eye, label] of COLUMNS) {
    for (const row of VISION_ROWS) {
      const v = get(value, block, row, eye);
      if (!isValid(block, v)) invalid.push(`${ROW_LABELS[row]} ${label}: "${v}"`);
    }
  }

  return (
    <section id="vision" className="card clinical-card" aria-labelledby="vision-title">
      <header className="card-head">
        <h2 id="vision-title">Vision</h2>
        <span className="muted small">Snellen · Tab moves RE → LE · type “6/9” or pick</span>
      </header>
      {status.state === 'conflict' && <ConflictBanner onReload={onReload} />}
      <div className="vision-layout">
        <table className="grid-table">
          <thead>
            <tr>
              <th scope="col" />
              {COLUMNS.map(([, eye, label]) => (
                <th key={label} scope="col" className={eye === 're' ? 'th-re' : 'th-le'}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {VISION_ROWS.map((row) => (
              <tr key={row}>
                <th scope="row">{ROW_LABELS[row]}</th>
                {COLUMNS.map(([block, eye, label]) => {
                  const v = get(value, block, row, eye);
                  return (
                    <td key={label}>
                      <input
                        aria-label={`${ROW_LABELS[row]} ${label}`}
                        className={isValid(block, v) ? '' : 'invalid'}
                        value={v}
                        disabled={readOnly}
                        maxLength={6}
                        onFocus={() => setFocus({ block, row, eye, label })}
                        onChange={(e) => setCell(block, row, eye, normalise(e.target.value))}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!readOnly && (
          <aside className="quick-pick" aria-label="Quick pick">
            <p className="small muted">
              Quick pick{focus ? ` · ${ROW_LABELS[focus.row]} ${focus.label}` : ' · focus a cell'}
            </p>
            {focus && (
              <div className="quick-grid">
                {ALLOWED[focus.block].map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className={get(value, focus.block, focus.row, focus.eye) === opt ? 'on' : ''}
                    onMouseDown={(e) => e.preventDefault()} // keep focus in the cell
                    onClick={() => setCell(focus.block, focus.row, focus.eye, opt)}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
      {invalid.length > 0 && (
        <p className="error small" role="alert">
          Not a recognised value (not saved): {invalid.join(', ')}
        </p>
      )}
    </section>
  );
}

export function ConflictBanner({ onReload }) {
  return (
    <div className="warning conflict" role="alert">
      <strong>Changed elsewhere.</strong> Someone else saved this section after you opened it. Reload to see their version; your
      unsaved edits here will be discarded.
      <button type="button" className="btn btn-primary btn-sm" onClick={onReload}>
        Reload
      </button>
    </div>
  );
}
