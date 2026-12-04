// Patient registration and search rules.
import { db, withTx } from '../../platform/db/pool.js';
import { writeAudit } from '../../platform/audit/audit.repository.js';
import { AppError } from '../../platform/http/errors.js';
import { ageFromDob, dobFromAge, todayIST } from '../../domain/dates.js';
import { findDuplicateCandidates, findPatientById, insertPatient, searchPatients } from './patients.repository.js';

/** API shape of a patient. Age is computed for "today" in IST, never stored. */
export function toPatientDto(row, today = todayIST()) {
  return {
    id: row.id,
    uhid: row.uhid,
    firstName: row.firstName,
    lastName: row.lastName,
    fullName: `${row.firstName} ${row.lastName}`.trim(),
    gender: row.gender,
    dob: row.dob,
    dobIsEstimated: row.dobIsEstimated,
    age: ageFromDob(row.dob, today),
    mobile: row.mobile,
  };
}

/**
 * Register a patient.
 * - DOB given → age is derived. Age given → DOB is estimated (dob_is_estimated).
 * - Same mobile + first name already registered → 409 with the candidates,
 *   unless the caller confirms with confirmDuplicate = true. This is a
 *   warning, not a constraint: two people can share a phone and a name.
 */
export async function registerPatient(input, { user, requestId }) {
  const today = todayIST();
  const dob = input.dob ?? dobFromAge(input.age, today);
  const dobIsEstimated = input.dob === undefined;

  return withTx(async (tx) => {
    if (!input.confirmDuplicate) {
      const candidates = await findDuplicateCandidates(tx, input);
      if (candidates.length > 0) {
        throw new AppError(409, 'DUPLICATE_PATIENT_WARNING', 'A patient with this mobile number and first name already exists', {
          candidates: candidates.map((c) => {
            const p = toPatientDto(c, today);
            return { id: p.id, uhid: p.uhid, fullName: p.fullName, age: p.age, gender: p.gender };
          }),
        });
      }
    }

    const row = await insertPatient(tx, {
      firstName: input.firstName,
      lastName: input.lastName,
      gender: input.gender,
      dob,
      dobIsEstimated,
      mobile: input.mobile,
      userId: user.id,
    });
    await writeAudit(tx, {
      userId: user.id,
      action: input.confirmDuplicate ? 'CREATE_CONFIRMED_DUPLICATE' : 'CREATE',
      entity: 'patient',
      entityId: row.id,
      after: row,
      requestId,
    });
    return toPatientDto(row, today);
  });
}

export async function search(q) {
  const today = todayIST();
  return (await searchPatients(db, q)).map((r) => toPatientDto(r, today));
}

export async function getPatient(id) {
  const row = await findPatientById(db, id);
  if (!row) throw new AppError(404, 'PATIENT_NOT_FOUND', 'Patient not found');
  return toPatientDto(row);
}
