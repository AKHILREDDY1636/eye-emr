import { describe, expect, it } from 'vitest';
import { ageFromDob, dobFromAge, isValidIsoDate, todayIST } from '../../src/domain/dates.js';

describe('ageFromDob', () => {
  it('evaluator step 1: born 14-03-1968, on 4 Dec 2026 → 58', () => {
    expect(ageFromDob('1968-03-14', '2026-12-04')).toBe(58);
  });

  it('counts the birthday itself as completed, the day before as not', () => {
    expect(ageFromDob('2000-12-04', '2026-12-04')).toBe(26);
    expect(ageFromDob('2000-12-05', '2026-12-04')).toBe(25);
  });

  it('29 Feb birthdays turn over on 1 Mar in non-leap years', () => {
    expect(ageFromDob('2000-02-29', '2027-02-28')).toBe(26);
    expect(ageFromDob('2000-02-29', '2027-03-01')).toBe(27);
  });

  it('newborn is 0', () => {
    expect(ageFromDob('2026-12-04', '2026-12-04')).toBe(0);
  });
});

describe('dobFromAge', () => {
  it('estimates the same day and month, age years earlier', () => {
    expect(dobFromAge(58, '2026-12-04')).toBe('1968-12-04');
  });

  it('round-trips with ageFromDob, including 29 Feb', () => {
    for (const today of ['2026-12-04', '2028-02-29', '2027-01-01']) {
      for (const age of [0, 1, 30, 58, 100]) {
        expect(ageFromDob(dobFromAge(age, today), today)).toBe(age);
      }
    }
    expect(dobFromAge(1, '2028-02-29')).toBe('2027-02-28');
  });
});

describe('todayIST', () => {
  it('uses Asia/Kolkata, not UTC: 20:00 UTC on 3 Dec is already 4 Dec in India', () => {
    expect(todayIST(new Date('2026-12-03T20:00:00Z'))).toBe('2026-12-04');
    expect(todayIST(new Date('2026-12-03T18:29:59Z'))).toBe('2026-12-03');
    expect(todayIST(new Date('2026-12-03T18:30:00Z'))).toBe('2026-12-04');
  });
});

describe('isValidIsoDate', () => {
  it('accepts real dates and rejects impossible ones or other formats', () => {
    expect(isValidIsoDate('2028-02-29')).toBe(true);
    expect(isValidIsoDate('2027-02-29')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('14-03-1968')).toBe(false);
    expect(isValidIsoDate(undefined)).toBe(false);
  });
});
