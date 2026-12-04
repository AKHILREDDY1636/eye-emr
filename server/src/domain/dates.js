// Pure calendar helpers. No I/O, no server-local time.
//
// Dates are plain 'YYYY-MM-DD' strings everywhere (pg is configured to return
// DATE columns as strings), so there is no time zone to get wrong.
// "Today" is always the hospital's date in Asia/Kolkata: Render runs in UTC,
// where the date changes 5½ hours later.
export const HOSPITAL_TIME_ZONE = 'Asia/Kolkata';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const istFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: HOSPITAL_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's date in Asia/Kolkata as 'YYYY-MM-DD'. `now` is injectable for tests. */
export function todayIST(now = new Date()) {
  return istFormatter.format(now); // en-CA formats as YYYY-MM-DD
}

const isLeapYear = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y, m) => [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

/** Splits a valid 'YYYY-MM-DD' into numbers; throws on anything else. */
function parse(date) {
  const m = ISO_DATE.exec(date ?? '');
  if (!m || !isValidIsoDate(date)) throw new Error(`Invalid date "${date}"`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
const format = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;

/** True for a real calendar date in 'YYYY-MM-DD' form (rejects 2026-02-30). */
export function isValidIsoDate(date) {
  const m = ISO_DATE.exec(date ?? '');
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return y >= 1 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

/** Completed years between dob and today (both 'YYYY-MM-DD'). */
export function ageFromDob(dob, today) {
  const b = parse(dob);
  const t = parse(today);
  const birthdayPassed = t.m > b.m || (t.m === b.m && t.d >= b.d);
  return t.y - b.y - (birthdayPassed ? 0 : 1);
}

/**
 * Estimated date of birth for someone who is `age` today: the same day and
 * month as today, `age` years earlier (29 Feb becomes 28 Feb in a non-leap
 * year). Chosen so that ageFromDob(dobFromAge(a, t), t) === a always holds.
 */
export function dobFromAge(age, today) {
  const t = parse(today);
  const y = t.y - age;
  const d = Math.min(t.d, daysInMonth(y, t.m));
  return format(y, t.m, d);
}
