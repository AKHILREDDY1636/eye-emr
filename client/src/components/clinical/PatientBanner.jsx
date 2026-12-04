// Screen 1 · patient banner, shared by every clinical console.
// The allergy chip is the one alert that must be impossible to miss:
// red "Allergy: …" when salts are recorded, "NKDA" when explicitly none,
// and a neutral prompt when nobody has asked yet.
import { formatDate } from '../../lib/dates.js';

export function AllergyChip({ allergies }) {
  if (!allergies) return null;
  const salts = allergies.filter((a) => !a.isNkda).map((a) => a.salt);
  if (salts.length > 0) {
    return (
      <span className="alert-chip" role="alert">
        <span aria-hidden="true">⚠</span> Allergy: {salts.join(', ')}
      </span>
    );
  }
  if (allergies.some((a) => a.isNkda)) return <span className="chip chip-ok">NKDA</span>;
  return <span className="chip chip-muted">Allergy not recorded</span>;
}

export default function PatientBanner({ patient, allergies, visit, doctorName }) {
  const initials = `${patient.firstName?.[0] ?? ''}${patient.lastName?.[0] ?? ''}`.toUpperCase();
  return (
    <section className="patient-banner frame-banner" aria-label="Patient">
      <span className="avatar" aria-hidden="true">{initials}</span>
      <div className="banner-id">
        <div>
          <strong className="patient-name">{patient.fullName}</strong>
          <span className="muted">
            {' '}· {patient.gender === 'M' ? 'Male' : patient.gender === 'F' ? 'Female' : 'Other'} · {patient.age} y
            {patient.dobIsEstimated ? ' (est.)' : ''}
          </span>
        </div>
        <div className="small muted">
          {patient.uhid}
          {visit ? ` · Visit ${formatDate(visit.visitDate)}` : ''}
          {doctorName ? ` · ${doctorName}` : ''}
        </div>
      </div>
      <div className="banner-alerts">
        <AllergyChip allergies={allergies} />
      </div>
    </section>
  );
}
