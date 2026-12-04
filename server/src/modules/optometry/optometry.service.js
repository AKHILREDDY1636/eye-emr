// Optometrist workup rules (Step 3).
//
// Every write runs in one transaction that first locks the visit FOR SHARE
// and refuses a SIGNED visit (assertVisitEditable); the sign-lock trigger in
// the database repeats that check. Auto-saved single records (vision, Glass Rx)
// use optimistic locking: the client sends the version it last saw.
import { db, withTx } from '../../platform/db/pool.js';
import { writeAudit } from '../../platform/audit/audit.repository.js';
import { AppError, isUniqueViolation } from '../../platform/http/errors.js';
import { todayIST, startDate } from '../../domain/dates.js';
import { correctedIop, nearRx, rangeFlags } from '../../domain/clinical.js';
import { findComplaint } from '../masters/masters.repository.js';
import { getPatient } from '../patients/patients.service.js';
import { getPatientClinical } from '../patient-history/patient-history.service.js';
import { assertVisitEditable, getVisitState } from '../visits/visits.service.js';
import {
  findGlassRx,
  findVision,
  insertComplaint,
  insertGlassRx,
  insertIop,
  insertVision,
  listComplaints,
  listIop,
  softDeleteComplaint,
  updateGlassRx,
  updateVision,
} from './optometry.repository.js';

const staleVersion = (currentVersion) =>
  new AppError(409, 'STALE_VERSION', 'Someone else changed this record. Reload to see the latest version.', { currentVersion });

// ── DTOs (computed values + flags; never stored) ─────────────────────────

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

export function toIopDto(row) {
  const reCorrected = correctedIop(row.reIop, row.reCct);
  const leCorrected = correctedIop(row.leIop, row.leCct);
  return {
    ...row,
    reCorrected,
    leCorrected,
    flags: [
      ...rangeFlags({ iop: row.reIop, cct: row.reCct }, 're'),
      ...rangeFlags({ iop: row.leIop, cct: row.leCct }, 'le'),
    ],
  };
}

// ── Read ─────────────────────────────────────────────────────────────────

/** Everything the optometrist (and later the doctor's Snapshot) shows for a visit. */
export async function getWorkup(visitId) {
  const visit = await getVisitState(visitId);
  const [patient, clinical, complaints, vision, glass, iop] = await Promise.all([
    getPatient(visit.patientId),
    getPatientClinical(visit.patientId),
    listComplaints(db, visitId),
    findVision(db, visitId),
    findGlassRx(db, visitId),
    listIop(db, visitId),
  ]);
  return {
    visit: {
      id: visit.id,
      visitDate: visit.visitDate,
      status: visit.status,
      queueStage: visit.queueStage,
      version: visit.version,
      doctorName: visit.doctorName,
    },
    editable: visit.status !== 'SIGNED',
    patient,
    history: clinical.history,
    allergies: clinical.allergies,
    complaints,
    vision: vision ?? { version: 0, data: {} },
    glassRx: toGlassRxDto(glass),
    iop: iop.map(toIopDto),
  };
}

// ── Complaints ───────────────────────────────────────────────────────────

/**
 * Site (eye) is REQUIRED for an eye-related complaint and NOT ALLOWED for one
 * that isn't. Start date = today − duration (calendar maths, never future).
 * The same complaint twice in one visit → 409 DUPLICATE (also a unique index).
 */
export async function addComplaint(visitId, { complaintId, eye, durationN, durationUnit }, { user, requestId }) {
  try {
    return await withTx(async (tx) => {
      await assertVisitEditable(tx, visitId);
      const master = await findComplaint(tx, complaintId);
      if (!master || !master.isActive) throw new AppError(422, 'INVALID_COMPLAINT', 'Choose a complaint from the list');
      if (master.eyeRelated && !eye) throw new AppError(422, 'EYE_REQUIRED', `Choose the site (eye) for "${master.name}"`);
      if (!master.eyeRelated && eye) throw new AppError(422, 'EYE_NOT_ALLOWED', `"${master.name}" is not eye-related; remove the site`);

      const row = await insertComplaint(tx, {
        visitId,
        complaintId,
        eye: eye ?? null,
        durationN,
        durationUnit,
        startDate: startDate(todayIST(), durationN, durationUnit),
        userId: user.id,
      });
      await writeAudit(tx, { userId: user.id, action: 'CREATE', entity: 'visit_complaint', entityId: row.id, after: { visitId, ...row }, requestId });
      return row;
    });
  } catch (err) {
    if (isUniqueViolation(err, 'visit_complaint_uq')) throw new AppError(409, 'DUPLICATE', 'This complaint is already recorded for this visit');
    throw err;
  }
}

export async function removeComplaint(visitId, complaintRowId, { user, requestId }) {
  return withTx(async (tx) => {
    await assertVisitEditable(tx, visitId);
    const row = await softDeleteComplaint(tx, { visitId, complaintRowId, userId: user.id });
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Complaint not found');
    await writeAudit(tx, { userId: user.id, action: 'DELETE', entity: 'visit_complaint', entityId: complaintRowId, before: { visitId, ...row }, requestId });
  });
}

// ── Optimistic-locked single records ─────────────────────────────────────

/**
 * Shared upsert flow for vision and Glass Rx:
 *   no row yet  → client must send version 0 → INSERT (a concurrent INSERT
 *                 loses on the primary key → 409 STALE_VERSION)
 *   row exists  → UPDATE … WHERE version = $sent; 0 rows → 409 STALE_VERSION
 * The row is read FOR UPDATE first only to capture "before" for the audit.
 */
async function optimisticSave({ visitId, version, find, insert, update, entity, user, requestId }) {
  try {
    return await withTx(async (tx) => {
      await assertVisitEditable(tx, visitId);
      const before = await find(tx);
      let after;
      if (!before) {
        if (version !== 0) throw staleVersion(0);
        after = await insert(tx);
      } else {
        if (before.version !== version) throw staleVersion(before.version);
        after = await update(tx);
        if (!after) throw staleVersion(before.version);
      }
      await writeAudit(tx, { userId: user.id, action: before ? 'UPDATE' : 'CREATE', entity, entityId: visitId, before, after, requestId });
      return after;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw staleVersion(1);
    throw err;
  }
}

export async function saveVision(visitId, { version, data }, { user, requestId }) {
  const row = await optimisticSave({
    visitId,
    version,
    entity: 'vision_reading',
    user,
    requestId,
    find: (tx) => findVision(tx, visitId, { forUpdate: true }),
    insert: (tx) => insertVision(tx, { visitId, data, userId: user.id }),
    update: (tx) => updateVision(tx, { visitId, data, version, userId: user.id }),
  });
  return { version: row.version, data: row.data, updatedAt: row.updatedAt, flags: [] };
}

export async function saveGlassRx(visitId, { version, re, le, nearOverride }, { user, requestId }) {
  const rx = { re, le, nearOverride: nearOverride?.re || nearOverride?.le ? nearOverride : null };
  const row = await optimisticSave({
    visitId,
    version,
    entity: 'glass_rx',
    user,
    requestId,
    find: (tx) => findGlassRx(tx, visitId, { forUpdate: true }),
    insert: (tx) => insertGlassRx(tx, { visitId, rx, userId: user.id }),
    update: (tx) => updateGlassRx(tx, { visitId, rx, version, userId: user.id }),
  });
  return toGlassRxDto(row);
}

// ── IOP ──────────────────────────────────────────────────────────────────

export async function addIop(visitId, body, { user, requestId }) {
  return withTx(async (tx) => {
    await assertVisitEditable(tx, visitId);
    const row = await insertIop(tx, { visitId, ...body, userId: user.id });
    await writeAudit(tx, { userId: user.id, action: 'CREATE', entity: 'iop_reading', entityId: row.id, after: { visitId, ...row }, requestId });
    return toIopDto(row);
  });
}
