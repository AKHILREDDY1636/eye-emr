// Screen 1 · stage bar: where this visit is in the clinical flow, the
// auto-save indicator, and the console's main action (e.g. "send to doctor").
import { useSave } from '../../hooks/useSaveTracker.jsx';
import { formatTimeIST } from '../../lib/dates.js';

const STEPS = [
  ['OPTOM', 'Optometrist'],
  ['DOCTOR', 'Doctor'],
  ['COUNSELOR', 'Counselor'],
];
const ORDER = ['OPTOM', 'DOCTOR', 'COUNSELOR', 'BILLING', 'DONE'];

export function SaveIndicator({ readOnly }) {
  const { pending, offline, conflict, error, lastSavedAt } = useSave();
  if (readOnly) return <span className="save-indicator muted">Signed · read-only</span>;
  if (conflict) return <span className="save-indicator save-bad" role="alert">Changed elsewhere — reload</span>;
  if (error) return <span className="save-indicator save-bad" role="alert">Not saved: {error}</span>;
  if (offline) return <span className="save-indicator save-offline" role="status">Offline – will retry</span>;
  if (pending) return <span className="save-indicator muted" role="status">Saving…</span>;
  if (lastSavedAt) {
    return (
      <span className="save-indicator save-ok" role="status">
        ✓ Saved · {formatTimeIST(lastSavedAt.toISOString())}
      </span>
    );
  }
  return <span className="save-indicator muted">Changes save automatically</span>;
}

export default function StageBar({ queueStage, readOnly, actions }) {
  const current = ORDER.indexOf(queueStage);
  return (
    <div className="stage-bar">
      <ol className="stage-steps" aria-label="Clinical stages">
        {STEPS.map(([key, label], i) => {
          const idx = ORDER.indexOf(key);
          const state = idx < current ? 'done' : idx === current ? 'current' : 'upcoming';
          return (
            <li key={key} className={`stage-step ${state}`} aria-current={state === 'current' ? 'step' : undefined}>
              <span>
                {i + 1} · {label}
              </span>
              <span className="stage-state">{state === 'done' ? '✓' : state === 'current' ? 'now' : '—'}</span>
            </li>
          );
        })}
      </ol>
      <div className="stage-right">
        <SaveIndicator readOnly={readOnly} />
        {actions}
      </div>
    </div>
  );
}
