// /shared formulas: the exact code the server enforces and the client previews.
import { describe, expect, it } from 'vitest';
import { correctedIop, nearRx, rangeFlags, valueFlags } from '../../../shared/clinical.js';
import { addCalendar, startDate } from '../../../shared/dates.js';

describe('nearRx (Near Sph = Dist Sph + Add; Cyl, Axis unchanged)', () => {
  it('PDF example RE −2.00/−0.50×180 Add +2.00 → Plano/−0.50×180', () => {
    expect(nearRx({ sph: -2, cyl: -0.5, axis: 180, add: 2 })).toEqual({ sph: 0, cyl: -0.5, axis: 180 });
    expect(Object.is(nearRx({ sph: -2, cyl: 0, axis: 0, add: 2 }).sph, -0)).toBe(false); // Plano, never −0
  });

  it('PDF example LE +1.50/−0.75×90 Add +2.00 → +3.50/−0.75×90', () => {
    expect(nearRx({ sph: 1.5, cyl: -0.75, axis: 90, add: 2 })).toEqual({ sph: 3.5, cyl: -0.75, axis: 90 });
  });

  it('has no float drift on quarter steps', () => {
    // 0.1-style drift would show here: −0.75 + 0.25 + … in plain floats
    expect(nearRx({ sph: -0.75, cyl: null, axis: null, add: 2.25 }).sph).toBe(1.5);
    expect(nearRx({ sph: 0.35, cyl: null, axis: null, add: 0.7 }).sph).toBe(1.05);
  });

  it('returns null without Sph or Add', () => {
    expect(nearRx({ sph: -2, cyl: -0.5, axis: 180, add: null })).toBeNull();
    expect(nearRx({ sph: null, cyl: null, axis: null, add: 2 })).toBeNull();
  });
});

describe('correctedIop = IOP + (545 − CCT) × 0.05, 1 decimal', () => {
  it('PDF examples: 18 / 585 → 16.0; 22 / 505 → 24.0', () => {
    expect(correctedIop(18, 585)).toBe(16);
    expect(correctedIop(22, 505)).toBe(24);
  });

  it('rounds to one decimal and handles missing values', () => {
    expect(correctedIop(15, 540)).toBe(15.3); // 15 + 0.25 = 15.25 → 15.3
    expect(correctedIop(17.5, 545)).toBe(17.5);
    expect(correctedIop(18, null)).toBeNull();
    expect(correctedIop(null, 540)).toBeNull();
  });
});

describe('startDate = today − n D/W/M/Y (calendar)', () => {
  it('evaluator step 4: 6 M before 4 Dec 2026 → 4 Jun 2026', () => {
    expect(startDate('2026-12-04', 6, 'M')).toBe('2026-06-04');
  });

  it('days, weeks, years; clamps month ends; never in the future', () => {
    expect(startDate('2026-12-04', 2, 'W')).toBe('2026-11-20');
    expect(startDate('2026-03-01', 1, 'D')).toBe('2026-02-28');
    expect(startDate('2026-03-31', 1, 'M')).toBe('2026-02-28');
    expect(startDate('2028-02-29', 1, 'Y')).toBe('2027-02-28');
    expect(startDate('2026-12-04', 0, 'D')).toBe('2026-12-04');
    expect(() => startDate('2026-12-04', -1, 'D')).toThrow();
    expect(() => startDate('2026-12-04', 1.5, 'D')).toThrow();
    expect(() => startDate('2026-12-04', 1, 'X')).toThrow();
  });

  it('addCalendar crosses year boundaries both ways', () => {
    expect(addCalendar('2026-01-15', -1, 'M')).toBe('2025-12-15');
    expect(addCalendar('2026-12-31', 1, 'D')).toBe('2027-01-01');
  });
});

describe('range flags (flag, never block)', () => {
  it('evaluator step 7: Sph +35 is flagged', () => {
    expect(valueFlags('sph', 35)).toEqual([expect.objectContaining({ code: 'OUT_OF_RANGE', field: 'sph' })]);
  });

  it('flags each limit from §7 and non-quarter steps; in-range values are clean', () => {
    expect(rangeFlags({ sph: -2, cyl: -0.5, axis: 180, add: 2 }, 're')).toEqual([]);
    expect(rangeFlags({ cyl: -10.25 }).map((f) => f.code)).toEqual(['OUT_OF_RANGE']);
    expect(rangeFlags({ axis: 181 }).map((f) => f.code)).toEqual(['OUT_OF_RANGE']);
    expect(rangeFlags({ iop: 81, cct: 299 }).map((f) => f.field)).toEqual(['iop', 'cct']);
    expect(rangeFlags({ cct: 800, iop: 0 })).toEqual([]);
    expect(rangeFlags({ sph: -2.1 }, 'le')).toEqual([expect.objectContaining({ field: 'le.sph', code: 'NOT_QUARTER_STEP' })]);
    expect(rangeFlags({ sph: null, axis: undefined })).toEqual([]);
  });
});
