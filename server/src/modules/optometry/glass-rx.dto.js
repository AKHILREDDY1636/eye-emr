// Glass Rx row → API shape, with AUTO Near (shared nearRx) and range flags.
// Its own module because both optometry (workup) and doctor (printable Rx) use it.
import { nearRx, rangeFlags } from '../../domain/clinical.js';

const EYES = ['re', 'le'];

export function toGlassRxDto(row) {
  if (!row) return { version: 0, re: emptyEye(), le: emptyEye(), flags: [] };
  const override = row.near_override ?? {};
  const dto = { version: row.version, updatedAt: row.updated_at, flags: [] };
  for (const e of EYES) {
    const dist = { sph: row[`${e}_sph`], cyl: row[`${e}_cyl`], axis: row[`${e}_axis`], add: row[`${e}_add`] };
    const manual = override[e] ?? null;
    dto[e] = { ...dist, near: manual ?? nearRx(dist), nearAuto: !manual };
    dto.flags.push(...rangeFlags(dist, e));
    if (manual) dto.flags.push(...rangeFlags(manual, `${e}.near`));
  }
  return dto;
}

const emptyEye = () => ({ sph: null, cyl: null, axis: null, add: null, near: null, nearAuto: true });

