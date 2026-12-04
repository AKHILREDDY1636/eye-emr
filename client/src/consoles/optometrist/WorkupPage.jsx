// ② Optometrist workup (Screen 5) inside the shared clinical frame.
// Step 3B: complaints, history, drug allergy. Vision, Glass Rx, IOP and
// "Complete & send to Doctor" follow in the next part.
//
// After every successful write the workup is re-read from the server, so the
// banner's allergy chip, the section dots and the cards always show what is
// actually stored.
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import ClinicalFrame from '../../components/clinical/ClinicalFrame.jsx';
import { SaveProvider } from '../../hooks/useSaveTracker.jsx';
import AllergyCard from './AllergyCard.jsx';
import ComplaintsCard from './ComplaintsCard.jsx';
import HistoryCard from './HistoryCard.jsx';

export default function WorkupPage() {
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

  const { visit, patient, history, allergies, complaints, editable } = workup;
  const readOnly = !editable;
  const sections = [
    { id: 'complaints', label: 'Complaints', done: complaints.length > 0 },
    { id: 'history', label: 'History', done: history.length > 0 },
    { id: 'allergy', label: 'Drug allergy', done: allergies.length > 0 },
  ];

  return (
    <SaveProvider>
      <ClinicalFrame
        patient={patient}
        allergies={allergies}
        visit={visit}
        doctorName={visit.doctorName}
        sections={sections}
        readOnly={readOnly}
        actions={<Link className="btn btn-ghost" to="/console/optometrist">Worklist</Link>}
      >
        {readOnly && <p className="info">This visit is signed. Clinical data is read-only.</p>}
        <ComplaintsCard visitId={visit.id} complaints={complaints} readOnly={readOnly} onChanged={reload} />
        <HistoryCard patientId={patient.id} history={history} readOnly={readOnly} onChanged={reload} />
        <AllergyCard patientId={patient.id} allergies={allergies} readOnly={readOnly} onChanged={reload} />
      </ClinicalFrame>
    </SaveProvider>
  );
}
