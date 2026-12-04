// Glass Rx (final spectacle prescription, one per visit). Sph / Cyl / Axis
// and Add per eye. The Near row is AUTO (Near Sph = Sph + Add, same Cyl and
// Axis: the shared nearRx) in cyan, and can be overridden per eye.
//
// Keyboard-first: ↑/↓ step 0.25 D (Shift: 1.00 D; Axis 1°, Shift 10°).
// Tab moves RE → LE for the same field, then on to the next field.
// Out-of-range values are FLAGGED (amber) but still saved; only text that
// isn't a number at all is held back until fixed.
import { api } from '../../api/client.js';
import { useAutoSave } from '../../hooks/useAutoSave.js';
import { formatAxis, formatNearSph, formatPower, parseAxis, parsePower } from '../../lib/rx.js';
import { nearRx, rangeFlags } from '@shared/clinical.js';
import { ConflictBanner } from './VisionCard.jsx';

const EYES = [
  ['re', 'Right eye · RE'],
  ['le', 'Left eye · LE'],
];
const DIST_FIELDS = ['sph', 'cyl', 'axis'];
const TAB_ORDER = ['sph', 'cyl', 'axis', 'add'].flatMap((f) => [`re.${f}`, `le.${f}`]);
const LABEL = { sph: 'Sph', cyl: 'Cyl', axis: 'Axis', add: 'Add' };

const parseField = (field, text) => (field === 'axis' ? parseAxis(text) : parsePower(text));
const formatField = (field, n) => (field === 'axis' ? formatAxis(n) : formatPower(n));

function fromDto(dto) {
  const eye = (e) => ({
    sph: formatPower(dto[e].sph),
    cyl: formatPower(dto[e].cyl),
    axis: formatAxis(dto[e].axis),
    add: formatPower(dto[e].add),
  });
  const override = (e) =>
    dto[e].nearAuto || !dto[e].near
      ? null
      : { sph: formatPower(dto[e].near.sph), cyl: formatPower(dto[e].near.cyl), axis: formatAxis(dto[e].near.axis) };
  return { re: eye('re'), le: eye('le'), override: { re: override('re'), le: override('le') } };
}

const parsedEye = (texts) => Object.fromEntries(Object.entries(texts).map(([f, t]) => [f, parseField(f, t)]));

function toPayload(state, version) {
  const re = parsedEye(state.re);
  const le = parsedEye(state.le);
  const ovr = { re: state.override.re && parsedEye(state.override.re), le: state.override.le && parsedEye(state.override.le) };
  const all = [re, le, ovr.re, ovr.le].filter(Boolean).flatMap(Object.values);
  if (all.some(Number.isNaN)) {
    const err = new Error('fix the highlighted Glass Rx value');
    err.code = 'LOCAL_INVALID';
    throw err;
  }
  return { version, re, le, nearOverride: ovr.re || ovr.le ? ovr : null };
}

export default function GlassRxCard({ visitId, glassRx, readOnly, onSaved, onReload }) {
  const { value, setValue, status } = useAutoSave({
    id: 'glass-rx',
    initialValue: fromDto(glassRx),
    initialVersion: glassRx.version,
    send: async (state, version) => {
      const { glassRx: saved } = await api(`/api/visits/${visitId}/glass-rx`, { method: 'PUT', body: toPayload(state, version) });
      return saved;
    },
    onSaved,
  });

  const setField = (eye, field, text, opts) => setValue((s) => ({ ...s, [eye]: { ...s[eye], [field]: text } }), opts);
  const setOverride = (eye, next) => setValue((s) => ({ ...s, override: { ...s.override, [eye]: next } }));

  function onKeyDown(e, eye, field) {
    const key = `${eye}.${field}`;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const step = (field === 'axis' ? (e.shiftKey ? 10 : 1) : e.shiftKey ? 1 : 0.25) * (e.key === 'ArrowUp' ? 1 : -1);
      const current = parseField(field, value[eye][field]);
      const base = Number.isNaN(current) || current === null ? 0 : current;
      // integer hundredths: no float drift
      const next = field === 'axis' ? base + step : Math.round(base * 100 + step * 100) / 100;
      setField(eye, field, formatField(field, next));
    }
    if (e.key === 'Tab') {
      const i = TAB_ORDER.indexOf(key) + (e.shiftKey ? -1 : 1);
      const target = TAB_ORDER[i] && document.getElementById(`rx-${TAB_ORDER[i].replace('.', '-')}`);
      if (target) {
        e.preventDefault();
        target.focus();
        target.select();
      }
    }
  }

  // Tidy the text on blur: '-.5' → '-0.50', '2' → '+2.00'.
  function onBlur(eye, field) {
    const n = parseField(field, value[eye][field]);
    if (n !== null && !Number.isNaN(n)) {
      const text = formatField(field, n);
      if (text !== value[eye][field]) setField(eye, field, text, { save: false }); // same number: no new save
    }
  }

  const flagsFor = (eye) => {
    const dist = parsedEye(value[eye]);
    const nan = Object.entries(dist)
      .filter(([, n]) => Number.isNaN(n))
      .map(([f]) => ({ field: `${eye}.${f}`, code: 'NOT_A_NUMBER', message: `${LABEL[f]} is not a number` }));
    const clean = Object.fromEntries(Object.entries(dist).map(([f, n]) => [f, Number.isNaN(n) ? null : n]));
    const ovr = value.override[eye] ? parsedEye(value.override[eye]) : null;
    return [...nan, ...rangeFlags(clean, eye), ...(ovr ? rangeFlags(Object.fromEntries(Object.entries(ovr).map(([f, n]) => [f, Number.isNaN(n) ? null : n])), `${eye}.near`) : [])];
  };

  return (
    <section id="glass-rx" className="card clinical-card" aria-labelledby="glass-title">
      <header className="card-head">
        <h2 id="glass-title">Glass Rx</h2>
        <span className="muted small">↑↓ step 0.25 · Tab RE → LE · Near is AUTO from Dist + Add</span>
      </header>
      {status.state === 'conflict' && <ConflictBanner onReload={onReload} />}
      <div className="rx-eyes">
        {EYES.map(([eye, title]) => {
          const dist = parsedEye(value[eye]);
          const auto = nearRx(Object.fromEntries(Object.entries(dist).map(([f, n]) => [f, Number.isNaN(n) ? null : n])));
          const ovr = value.override[eye];
          const flags = flagsFor(eye);
          const flagged = new Set(flags.map((f) => f.field));
          return (
            <div key={eye} className={`rx-eye rx-${eye}`}>
              <h3 className={eye === 're' ? 'th-re' : 'th-le'}>{title}</h3>
              <table className="grid-table rx-table">
                <thead>
                  <tr>
                    <th scope="col" />
                    <th scope="col">Sph</th>
                    <th scope="col">Cyl</th>
                    <th scope="col">Axis</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Dist</th>
                    {DIST_FIELDS.map((f) => (
                      <td key={f}>
                        <input
                          id={`rx-${eye}-${f}`}
                          aria-label={`${eye.toUpperCase()} ${LABEL[f]}`}
                          className={flagged.has(`${eye}.${f}`) ? 'flagged' : ''}
                          inputMode="decimal"
                          value={value[eye][f]}
                          disabled={readOnly}
                          onChange={(e) => setField(eye, f, e.target.value)}
                          onKeyDown={(e) => onKeyDown(e, eye, f)}
                          onBlur={() => onBlur(eye, f)}
                        />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">Add</th>
                    <td>
                      <input
                        id={`rx-${eye}-add`}
                        aria-label={`${eye.toUpperCase()} Add`}
                        className={flagged.has(`${eye}.add`) ? 'flagged' : ''}
                        inputMode="decimal"
                        value={value[eye].add}
                        disabled={readOnly}
                        onChange={(e) => setField(eye, 'add', e.target.value)}
                        onKeyDown={(e) => onKeyDown(e, eye, 'add')}
                        onBlur={() => onBlur(eye, 'add')}
                      />
                    </td>
                    <td colSpan={2} className="muted small">Near = Dist + Add</td>
                  </tr>
                  <tr className="near-row">
                    <th scope="row">
                      Near <span className={ovr ? 'tag-manual' : 'tag-auto'}>{ovr ? 'MANUAL' : 'AUTO'}</span>
                    </th>
                    {ovr
                      ? DIST_FIELDS.map((f) => (
                          <td key={f}>
                            <input
                              aria-label={`${eye.toUpperCase()} Near ${LABEL[f]} (manual)`}
                              className={flagged.has(`${eye}.near.${f}`) ? 'flagged' : ''}
                              value={ovr[f]}
                              disabled={readOnly}
                              onChange={(e) => setOverride(eye, { ...ovr, [f]: e.target.value })}
                            />
                          </td>
                        ))
                      : [
                          ['sph', auto ? formatNearSph(auto.sph) : ''],
                          ['cyl', auto ? formatPower(auto.cyl) : ''],
                          ['axis', auto ? formatAxis(auto.axis) : ''],
                        ].map(([f, text]) => (
                          <td key={f}>
                            <output className="auto-value" aria-label={`${eye.toUpperCase()} Near ${LABEL[f]} (AUTO)`}>
                              {text || '—'}
                            </output>
                          </td>
                        ))}
                  </tr>
                </tbody>
              </table>
              {!readOnly && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    setOverride(
                      eye,
                      ovr ? null : { sph: formatPower(auto?.sph ?? null), cyl: formatPower(auto?.cyl ?? null), axis: formatAxis(auto?.axis ?? null) },
                    )
                  }
                >
                  {ovr ? 'Use AUTO Near' : 'Override Near'}
                </button>
              )}
              {flags.length > 0 && (
                <ul className="flag-list" aria-label={`${eye.toUpperCase()} flags`}>
                  {flags.map((f) => (
                    <li key={`${f.field}-${f.code}`}>⚑ {f.message}{f.code === 'NOT_A_NUMBER' ? ' (not saved)' : ' (saved, please check)'}</li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      {status.state === 'error' && <p className="error small" role="alert">Not saved: {status.message}</p>}
    </section>
  );
}
