// UI mirror of server/src/domain/dates.js, used only to fill the other field
// as the user types (DOB ↔ age). The server recomputes everything and is
// the only source of truth. Keep the two in step.
export const HOSPITAL_TIME_ZONE = 'Asia/Kolkata';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const isLeapYear = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y, m) => [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

export function todayIST(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: HOSPITAL_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function isValidIsoDate(date) {
  const m = ISO_DATE.exec(date ?? '');
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return y >= 1 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

export function ageFromDob(dob, today = todayIST()) {
  const [by, bm, bd] = dob.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - by - (tm > bm || (tm === bm && td >= bd) ? 0 : 1);
}

export function dobFromAge(age, today = todayIST()) {
  const [ty, tm, td] = today.split('-').map(Number);
  const y = ty - age;
  return `${String(y).padStart(4, '0')}-${String(tm).padStart(2, '0')}-${String(Math.min(td, daysInMonth(y, tm))).padStart(2, '0')}`;
}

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
