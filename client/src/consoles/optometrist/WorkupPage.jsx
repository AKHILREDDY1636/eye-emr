// ② Optometrist workup (Screen 5) inside the shared clinical frame:
// complaints, history, drug allergy, vision, Glass Rx, IOP, and
// "Complete & send to Doctor".
//
// After every one-off write (complaint, allergy, IOP row…) the workup is
// re-read from the server. The auto-saved cards (vision, Glass Rx) own their
// own state after the first load; they are re-mounted from the server only
// on an explicit reload (e.g. after "Changed elsewhere — reload").
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import ClinicalFrame from '../../components/clinical/ClinicalFrame.jsx';
import { SaveProvider, useSave } from '../../hooks/useSaveTracker.jsx';
import AllergyCard from './AllergyCard.jsx';
import ComplaintsCard from './ComplaintsCard.jsx';
import GlassRxCard from './GlassRxCard.jsx';
import HistoryCard from './HistoryCard.jsx';
import IopCard from './IopCard.jsx';
import VisionCard from './VisionCard.jsx';

const hasVision = (data) =>
  Object.values(data ?? {}).some((block) => Object.values(block ?? {}).some((row) => Object.values(row ?? {}).some(Boolean)));

/**
 * Hand-off button. Saves anything still pending first; if that can't
 * complete (offline, conflict, invalid value) the patient is NOT sent.
 */
function SendToDoctor({ visitId, queueStage, onSent }) {
  const { flushAll } = useSave();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (queueStage !== 'OPTOM') return <span className="chip chip-ok">Sent to doctor</span>;

  async function send() {
    setBusy(true);
    setError('');
    try {
      if (!(await flushAll())) {
        setError('Some changes are not saved yet. Fix them, then send.');
        return;
      }
      await api(`/api/visits/${visitId}/send-to-doctor`, { method: 'POST' });
      onSent();
    } catch (err) {
      setError(err.code === 'STAGE_CHANGED' ? 'Already sent to the doctor.' : err.message);
      if (err.code === 'STAGE_CHANGED') onSent();
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="send-wrap">
      {error && <span className="error-text small" role="alert">{error}</span>}
      <button type="button" className="btn btn-primary" onClick={send} disabled={busy}>
        {busy ? 'Sending…' : 'Complete & send to Doctor →'}
      </button>
    </span>
  );
}

export default function WorkupPage() {
  const { visitId } = useParams();
  const { user } = useAuth();
  const [workup, setWorkup] = useState(null);
  const [error, setError] = useState('');
  const [mountKey, setMountKey] = useState(0); // bump → auto-saved cards reload from the server
  const [sent, setSent] = useState(false);

  const load = useCallback(
    async (signal) => {
      try {
        setWorkup(await api(`/api/visits/${visitId}/workup`, { signal }));
        setError('');
      } catch (err) {
        if (err.name !== 'AbortError') setError(err.message);
      }
    },
    [visitId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const reload = useCallback(() => load(), [load]);
  const hardReload = useCallback(async () => {
    await load();
    setMountKey((k) => k + 1);
  }, [load]);
  const patch = useCallback((key) => (saved) => setWorkup((w) => ({ ...w, [key]: saved })), []);

  if (user.role !== 'OPTOMETRIST') {
    return (
      <section className="card">
        <h1>Not available for your role</h1>
        <Link to={`/visits/${visitId}/overview`}>Open the overview instead</Link>
      </section>
    );
  }
  if (error && !workup) {
    return (
      <section className="card">
        <p className="error" role="alert">{error}</p>
        <Link to="/console/optometrist">Back to worklist</Link>
      </section>
    );
  }
  if (!workup) return <p className="muted">Loading…</p>;

  const { visit, patient, history, allergies, complaints, vision, glassRx, iop, editable } = workup;
  const readOnly = !editable;
  const sections = [
    { id: 'complaints', label: 'Complaints', done: complaints.length > 0 },
    { id: 'history', label: 'History', done: history.length > 0 },
    { id: 'allergy', label: 'Drug allergy', done: allergies.length > 0 },
    { id: 'vision', label: 'Vision', done: hasVision(vision.data) },
    { id: 'glass-rx', label: 'Glass Rx', done: glassRx.version > 0 },
    { id: 'iop', label: 'Intraocular pressure', done: iop.length > 0 },
  ];

  return (
    <SaveProvider key={mountKey}>
      <ClinicalFrame
        patient={patient}
        allergies={allergies}
        visit={visit}
        doctorName={visit.doctorName}
        sections={sections}
        readOnly={readOnly}
        actions={
          <>
            <Link className="btn btn-ghost" to="/console/optometrist">Worklist</Link>
            {!readOnly && (
              <SendToDoctor
                visitId={visit.id}
                queueStage={visit.queueStage}
                onSent={() => {
                  setSent(true);
                  reload();
                }}
              />
            )}
          </>
        }
      >
        {readOnly && <p className="info">This visit is signed. Clinical data is read-only.</p>}
        {sent && visit.queueStage === 'DOCTOR' && (
          <p className="success" role="status">
            Sent to {visit.doctorName}. You can still edit until the doctor signs. <Link to="/console/optometrist">Back to worklist</Link>
          </p>
        )}
        <ComplaintsCard visitId={visit.id} complaints={complaints} readOnly={readOnly} onChanged={reload} />
        <HistoryCard patientId={patient.id} history={history} readOnly={readOnly} onChanged={reload} />
        <AllergyCard patientId={patient.id} allergies={allergies} readOnly={readOnly} onChanged={reload} />
        <VisionCard visitId={visit.id} vision={vision} readOnly={readOnly} onSaved={patch('vision')} onReload={hardReload} />
        <GlassRxCard visitId={visit.id} glassRx={glassRx} readOnly={readOnly} onSaved={patch('glassRx')} onReload={hardReload} />
        <IopCard visitId={visit.id} rows={iop} readOnly={readOnly} onChanged={reload} />
      </ClinicalFrame>
    </SaveProvider>
  );
}
