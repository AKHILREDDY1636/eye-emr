// Read-only Snapshot of the optometrist's workup, on the left of the doctor's
// screen (Screen 6): complaints, history, allergy, vision, Glass Rx with
// Near, IOP measured and corrected. Nothing here is editable.
import EyeTag from '../../components/clinical/EyeTag.jsx';
import { formatAxis, formatNearSph, formatPower } from '../../lib/rx.js';
import { formatTimeIST } from '../../lib/dates.js';

const VA_ROWS = [
  ['unaided', 'Unaided'],
  ['pinhole', 'Pinhole'],
  ['withGlasses', 'With glasses'],
  ['bcva', 'BCVA'],
];

const rxText = (e) =>
  e && e.sph !== null ? `${formatPower(e.sph)} / ${formatPower(e.cyl) || '0.00'} × ${formatAxis(e.axis) || '—'}` : '—';
const nearText = (n) => (n ? `${formatNearSph(n.sph)} / ${formatPower(n.cyl) || '0.00'} × ${formatAxis(n.axis) || '—'}` : '—');

function Pair({ re, le }) {
  return (
    <span className="pair">
      <span className="re">{re || '—'}</span> · <span className="le">{le || '—'}</span>
    </span>
  );
}

export default function Snapshot({ workup }) {
  const { complaints, history, allergies, vision, glassRx, iop } = workup;
  const salts = allergies.filter((a) => !a.isNkda).map((a) => a.salt);
  const va = vision.data ?? {};
  const latestIop = iop[iop.length - 1];

  return (
    <aside className="card snapshot" aria-label="Optometry snapshot (read-only)">
      <h2>Snapshot</h2>
      <p className="muted small">From the optometrist · read-only</p>

      <h3 className="group-label">Complaints</h3>
      <ul className="chip-list compact">
        {complaints.map((c) => (
          <li key={c.id} className="chip">
            {c.name} · {c.durationN} {c.durationUnit} <EyeTag eye={c.eye} />
          </li>
        ))}
        {complaints.length === 0 && <li className="muted small">None recorded</li>}
      </ul>

      <h3 className="group-label">History</h3>
      <ul className="chip-list compact">
        {history.map((h) => (
          <li key={h.id} className="chip">
            {h.text}
            {h.relation ? ` · ${h.relation}` : ''}
          </li>
        ))}
        {history.length === 0 && <li className="muted small">None recorded</li>}
      </ul>

      <h3 className="group-label">Drug allergy</h3>
      <p className={salts.length ? 'error-text strong' : 'muted small'}>
        {salts.length ? salts.join(', ') : allergies.some((a) => a.isNkda) ? 'NKDA' : 'Not recorded'}
      </p>

      <h3 className="group-label">
        Vision · <span className="re">RE</span> / <span className="le">LE</span>
      </h3>
      <dl className="snap-grid">
        {VA_ROWS.filter(([k]) => va.distance?.[k] || va.near?.[k]).map(([k, label]) => (
          <div key={k}>
            <dt>{label}</dt>
            <dd>
              <Pair re={va.distance?.[k]?.re} le={va.distance?.[k]?.le} />
              {va.near?.[k] && (
                <>
                  {' '}
                  near <Pair re={va.near[k].re} le={va.near[k].le} />
                </>
              )}
            </dd>
          </div>
        ))}
        {!Object.keys(va).length && <p className="muted small">Not recorded</p>}
      </dl>

      <h3 className="group-label">Glass Rx</h3>
      {glassRx.version ? (
        <dl className="snap-grid">
          {['re', 'le'].map((e) => (
            <div key={e}>
              <dt className={e}>{e.toUpperCase()}</dt>
              <dd>
                {rxText(glassRx[e])}
                {glassRx[e].add !== null && <> · Add {formatPower(glassRx[e].add)}</>}
                <br />
                <span className="small">
                  Near <span className="auto-inline">{nearText(glassRx[e].near)}</span>
                  {!glassRx[e].nearAuto && ' (manual)'}
                </span>
              </dd>
            </div>
          ))}
          {glassRx.flags.length > 0 && <p className="flag-text small">⚑ {glassRx.flags.map((f) => f.message).join('; ')}</p>}
        </dl>
      ) : (
        <p className="muted small">Not recorded</p>
      )}

      <h3 className="group-label">IOP{latestIop ? ` · ${latestIop.method} ${formatTimeIST(latestIop.takenAt)}` : ''}</h3>
      {latestIop ? (
        <dl className="snap-grid">
          <div>
            <dt>Measured</dt>
            <dd>
              <Pair re={latestIop.reIop} le={latestIop.leIop} /> mmHg
            </dd>
          </div>
          <div>
            <dt>Corrected</dt>
            <dd>
              <Pair re={latestIop.reCorrected?.toFixed(1)} le={latestIop.leCorrected?.toFixed(1)} />
            </dd>
          </div>
          {iop.length > 1 && <p className="muted small">{iop.length} readings today; latest shown</p>}
        </dl>
      ) : (
        <p className="muted small">Not recorded</p>
      )}
    </aside>
  );
}
