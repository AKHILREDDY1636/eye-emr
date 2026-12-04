// Calendar maths comes from /shared: the exact code the server runs.
// Only display formatting lives here.
import { HOSPITAL_TIME_ZONE, todayIST, ageFromDob as ageFromDobOn, dobFromAge as dobFromAgeOn } from '@shared/dates.js';

export { HOSPITAL_TIME_ZONE, todayIST };
export { isValidIsoDate, startDate } from '@shared/dates.js';

/** Age today (IST) for a DOB; the server recomputes it. */
export const ageFromDob = (dob, today = todayIST()) => ageFromDobOn(dob, today);
/** Estimated DOB for an age today (IST); the server recomputes it. */
export const dobFromAge = (age, today = todayIST()) => dobFromAgeOn(age, today);

/** '10:42' in hospital time. */
export function formatTimeIST(iso) {
  return new Date(iso).toLocaleTimeString('en-IN', { timeZone: HOSPITAL_TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false });
}

/** 7 → '7 min', 65 → '1 h 05 min'. */
export function formatMinutes(min) {
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

/** 'YYYY-MM-DD' → 'DD-MM-YYYY' (how the hospital writes dates). */
export const formatDate = (iso) => iso.split('-').reverse().join('-');
