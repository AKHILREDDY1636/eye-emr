// OPD visit, queue board and overview rules.
import { db, withTx } from '../../platform/db/pool.js';
import { writeAudit } from '../../platform/audit/audit.repository.js';
import { AppError } from '../../platform/http/errors.js';
import { todayIST } from '../../domain/dates.js';
import { getPatient, toPatientDto } from '../patients/patients.service.js';
import { findActiveDoctor } from '../users/users.repository.js';
import {
  findVisitByPatientAndDate,
  findVisitOverview,
  insertStageLog,
  insertVisitIfAbsent,
  listQueue,
  listStageLog,
} from './visits.repository.js';

export const QUEUE_STAGES = ['OPTOM', 'DOCTOR', 'COUNSELOR', 'BILLING', 'DONE'];

/**
 * Create today's OPD visit, idempotently: one visit per patient per IST day.
 * A repeat call (double click, retry, second tab) returns the existing visit
 * with created=false instead of an error, and writes nothing.
 */
export async function createVisit({ patientId, doctorId }, { user, requestId }) {
  await getPatient(patientId); // 404 if unknown
  const visitDate = todayIST();

  return withTx(async (tx) => {
    const doctor = await findActiveDoctor(tx, doctorId);
    if (!doctor) throw new AppError(400, 'INVALID_DOCTOR', 'Choose an active doctor');

    const inserted = await insertVisitIfAbsent(tx, { patientId, doctorId, visitDate, userId: user.id });
    if (!inserted) {
      // READ COMMITTED: this statement sees the row a concurrent caller just committed.
      const existing = await findVisitByPatientAndDate(tx, { patientId, visitDate });
      return { visit: existing, created: false };
    }

    await insertStageLog(tx, { visitId: inserted.id, stage: 'OPTOM', userId: user.id });
    await writeAudit(tx, {
      userId: user.id,
      action: 'CREATE',
      entity: 'visit',
      entityId: inserted.id,
      after: inserted,
      requestId,
    });
    return { visit: inserted, created: true };
  });
}

/** Today's board, grouped by stage, every column present even when empty. */
export async function getQueue() {
  const date = todayIST();
  const rows = await listQueue(db, date);
  const stages = Object.fromEntries(QUEUE_STAGES.map((s) => [s, []]));
  for (const r of rows) stages[r.stage].push(r);
  return { date, generatedAt: new Date().toISOString(), stages };
}

export async function getOverview(visitId) {
  const row = await findVisitOverview(db, visitId);
  if (!row) throw new AppError(404, 'VISIT_NOT_FOUND', 'Visit not found');
  const journey = await listStageLog(db, visitId);

  return {
    patient: toPatientDto({ ...row, id: row.patientId }),
    visit: {
      id: row.id,
      visitDate: row.visitDate,
      status: row.status,
      queueStage: row.queueStage,
      stageChangedAt: row.stageChangedAt,
      reviewDate: row.reviewDate,
      doctor: { id: row.doctorId, fullName: row.doctorName },
      registeredAt: row.createdAt,
      registeredBy: row.createdByName,
    },
    journey, // [{ stage, at, byName }]: when each stage was entered, and by whom
    alerts: [], // allergy and other alerts arrive with Step 3
  };
}
