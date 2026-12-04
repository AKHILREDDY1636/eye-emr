// Screen 3 · OPD visit: find the patient (UHID / mobile / name), pick the
// doctor, create. Creating twice is harmless: the server returns today's
// existing visit, and we say so calmly.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../api/client.js';

export default function NewVisitForm({ patient, onPatientChange }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [doctors, setDoctors] = useState([]);
  const [doctorId, setDoctorId] = useState('');
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const ctrl = new AbortController();
    api('/api/doctors', { signal: ctrl.signal })
      .then(({ doctors }) => {
        setDoctors(doctors);
        if (doctors.length === 1) setDoctorId(doctors[0].id);
      })
      .catch((err) => err.name !== 'AbortError' && setError(err.message));
    return () => ctrl.abort();
  }, []);

  // Type-ahead: debounce 250 ms and cancel the previous request.
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      return undefined;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      api('/api/patients/search', { method: 'POST', body: { q: term }, signal: ctrl.signal })
        .then(({ patients }) => setResults(patients))
        .catch((err) => err.name !== 'AbortError' && setError(err.message))
        .finally(() => !ctrl.signal.aborted && setSearching(false));
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);

  function choose(p) {
    onPatientChange(p);
    setQ('');
    setResults([]);
    setOutcome(null);
  }

  async function create(e) {
    e.preventDefault();
    setError('');
    setOutcome(null);
    if (!patient || !doctorId) {
      setError(!patient ? 'Choose a patient' : 'Choose a doctor');
      return;
    }
    setSaving(true);
    try {
      const result = await api('/api/visits', { method: 'POST', body: { patientId: patient.id, doctorId } });
      setOutcome({ ...result, patient });
    } catch (err) {
      setError(err.details?.map((d) => d.message).join(', ') || err.message);
    } finally {
      setSaving(false);
    }
  }

  const doctorName = (id) => doctors.find((d) => d.id === id)?.fullName ?? 'the doctor';

  return (
    <section className="card" aria-labelledby="visit-title">
      <h2 id="visit-title">New OPD visit</h2>
      <form onSubmit={create} noValidate className="stack">
        {patient ? (
          <div className="selected-patient">
            <span>
              <strong>{patient.fullName}</strong> · {patient.uhid} · {patient.age} y{patient.gender ? ` · ${patient.gender}` : ''}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPatientChange(null)}>
              Change
            </button>
          </div>
        ) : (
          <label>
            Patient
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search UHID, mobile or name"
              autoComplete="off"
              aria-describedby="search-hint"
            />
            <span id="search-hint" className="hint">
              {searching ? 'Searching…' : q.trim().length >= 2 && results.length === 0 ? 'No match' : 'Type at least 2 characters'}
            </span>
          </label>
        )}

        {!patient && results.length > 0 && (
          <ul className="result-list" aria-label="Matching patients">
            {results.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => choose(p)}>
                  <strong>{p.fullName}</strong>
                  <span>
                    {p.uhid} · {p.age} y · {p.gender} · {p.mobile}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <label>
          Doctor
          <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
            <option value="">Choose…</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.fullName}
              </option>
            ))}
          </select>
        </label>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        {outcome && (
          <p className={outcome.created ? 'success' : 'info'} role="status">
            {outcome.created
              ? `Visit created. ${outcome.patient.fullName} is waiting for the optometrist.`
              : `${outcome.patient.fullName} already has today's visit with ${doctorName(outcome.visit.doctorId)}. No new visit was needed.`}{' '}
            <Link to={`/visits/${outcome.visit.id}/overview`}>Open overview</Link>
          </p>
        )}

        <div className="actions">
          <button className="btn btn-primary" type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Create visit'}
          </button>
          <Link className="btn btn-ghost" to="/queue">
            Queue board
          </Link>
        </div>
      </form>
    </section>
  );
}
