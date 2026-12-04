// Screen 1 · the shared clinical frame: patient banner, stage bar, left
// section list, and the console's cards on the right. Built once; the
// optometrist, doctor and counselor consoles all render inside it.
// Must be used inside <SaveProvider> (the stage bar shows the save state).
import PatientBanner from './PatientBanner.jsx';
import StageBar from './StageBar.jsx';

/** sections: [{ id, label, done }] → anchors to <section id=…> in children. */
function SectionList({ sections }) {
  return (
    <nav className="section-list card" aria-label="Sections">
      <ul>
        {sections.map((s) => (
          <li key={s.id}>
            <a href={`#${s.id}`}>
              {s.label}
              <span className={`dot ${s.done ? 'dot-done' : ''}`} aria-label={s.done ? 'has entries' : 'empty'} />
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * `aside` replaces the section list on the left (the doctor shows the
 * read-only optometry Snapshot there instead).
 */
export default function ClinicalFrame({ patient, allergies, visit, doctorName, sections, aside, readOnly, actions, children }) {
  return (
    <div className="clinical-frame">
      <PatientBanner patient={patient} allergies={allergies} visit={visit} doctorName={doctorName} />
      <StageBar queueStage={visit.queueStage} readOnly={readOnly} actions={actions} />
      <div className={`frame-body ${aside ? 'frame-body-wide' : ''}`}>
        {aside ?? <SectionList sections={sections} />}
        <div className="frame-main">{children}</div>
      </div>
    </div>
  );
}
