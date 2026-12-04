// Doctor rules (Step 4): diagnosis, medicines with the allergy check,
// investigation orders, surgery advice, review date, sign & lock, Rx.
//
// Every write: one transaction → lock the visit (assertVisitEditable) →
// refuse a SIGNED visit → write → audit row. The sign-lock trigger repeats
// the signed check in the database.
import { db, withTx } from '../../platform/db/pool.js';
import { writeAudit } from '../../platform/audit/audit.repository.js';
import { AppError, isUniqueViolation } from '../../platform/http/errors.js';
import { allergyClash } from '../../domain/clinical.js';
import { reviewDate as computeReviewDate, todayIST } from '../../domain/dates.js';
import { findDiagnosisMaster, findMedicine, findService } from '../masters/masters.repository.js';
import { listAllergies, lockPatient } from '../patient-history/patient-history.repository.js';
import { getPatient } from '../patients/patients.service.js';
import { findGlassRx } from '../optometry/optometry.repository.js';
import { toGlassRxDto } from '../optometry/glass-rx.dto.js';
import { insertStageLog } from '../visits/visits.repository.js';
import { assertVisitEditable, getVisitState, visitSignedError } from '../visits/visits.service.js';
import {
  findAdvice,
  findMedicineRow,
  insertDiagnosis,
  insertMedicine,
  insertOrder,
  listDiagnoses,
  listMedicines,
  listOrders,
  promoteEarliestDiagnosis,
  setMedicineOverride,
  setReviewDate,
  signVisit,
  softDeleteAdvice,
  softDeleteDiagnosis,
  softDeleteMedicine,
  softDeleteOrder,
  upsertAdvice,
} from './doctor.repository.js';

const notFound = (what) => new AppError(404, 'NOT_FOUND', `${what} not found`);

/** §4 eye rule: eye REQUIRED for an eye-related item, NOT ALLOWED otherwise. */
function assertEyeRule(eyeRelated, eye, label) {
  if (eyeRelated && !eye) throw new AppError(422, 'EYE_REQUIRED', `Choose the eye (RE, LE or BE) for "${label}"`);
  if (!eyeRelated && eye) throw new AppError(422, 'EYE_NOT_ALLOWED', `"${label}" is not eye-related; remove the eye`);
}

const allergySaltsOf = (allergies) => allergies.filter((a) => !a.isNkda).map((a) => a.salt);

/**
 * A medicine as the doctor sees it, with the clash computed against the
 * patient's CURRENT allergies (an allergy recorded after prescribing still
 * shows). `blocking` = clash without a documented override.
 */
function withClash(med, allergySalts) {
  const clashSalt = allergyClash(med.salt, allergySalts);
  return { ...med, clashSalt, blocking: Boolean(clashSalt) && !med.overrideReason };
}

/** Doctor's part of the workup (also used by the printable Rx). */
export async function getDoctorNotes(visitId, allergies) {
  const salts = allergySaltsOf(allergies);
  const [visit, diagnoses, medicines, orders, surgeryAdvice] = await Promise.all([
    getVisitState(visitId),
    listDiagnoses(db, visitId),
    listMedicines(db, visitId),
    listOrders(db, visitId),
    findAdvice(db, visitId),
  ]);
  const meds = medicines.map((m) => withClash(m, salts));
  return {
    diagnoses,
    medicines: meds,
    orders,
    surgeryAdvice,
    reviewDate: visit.reviewDate,
    unresolvedClashes: meds.filter((m) => m.blocking).length,
  };
}

// ── Diagnoses ────────────────────────────────────────────────────────────

export async function addDiagnosis(visitId, { diagnosisId, eye }, { user, requestId }) {
  try {
    return await withTx(async (tx) => {
      // Exclusive: two concurrent adds can't both become "first = primary".
      await assertVisitEditable(tx, visitId, { exclusive: true });
      const master = await findDiagnosisMaster(tx, diagnosisId);
      if (!master || !master.isActive) throw new AppError(422, 'INVALID_DIAGNOSIS', 'Choose a diagnosis from the list');
      assertEyeRule(master.eyeRelated, eye, master.name);
      const isPrimary = (await listDiagnoses(tx, visitId)).length === 0;
      const row = await insertDiagnosis(tx, { visitId, master, eye: eye ?? null, isPrimary, userId: user.id });
      await writeAudit(tx, { userId: user.id, action: 'CREATE', entity: 'diagnosis', entityId: row.id, after: { visitId, ...row }, requestId });
      return row;
    });
  } catch (err) {
    if (isUniqueViolation(err, 'diagnosis_visit_uq')) throw new AppError(409, 'DUPLICATE', 'This diagnosis is already recorded');
    throw err;
  }
}

export async function removeDiagnosis(visitId, rowId, { user, requestId }) {
  return withTx(async (tx) => {
    await assertVisitEditable(tx, visitId, { exclusive: true });
    const row = await softDeleteDiagnosis(tx, { visitId, rowId, userId: user.id });
    if (!row) throw notFound('Diagnosis');
    if (row.wasPrimary) await promoteEarliestDiagnosis(tx, visitId);
    await writeAudit(tx, { userId: user.id, action: 'DELETE', entity: 'diagnosis', entityId: rowId, before: { visitId, ...row }, requestId });
  });
}

// ── Medicines + allergy check ────────────────────────────────────────────

/**
 * Prescribe. The server checks the medicine's salts (split on "+") against
 * the patient's allergy salts. A clash is SAVED (red row) and reported as
 * { clash: true, salt }; it blocks signing until the doctor replaces the
 * medicine (delete + add) or overrides with a reason.
 */
export async function addMedicine(visitId, { medicineId, eye, dose }, { user, requestId }) {
  try {
    return await withTx(async (tx) => {
      const visit = await assertVisitEditable(tx, visitId);
      const med = await findMedicine(tx, medicineId);
      if (!med || !med.isActive) throw new AppError(422, 'INVALID_MEDICINE', 'Choose a medicine from the list');
      assertEyeRule(med.eyeRelated, eye, med.name);
      const salt = allergyClash(med.salt, allergySaltsOf(await listAllergies(tx, visit.patientId)));
      const row = await insertMedicine(tx, {
        visitId,
        medicineId,
        eye: eye ?? null,
        dose: dose ?? med.defaultDose ?? null,
        clashSalt: salt,
        userId: user.id,
      });
      await writeAudit(tx, { userId: user.id, action: 'CREATE', entity: 'visit_medicine', entityId: row.id, after: { visitId, ...row }, requestId });
      return { medicine: { ...row, blocking: Boolean(salt) }, clash: Boolean(salt), salt };
    });
  } catch (err) {
    if (isUniqueViolation(err, 'visit_medicine_uq')) throw new AppError(409, 'DUPLICATE', 'This medicine is already prescribed');
    throw err;
  }
}

/** Override a clash with a documented reason (≥ 5 chars). Only for a medicine that clashes NOW. */
export async function overrideMedicine(visitId, rowId, { overrideReason }, { user, requestId }) {
  return withTx(async (tx) => {
    const visit = await assertVisitEditable(tx, visitId);
    const before = await findMedicineRow(tx, { visitId, rowId });
    if (!before) throw notFound('Medicine');
    const salt = allergyClash(before.salt, allergySaltsOf(await listAllergies(tx, visit.patientId)));
    if (!salt) throw new AppError(422, 'NO_CLASH', 'This medicine has no allergy clash to override');
    const after = await setMedicineOverride(tx, { visitId, rowId, clashSalt: salt, reason: overrideReason, userId: user.id });
    await writeAudit(tx, { userId: user.id, action: 'OVERRIDE_ALLERGY', entity: 'visit_medicine', entityId: rowId, before, after, requestId });
    return { ...after, blocking: false };
  });
}

/** Remove (soft). "Replace" = remove the clashing medicine, then add another. */
export async function removeMedicine(visitId, rowId, { user, requestId }) {
  return withTx(async (tx) => {
    await assertVisitEditable(tx, visitId);
    const row = await softDeleteMedicine(tx, { visitId, rowId, userId: user.id });
    if (!row) throw notFound('Medicine');
    await writeAudit(tx, { userId: user.id, action: 'DELETE', entity: 'visit_medicine', entityId: rowId, before: { visitId, ...row }, requestId });
  });
}

// ── Investigation orders ─────────────────────────────────────────────────

export async function addOrder(visitId, { serviceId, eye }, { user, requestId }) {
  try {
    return await withTx(async (tx) => {
      await assertVisitEditable(tx, visitId);
      const svc = await findService(tx, serviceId);
      if (!svc || !svc.isActive) throw new AppError(422, 'INVALID_SERVICE', 'Choose a service from the list');
      if (svc.type === 'PACKAGE') throw new AppError(422, 'PACKAGE_NOT_ORDERABLE', 'A surgery package is advised, not ordered');
      assertEyeRule(svc.eyeRelated, eye, svc.name);
      const row = await insertOrder(tx, { visitId, serviceId, eye: eye ?? null, userId: user.id });
      await writeAudit(tx, { userId: user.id, action: 'CREATE', entity: 'visit_order', entityId: row.id, after: { visitId, ...row }, requestId });
      return row;
    });
  } catch (err) {
    if (isUniqueViolation(err, 'visit_order_uq')) throw new AppError(409, 'DUPLICATE', 'This investigation is already ordered');
    throw err;
  }
}

export async function removeOrder(visitId, rowId, { user, requestId }) {
  return withTx(async (tx) => {
    await assertVisitEditable(tx, visitId);
    const row = await softDeleteOrder(tx, { visitId, rowId, userId: user.id });
    if (!row) throw notFound('Order');
    await writeAudit(tx, { userId: user.id, action: 'DELETE', entity: 'visit_order', entityId: rowId, before: { visitId, ...row }, requestId });
  });
}

// ── Surgery advice, review date ──────────────────────────────────────────

export async function saveAdvice(visitId, { packageServiceId, eye, priority, note }, { user, requestId }) {
  return withTx(async (tx) => {
    await assertVisitEditable(tx, visitId);
    const svc = await findService(tx, packageServiceId);
    if (!svc || !svc.isActive || svc.type !== 'PACKAGE') throw new AppError(422, 'NOT_A_PACKAGE', 'Choose a surgery package');
    const before = await findAdvice(tx, visitId);
    const after = await upsertAdvice(tx, { visitId, packageServiceId, eye, priority, note: note ?? null, userId: user.id });
    await writeAudit(tx, { userId: user.id, action: before ? 'UPDATE' : 'CREATE', entity: 'surgery_advice', entityId: visitId, before, after, requestId });
    return after;
  });
}

export async function removeAdvice(visitId, { user, requestId }) {
  return withTx(async (tx) => {
    await assertVisitEditable(tx, visitId);
    const before = await findAdvice(tx, visitId);
    if (!before || !(await softDeleteAdvice(tx, visitId))) throw notFound('Surgery advice');
    await writeAudit(tx, { userId: user.id, action: 'DELETE', entity: 'surgery_advice', entityId: visitId, before, requestId });
  });
}

/** Review date = today (IST) + n × unit; default 1 W. */
export async function saveReview(visitId, { n, unit }, { user, requestId }) {
  return withTx(async (tx) => {
    await assertVisitEditable(tx, visitId);
    const date = computeReviewDate(todayIST(), n, unit);
    const row = await setReviewDate(tx, { visitId, reviewDate: date, userId: user.id });
    if (!row) throw visitSignedError();
    await writeAudit(tx, { userId: user.id, action: 'SET_REVIEW', entity: 'visit', entityId: visitId, after: { n, unit, reviewDate: date }, requestId });
    return { reviewDate: row.reviewDate, n, unit };
  });
}

// ── Sign & complete ──────────────────────────────────────────────────────

/**
 * Sign in ONE transaction, locks always taken in the same order
 * (patient → visit) so concurrent signs/allergy edits can't deadlock:
 *  1. lock the patient FOR UPDATE: allergies can't change underneath us
 *  2. lock the visit FOR UPDATE: waits for any in-flight clinical write
 *     (they hold FOR SHARE), and blocks new ones until we commit
 *  3. status must be DOCTOR (SIGNED → 409 VISIT_SIGNED)
 *  4. re-check every medicine against the CURRENT allergies; any clash
 *     without an override → 422 ALLERGY_CLASH listing them
 *  5. SIGNED + route: COUNSELOR if surgery advised, else BILLING
 *     (conditional update), stage log, audit before/after
 */
export async function signVisitAndRoute(visitId, { user, requestId }) {
  const { patientId } = await getVisitState(visitId); // 404 if unknown; patient never changes
  return withTx(async (tx) => {
    await lockPatient(tx, patientId);
    const visit = await assertVisitEditable(tx, visitId, { exclusive: true });
    if (visit.status !== 'DOCTOR') {
      throw new AppError(409, 'VISIT_NOT_READY', 'The optometrist has not sent this patient to the doctor yet');
    }

    const salts = allergySaltsOf(await listAllergies(tx, patientId));
    const clashes = (await listMedicines(tx, visitId))
      .map((m) => withClash(m, salts))
      .filter((m) => m.blocking)
      .map((m) => ({ id: m.id, name: m.name, salt: m.clashSalt }));
    if (clashes.length) {
      throw new AppError(422, 'ALLERGY_CLASH', 'Resolve the allergy clash before signing: replace the medicine or override with a reason', { clashes });
    }

    const advice = await findAdvice(tx, visitId);
    const toStage = advice ? 'COUNSELOR' : 'BILLING';
    const after = await signVisit(tx, { visitId, toStage, userId: user.id });
    if (!after) throw new AppError(409, 'STAGE_CHANGED', 'This visit changed while signing; reload');
    await insertStageLog(tx, { visitId, stage: toStage, userId: user.id });
    await writeAudit(tx, {
      userId: user.id,
      action: 'SIGN',
      entity: 'visit',
      entityId: visitId,
      before: { status: visit.status, queueStage: visit.queueStage },
      after: { status: after.status, queueStage: after.queueStage, signedAt: after.signedAt, surgeryAdvised: Boolean(advice) },
      requestId,
    });
    return { visit: after, routedTo: toStage };
  });
}

// ── Printable prescription ───────────────────────────────────────────────

export async function getRx(visitId) {
  const visit = await getVisitState(visitId);
  const patient = await getPatient(visit.patientId);
  const allergies = await listAllergies(db, visit.patientId);
  const [notes, glass] = await Promise.all([getDoctorNotes(visitId, allergies), findGlassRx(db, visitId)]);
  return {
    patient,
    visit: {
      id: visit.id,
      visitDate: visit.visitDate,
      status: visit.status,
      doctorName: visit.doctorName,
      signedAt: visit.signedAt,
      signedByName: visit.signedByName,
    },
    allergies,
    glassRx: toGlassRxDto(glass),
    diagnoses: notes.diagnoses,
    medicines: notes.medicines.map(({ name, eye, dose, overrideReason, clashSalt }) => ({ name, eye, dose, clashSalt, overrideReason })),
    orders: notes.orders.map(({ name, eye }) => ({ name, eye })),
    surgeryAdvice: notes.surgeryAdvice,
    reviewDate: notes.reviewDate,
  };
}
