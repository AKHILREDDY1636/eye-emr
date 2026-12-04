// ① Front office console: register (Screen 2) and create today's visit
// (Screen 3) side by side. A newly registered patient is preselected for the visit.
import { useState } from 'react';
import RegisterPatientForm from './RegisterPatientForm.jsx';
import NewVisitForm from './NewVisitForm.jsx';

export default function FrontOfficeConsole() {
  const [patient, setPatient] = useState(null);
  return (
    <>
      <h1 className="page-title">Front office</h1>
      <div className="two-col">
        <RegisterPatientForm onRegistered={setPatient} onUseExisting={setPatient} />
        <NewVisitForm patient={patient} onPatientChange={setPatient} />
      </div>
    </>
  );
}
