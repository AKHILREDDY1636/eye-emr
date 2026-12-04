// Screen 2 · Registration (demographic block only).
// DOB and age fill each other; whichever the user typed last is what we send,
// and the server works out the other.
import { useState } from 'react';
import { api } from '../../api/client.js';
import { ageFromDob, dobFromAge, isValidIsoDate, todayIST } from '../../lib/dates.js';

const EMPTY = { firstName: '', lastName: '', gender: '', dob: '', age: '', mobile: '', source: null };
const GENDERS = [
  ['M', 'Male'],
  ['F', 'Female'],
  ['O', 'Other'],
];

export default function RegisterPatientForm({ onRegistered, onUseExisting }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState([]);
  const [duplicates, setDuplicates] = useState(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(null);

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  function onDob(e) {
    const dob = e.target.value;
    const valid = isValidIsoDate(dob) && dob <= todayIST();
    setForm((f) => ({ ...f, dob, age: valid ? String(ageFromDob(dob)) : '', source: 'dob' }));
  }

  function onAge(e) {
    const age = e.target.value.replace(/\D/g, '').slice(0, 3);
    const n = Number(age);
    setForm((f) => ({ ...f, age, dob: age !== '' && n <= 130 ? dobFromAge(n) : '', source: 'age' }));
  }

  const onMobile = (e) => setForm((f) => ({ ...f, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) }));

  // Fast client-side checks; the server repeats all of them.
  function localErrors() {
    const errs = [];
    if (!form.firstName.trim()) errs.push('First name is required');
    if (!form.gender) errs.push('Choose a gender');
    if (!form.source) errs.push('Enter date of birth or age');
    if (form.mobile.length !== 10) errs.push('Mobile must be exactly 10 digits');
    return errs;
  }

  async function submit(confirmDuplicate = false) {
    const errs = localErrors();
    setErrors(errs);
    if (errs.length) return;
    setSaving(true);
    setDone(null);
    try {
      const body = {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        gender: form.gender,
        mobile: form.mobile,
        confirmDuplicate,
        ...(form.source === 'dob' ? { dob: form.dob } : { age: Number(form.age) }),
      };
      const { patient } = await api('/api/patients', { method: 'POST', body });
      setDuplicates(null);
      setForm(EMPTY);
      setDone(patient);
      onRegistered(patient);
    } catch (err) {
      if (err.code === 'DUPLICATE_PATIENT_WARNING') setDuplicates(err.details.candidates);
      else setErrors(err.details?.map((d) => d.message) ?? [err.message]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card" aria-labelledby="register-title">
      <h2 id="register-title">Register patient</h2>
      <form
        className="form-grid"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit(false);
        }}
      >
        <label>
          First name
          <input value={form.firstName} onChange={set('firstName')} autoComplete="off" maxLength={60} required />
        </label>
        <label>
          Last name
          <input value={form.lastName} onChange={set('lastName')} autoComplete="off" maxLength={60} />
        </label>
        <fieldset className="span-2 radio-row">
          <legend>Gender</legend>
          {GENDERS.map(([value, label]) => (
            <label key={value} className="radio">
              <input type="radio" name="gender" value={value} checked={form.gender === value} onChange={set('gender')} />
              {label}
            </label>
          ))}
        </fieldset>
        <label>
          Date of birth
          <input type="date" value={form.dob} onChange={onDob} max={todayIST()} />
          {form.source === 'age' && form.dob && <span className="hint">Estimated from age</span>}
        </label>
        <label>
          Age (years)
          <input inputMode="numeric" value={form.age} onChange={onAge} placeholder="or type age" />
        </label>
        <label className="span-2">
          Mobile
          <input inputMode="numeric" value={form.mobile} onChange={onMobile} placeholder="10 digits" autoComplete="off" />
        </label>

        {errors.length > 0 && (
          <ul className="error span-2" role="alert">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}

        {duplicates && (
          <div className="warning span-2" role="alert">
            <strong>Possible duplicate.</strong> A patient with this mobile number and first name is already registered:
            <ul className="candidate-list">
              {duplicates.map((c) => (
                <li key={c.id}>
                  <span>
                    {c.fullName} · {c.uhid} · {c.age} y · {c.gender}
                  </span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDuplicates(null); setForm(EMPTY); onUseExisting(c); }}>
                    Use this patient
                  </button>
                </li>
              ))}
            </ul>
            <div className="actions">
              <button type="button" className="btn btn-primary" onClick={() => submit(true)} disabled={saving}>
                Create anyway
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setDuplicates(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {done && (
          <p className="success span-2" role="status">
            Registered {done.fullName} · <strong>{done.uhid}</strong> · {done.age} y
          </p>
        )}

        <div className="span-2 actions">
          <button className="btn btn-primary" type="submit" disabled={saving || Boolean(duplicates)}>
            {saving ? 'Saving…' : 'Register'}
          </button>
        </div>
      </form>
    </section>
  );
}
