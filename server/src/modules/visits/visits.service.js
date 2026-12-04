// OPD visit, queue board and overview rules.
import { db, withTx } from '../../platform/db/pool.js';
import { writeAudit } from '../../platform/audit/audit.repository.js';
import { AppError } from '../../platform/http/errors.js';
import { todayIST } from '../../domain/dates.js';
import { getPatient, toPatientDto } from '../patients/patients.service.js';
import { findActiveDoctor } from '../users/users.repository.js';
import {
  findVisitState,
  lockVisitForWrite,
  transitionVisit,
  findVisitByPatientAndDate,
  findVisitOverview,
  insertStageLog,
  insertVisitIfAbsent,
  listQueue,
  listStageLog,
} from './visits.repository.js';

export const QUEUE_STAGES = ['OPTOM', 'DOCTOR', 'COUNSELOR', 'BILLING', 'DONE'];

export const visitSignedError = () => new AppError(409, 'VISIT_SIGNED', 'Visit is signed; clinical data is read-only');

/**
 * For every clinical write on a visit: inside the caller's transaction, lock
 * the visit FOR SHARE (or FOR UPDATE with { exclusive: true }, to serialise
 * writes that depend on each other, e.g. "first diagnosis is primary") and
 * refuse if it is signed. Returns the visit state.
 * (The sign-lock trigger repeats this check in the database.)
 */
export async function assertVisitEditable(tx, visitId, { exclusive = false } = {}) {
  const visit = await lockVisitForWrite(tx, visitId, { exclusive });
  if (!visit) throw new AppError(404, 'VISIT_NOT_FOUND', 'Visit not found');
  if (visit.status === 'SIGNED') throw visitSignedError();
  return visit;
}

/** Read-only access to a visit's state; 404 if unknown. */
export async function getVisitState(visitId) {
  const visit = await findVisitState(db, visitId);
  if (!visit) throw new AppError(404, 'VISIT_NOT_FOUND', 'Visit not found');
  return visit;
}

/**
 * Optometrist hand-off: OPTOM → DOCTOR (both status and queue stage) as one
 * conditional UPDATE. A second click, or a race with another tab, finds the
 * visit no longer in OPTOM and gets 409 STAGE_CHANGED instead of a double move.
 */
export async function sendToDoctor(visitId, { user, requestId }) {
  return withTx(async (tx) => {
    const before = await findVisitState(tx, visitId);
    if (!before) throw new AppError(404, 'VISIT_NOT_FOUND', 'Visit not found');
    if (before.status === 'SIGNED') throw visitSignedError();

    const after = await transitionVisit(tx, {
      visitId,
      fromStage: 'OPTOM',
      fromStatus: 'OPTOM',
      toStage: 'DOCTOR',
      toStatus: 'DOCTOR',
      userId: user.id,
    });
    if (!after) throw new AppError(409, 'STAGE_CHANGED', 'This patient has already moved on from the optometrist');

    await insertStageLog(tx, { visitId, stage: 'DOCTOR', userId: user.id });
    await writeAudit(tx, {
      userId: user.id,
      action: 'SEND_TO_DOCTOR',
      entity: 'visit',
      entityId: visitId,
      before: { status: before.status, queueStage: before.queueStage },
      after: { status: after.status, queueStage: after.queueStage },
      requestId,
    });
    return { visit: after };
  });
}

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
