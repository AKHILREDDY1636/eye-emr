// Text ↔ number for refraction and IOP inputs. Pure display/parsing only:
// the clinical maths (Near, corrected IOP, flags) comes from @shared/clinical.js.

/** '' → null; 'pl'/'plano' → 0; '+2', '-0.5', '2.25' → number; anything else → NaN. */
export function parsePower(text) {
  const t = String(text ?? '').trim().toLowerCase();
  if (t === '') return null;
  if (t === 'pl' || t === 'plano') return 0;
  return /^[+-]?\d{1,3}(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
}

/** Whole degrees, or null / NaN. */
export function parseAxis(text) {
  const t = String(text ?? '').trim();
  if (t === '') return null;
  return /^\d{1,3}$/.test(t) ? Number(t) : NaN;
}

/** Number with up to one decimal (IOP), or null / NaN. */
export function parseDecimal(text) {
  const t = String(text ?? '').trim();
  if (t === '') return null;
  return /^\d{1,3}(\.\d)?$/.test(t) ? Number(t) : NaN;
}

/** Whole number (CCT µm), or null / NaN. */
export function parseWhole(text) {
  const t = String(text ?? '').trim();
  if (t === '') return null;
  return /^\d{1,4}$/.test(t) ? Number(t) : NaN;
}

/** -0.5 → '-0.50', 2 → '+2.00', 0 → '0.00', null → ''. */
export function formatPower(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '';
  if (n === 0) return '0.00';
  return `${n > 0 ? '+' : '-'}${Math.abs(n).toFixed(2)}`;
}

/** For read-only AUTO values: 0 → 'Plano'. */
export const formatNearSph = (n) => (n === 0 ? 'Plano' : formatPower(n));

export const formatAxis = (n) => (n === null || n === undefined ? '' : String(n));
