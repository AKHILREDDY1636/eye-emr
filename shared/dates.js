// Pure calendar helpers, shared by server and client. No I/O, no local time.
//
// Dates are plain 'YYYY-MM-DD' strings everywhere (pg returns DATE columns as
// strings), so there is no time zone to get wrong. "Today" is always the
// hospital's date in Asia/Kolkata: Render runs in UTC, where the date
// changes 5½ hours later.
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

/** True for a real calendar date in 'YYYY-MM-DD' form (rejects 2026-02-30). */
export function isValidIsoDate(date) {
  const m = ISO_DATE.exec(date ?? '');
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return y >= 1 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

/** Splits a valid 'YYYY-MM-DD' into numbers; throws on anything else. */
function parse(date) {
  if (!isValidIsoDate(date)) throw new Error(`Invalid date "${date}"`);
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
const format = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;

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
  return addCalendar(today, -age, 'Y');
}

/**
 * Calendar arithmetic: add n days, weeks, months or years (n may be negative).
 * Months and years keep the day of month and clamp to the month's last day:
 * 31 Mar − 1 M = 28/29 Feb, 29 Feb − 1 Y = 28 Feb.
 */
export function addCalendar(date, n, unit) {
  const { y, m, d } = parse(date);
  if (unit === 'D' || unit === 'W') {
    const days = unit === 'W' ? n * 7 : n;
    const t = new Date(Date.UTC(y, m - 1, d + days)); // UTC: no DST, no local zone
    return format(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  if (unit === 'M' || unit === 'Y') {
    const total = y * 12 + (m - 1) + (unit === 'Y' ? n * 12 : n);
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    return format(ny, nm, Math.min(d, daysInMonth(ny, nm)));
  }
  throw new Error(`Unknown unit "${unit}" (use D, W, M or Y)`);
}

export const DURATION_UNITS = ['D', 'W', 'M', 'Y'];

/**
 * Start date of a complaint that has lasted n D/W/M/Y as of today:
 * calendar subtraction, so it can never be in the future. n must be a
 * whole number ≥ 0.
 */
export function startDate(today, n, unit) {
  if (!Number.isInteger(n) || n < 0) throw new Error('Duration must be a whole number ≥ 0');
  return addCalendar(today, -n, unit);
}

/**
 * Review (follow-up) date: today + n × D/W/M/Y, calendar maths.
 * Default 1 W, as the brief specifies. n must be a whole number ≥ 1.
 */
export function reviewDate(today, n = 1, unit = 'W') {
  if (!Number.isInteger(n) || n < 1) throw new Error('Review interval must be a whole number ≥ 1');
  return addCalendar(today, n, unit);
}
