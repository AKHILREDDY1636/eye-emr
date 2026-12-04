// Patient history and drug allergy rules. These belong to the PATIENT, not
// the visit: they show on every visit and are not locked by signing.
import { db, withTx } from '../../platform/db/pool.js';
import { writeAudit } from '../../platform/audit/audit.repository.js';
import { AppError, isUniqueViolation } from '../../platform/http/errors.js';
import { getSettings } from '../masters/masters.repository.js';
import {
  insertAllergy,
  insertHistory,
  listAllergies,
  listHistory,
  lockPatient,
  patientExists,
  softDeleteAllergy,
  softDeleteHistory,
} from './patient-history.repository.js';

const patientNotFound = () => new AppError(404, 'PATIENT_NOT_FOUND', 'Patient not found');

export async function getPatientClinical(patientId) {
  const [history, allergies] = await Promise.all([listHistory(db, patientId), listAllergies(db, patientId)]);
  return { history, allergies };
}

export async function addHistory(patientId, { type, text, relation }, { user, requestId }) {
  if (type === 'FAMILY') {
    const { familyRelations = [] } = await getSettings(db, ['familyRelations']);
    if (familyRelations.length && !familyRelations.includes(relation)) {
      throw new AppError(422, 'INVALID_RELATION', `Relation must be one of: ${familyRelations.join(', ')}`);
    }
  }
  try {
    return await withTx(async (tx) => {
      if (!(await patientExists(tx, patientId))) throw patientNotFound();
      const row = await insertHistory(tx, { patientId, type, text, relation: relation ?? null, userId: user.id });
      await writeAudit(tx, { userId: user.id, action: 'CREATE', entity: 'patient_history', entityId: row.id, after: { patientId, ...row }, requestId });
      return row;
    });
  } catch (err) {
    if (isUniqueViolation(err, 'patient_history_uq')) throw new AppError(409, 'DUPLICATE', 'This history entry is already recorded');
    throw err;
  }
}

export async function removeHistory(patientId, historyId, { user, requestId }) {
  return withTx(async (tx) => {
    const row = await softDeleteHistory(tx, { patientId, historyId, userId: user.id });
    if (!row) throw new AppError(404, 'NOT_FOUND', 'History entry not found');
    await writeAudit(tx, { userId: user.id, action: 'DELETE', entity: 'patient_history', entityId: historyId, before: { patientId, ...row }, requestId });
  });
}

/**
 * Record a drug allergy by salt, or an explicit NKDA. The patient row is
 * locked FOR UPDATE so two concurrent edits can't leave both NKDA and a salt.
 */
export async function addAllergy(patientId, { salt, nkda }, { user, requestId }) {
  try {
    return await withTx(async (tx) => {
      if (!(await lockPatient(tx, patientId))) throw patientNotFound();
      const current = await listAllergies(tx, patientId);

      if (nkda) {
        if (current.some((a) => a.isNkda)) throw new AppError(409, 'DUPLICATE', 'NKDA is already recorded');
        if (current.length > 0) {
          throw new AppError(409, 'ALLERGY_CONFLICT', 'Remove the recorded allergies before marking NKDA');
        }
      } else {
        if (current.some((a) => a.isNkda)) {
          throw new AppError(409, 'ALLERGY_CONFLICT', 'Patient is marked NKDA. Remove NKDA before adding an allergy');
        }
        if (current.some((a) => a.salt.toLowerCase() === salt.toLowerCase())) {
          throw new AppError(409, 'DUPLICATE', 'This allergy is already recorded');
        }
      }

      const row = await insertAllergy(tx, { patientId, salt: nkda ? null : salt, isNkda: Boolean(nkda), userId: user.id });
      await writeAudit(tx, { userId: user.id, action: 'CREATE', entity: 'patient_allergy', entityId: row.id, after: { patientId, ...row }, requestId });
      return row;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError(409, 'DUPLICATE', 'This allergy is already recorded');
    throw err;
  }
}

export async function removeAllergy(patientId, allergyId, { user, requestId }) {
  return withTx(async (tx) => {
    if (!(await lockPatient(tx, patientId))) throw patientNotFound();
    const row = await softDeleteAllergy(tx, { patientId, allergyId, userId: user.id });
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Allergy not found');
    await writeAudit(tx, { userId: user.id, action: 'DELETE', entity: 'patient_allergy', entityId: allergyId, before: { patientId, ...row }, requestId });
  });
}
