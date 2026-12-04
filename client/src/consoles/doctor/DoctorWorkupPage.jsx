// ③ Doctor workup (Screen 6) in the shared clinical frame: read-only
// optometry Snapshot on the left; Diagnosis, Medicines, Investigations,
// Surgery advised and Review on the right; Sign & complete in the stage bar.
// After signing, everything is read-only and the patient leaves the worklist.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import ClinicalFrame from '../../components/clinical/ClinicalFrame.jsx';
import { SaveProvider, useSave } from '../../hooks/useSaveTracker.jsx';
import { formatTimeIST } from '../../lib/dates.js';
import { ReviewCard, SurgeryAdviceCard } from './AdviceReviewCards.jsx';
import DiagnosisCard from './DiagnosisCard.jsx';
import InvestigationsCard from './InvestigationsCard.jsx';
import MedicinesCard from './MedicinesCard.jsx';
import Snapshot from './Snapshot.jsx';

/** Sign & complete: blocked by an unresolved clash; confirms where the patient goes next. */
function SignControl({ workup, onSigned }) {
  const { flushAll } = useSave();
  const dialogRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { visit, doctor } = workup;
  const clashes = doctor.unresolvedClashes;
  const notReady = visit.status !== 'DOCTOR';
  const destination = doctor.surgeryAdvice ? 'the counselor (surgery advised)' : 'billing';

  async function sign() {
    setBusy(true);
    setError('');
    try {
      if (!(await flushAll())) throw new Error('Some changes are not saved yet. Fix them, then sign.');
      await api(`/api/visits/${visit.id}/sign`, { method: 'POST' });
      dialogRef.current?.close();
      onSigned();
    } catch (err) {
      setError(err.code === 'ALLERGY_CLASH' ? `Allergy clash: ${err.details.clashes.map((c) => `${c.name} (${c.salt})`).join(', ')}` : err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <span className="send-wrap">
        {clashes > 0 && <span className="error-text small">Resolve the allergy clash to sign</span>}
        {notReady && <span className="muted small">Waiting for the optometrist's hand-off</span>}
        <button type="button" className="btn btn-primary" disabled={clashes > 0 || notReady} onClick={() => { setError(''); dialogRef.current?.showModal(); }}>
          Sign &amp; complete
        </button>
      </span>
      <dialog ref={dialogRef} className="confirm-dialog" aria-labelledby="sign-title">
        <h2 id="sign-title">Sign and lock this visit?</h2>
        <ul>
          <li>{doctor.diagnoses.length} diagnosis · {doctor.medicines.length} medicine(s) · {doctor.orders.length} investigation(s)</li>
          <li>Review: {doctor.reviewDate ?? 'not set'}</li>
          <li>The patient goes to <strong>{destination}</strong>.</li>
        </ul>
        <p className="muted small">After signing, the clinical record is read-only for everyone.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={sign} disabled={busy}>
            {busy ? 'Signing…' : 'Sign & complete'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => dialogRef.current?.close()} disabled={busy}>
            Cancel
          </button>
        </div>
      </dialog>
    </>
  );
}

export default function DoctorWorkupPage() {
  const { visitId } = useParams();
  const { user } = useAuth();
  const [workup, setWorkup] = useState(null);
  const [error, setError] = useState('');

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

  if (user.role !== 'DOCTOR') {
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
        <Link to="/console/doctor">Back to worklist</Link>
      </section>
    );
  }
  if (!workup) return <p className="muted">Loading…</p>;

  const { visit, patient, allergies, doctor, editable } = workup;
  const readOnly = !editable;

  return (
    <SaveProvider>
      <ClinicalFrame
        patient={patient}
        allergies={allergies}
        visit={visit}
        doctorName={visit.doctorName}
        aside={<Snapshot workup={workup} />}
        readOnly={readOnly}
        actions={
          <>
            <Link className="btn btn-ghost" to={`/visits/${visit.id}/rx`}>Print Rx</Link>
            <Link className="btn btn-ghost" to="/console/doctor">Worklist</Link>
            {!readOnly && <SignControl workup={workup} onSigned={reload} />}
          </>
        }
      >
        {readOnly && (
          <p className="success" role="status">
            Signed{visit.signedByName ? ` by ${visit.signedByName}` : ''}
            {visit.signedAt ? ` at ${formatTimeIST(visit.signedAt)}` : ''}. The record is read-only; the patient is now with{' '}
            {visit.queueStage === 'COUNSELOR' ? 'the counselor' : visit.queueStage === 'BILLING' ? 'billing' : visit.queueStage.toLowerCase()}.{' '}
            <Link to={`/visits/${visit.id}/rx`}>Print the prescription</Link> · <Link to="/console/doctor">Back to worklist</Link>
          </p>
        )}
        <DiagnosisCard visitId={visit.id} diagnoses={doctor.diagnoses} readOnly={readOnly} onChanged={reload} />
        <MedicinesCard visitId={visit.id} medicines={doctor.medicines} readOnly={readOnly} onChanged={reload} />
        <InvestigationsCard visitId={visit.id} orders={doctor.orders} readOnly={readOnly} onChanged={reload} />
        <SurgeryAdviceCard visitId={visit.id} advice={doctor.surgeryAdvice} doctorName={user.fullName} readOnly={readOnly} onChanged={reload} />
        <ReviewCard visitId={visit.id} stored={doctor.reviewDate} readOnly={readOnly} onChanged={reload} />
      </ClinicalFrame>
    </SaveProvider>
  );
}
