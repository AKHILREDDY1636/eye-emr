// Clinical formulas from the assessment (§7), shared by server and client.
// The server's result is authoritative; the client uses the same code only
// to preview values while typing.
//
// Lens powers are done in integer hundredths of a dioptre, so 0.25 steps add
// exactly and there is no float drift (e.g. −2.00 + 2.00 is exactly 0).

/** Dioptres → integer hundredths. */
const toCenti = (x) => Math.round(x * 100);
const fromCenti = (c) => (c === 0 ? 0 : c / 100); // avoid −0

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

/**
 * Near Rx from distance Rx: Near Sph = Dist Sph + Add; Cyl and Axis unchanged.
 * Returns null when there is nothing to compute (no sph or no add).
 */
export function nearRx({ sph, cyl, axis, add }) {
  if (!isNum(sph) || !isNum(add)) return null;
  return {
    sph: fromCenti(toCenti(sph) + toCenti(add)),
    cyl: isNum(cyl) ? fromCenti(toCenti(cyl)) : null,
    axis: isNum(axis) ? axis : null,
  };
}

/** Corrected IOP = IOP + (545 − CCT) × 0.05, rounded to 1 decimal. Null if either is missing. */
export function correctedIop(iop, cct) {
  if (!isNum(iop) || !isNum(cct)) return null;
  // In tenths of mmHg: iop×10 + (545 − cct) × 0.5, then round once.
  const tenths = Math.round(Math.round(iop * 10) + (545 - cct) * 0.5);
  return tenths / 10;
}

/**
 * Plausible ranges (§7 "Flag, don't block"). Outside → flagged, still saved.
 * Add has no range in the spec, so only its 0.25 step is checked.
 */
export const RANGES = {
  sph: { min: -30, max: 30, step: 0.25, label: 'Sph' },
  cyl: { min: -10, max: 10, step: 0.25, label: 'Cyl' },
  add: { step: 0.25, label: 'Add' },
  axis: { min: 0, max: 180, label: 'Axis' },
  iop: { min: 0, max: 80, label: 'IOP' },
  cct: { min: 300, max: 800, label: 'CCT' },
};

const onQuarterStep = (x) => Math.abs(Math.round(x * 100)) % 25 === 0;

/**
 * Flags for one value: [] when fine. Never throws; never blocks saving.
 * `field` is a key of RANGES; `where` labels the location (e.g. 're.sph').
 */
export function valueFlags(field, value, where = field) {
  const r = RANGES[field];
  if (!r || !isNum(value)) return [];
  const flags = [];
  if (r.min !== undefined && (value < r.min || value > r.max)) {
    flags.push({ field: where, code: 'OUT_OF_RANGE', message: `${r.label} ${value} is outside ${r.min} to ${r.max}` });
  }
  if (r.step && !onQuarterStep(value)) {
    flags.push({ field: where, code: 'NOT_QUARTER_STEP', message: `${r.label} ${value} is not in 0.25 steps` });
  }
  return flags;
}

/** Flags for a whole object, e.g. rangeFlags({ sph, cyl, axis, add }, 're'). */
export function rangeFlags(values, prefix) {
  return Object.entries(values ?? {}).flatMap(([k, v]) => valueFlags(k, v, prefix ? `${prefix}.${k}` : k));
}

export const EYE_SITES = ['RE', 'LE', 'BE', 'RE>LE', 'LE>RE', 'NA'];

/** Accepted visual acuity values (typed or quick-picked). */
export const DISTANCE_VA = ['6/5', '6/6', '6/9', '6/12', '6/18', '6/24', '6/36', '6/60', '5/60', '4/60', '3/60', '2/60', '1/60', 'CF', 'HM', 'PL', 'NPL'];
export const NEAR_VA = ['N5', 'N6', 'N8', 'N10', 'N12', 'N18', 'N24', 'N36', 'N48'];
export const VISION_ROWS = ['unaided', 'pinhole', 'withGlasses', 'bcva'];

/** 'Moxifloxacin + Dexamethasone' → ['Moxifloxacin', 'Dexamethasone']. */
export const splitSalts = (salt) =>
  String(salt ?? '')
    .split('+')
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Allergy check by salt (§5: allergies are recorded by salt, so every brand
 * containing it is caught). Returns the first of the medicine's salts that
 * the patient is allergic to (case-insensitive), or null.
 */
export function allergyClash(medicineSalt, allergySalts) {
  const allergic = new Set((allergySalts ?? []).map((s) => s.trim().toLowerCase()));
  return splitSalts(medicineSalt).find((s) => allergic.has(s.toLowerCase())) ?? null;
}
