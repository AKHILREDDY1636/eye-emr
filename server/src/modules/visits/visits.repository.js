// SQL for visit and visit_stage_log. No business rules here.

const VISIT_COLUMNS = `
  id, patient_id AS "patientId", doctor_id AS "doctorId", visit_date AS "visitDate",
  status, queue_stage AS "queueStage", stage_changed_at AS "stageChangedAt",
  created_at AS "createdAt", created_by AS "createdBy"`;

/**
 * Insert today's visit unless the patient already has one. Relies on the
 * visit_patient_day_uq constraint, so it is race-free: concurrent callers
 * block on the same key and all but one insert nothing. Returns the new row
 * or null when the visit already existed.
 */
export async function insertVisitIfAbsent(db, { patientId, doctorId, visitDate, userId }) {
  const { rows } = await db.query(
    `INSERT INTO visit (patient_id, doctor_id, visit_date, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $4)
     ON CONFLICT ON CONSTRAINT visit_patient_day_uq DO NOTHING
     RETURNING ${VISIT_COLUMNS}`,
    [patientId, doctorId, visitDate, userId],
  );
  return rows[0] ?? null;
}

export async function findVisitByPatientAndDate(db, { patientId, visitDate }) {
  const { rows } = await db.query(
    `SELECT ${VISIT_COLUMNS} FROM visit WHERE patient_id = $1 AND visit_date = $2`,
    [patientId, visitDate],
  );
  return rows[0] ?? null;
}

/**
 * Lock the visit row FOR SHARE for a clinical write. Many writers can hold it
 * together, but signing (an UPDATE of the visit) waits for them, and they
 * wait for a sign in progress: no write can slip in "during" the sign.
 */
export async function lockVisitForWrite(db, visitId, { exclusive = false } = {}) {
  const { rows } = await db.query(
    `SELECT id, patient_id AS "patientId", status, queue_stage AS "queueStage"
       FROM visit WHERE id = $1 ${exclusive ? 'FOR UPDATE' : 'FOR SHARE'}`,
    [visitId],
  );
  return rows[0] ?? null;
}

/** Plain read of the visit's state (no lock). */
export async function findVisitState(db, visitId) {
  const { rows } = await db.query(
    `SELECT v.id, v.patient_id AS "patientId", v.status, v.queue_stage AS "queueStage",
            v.visit_date AS "visitDate", v.version, v.doctor_id AS "doctorId", d.full_name AS "doctorName",
            v.review_date AS "reviewDate", v.signed_at AS "signedAt", s.full_name AS "signedByName"
       FROM visit v
       JOIN app_user d ON d.id = v.doctor_id
       LEFT JOIN app_user s ON s.id = v.signed_by
      WHERE v.id = $1`,
    [visitId],
  );
  return rows[0] ?? null;
}

/**
 * Optimistic stage transition: succeeds only if the visit is still in
 * `fromStage` (and its clinical status still `fromStatus`). Returns the
 * updated row, or null if someone else moved it first.
 */
export async function transitionVisit(db, { visitId, fromStage, fromStatus, toStage, toStatus, userId }) {
  const { rows } = await db.query(
    `UPDATE visit
        SET queue_stage = $4, status = $5, stage_changed_at = now(),
            version = version + 1, updated_at = now(), updated_by = $6
      WHERE id = $1 AND queue_stage = $2 AND status = $3
      RETURNING ${VISIT_COLUMNS}, version`,
    [visitId, fromStage, fromStatus, toStage, toStatus, userId],
  );
  return rows[0] ?? null;
}

export async function insertStageLog(db, { visitId, stage, userId }) {
  await db.query('INSERT INTO visit_stage_log (visit_id, stage, by_user) VALUES ($1, $2, $3)', [visitId, stage, userId]);
}

/**
 * The whole queue board for one day in ONE query (no N+1): visits joined to
 * patient and doctor, served by the (visit_date, queue_stage) index.
 */
export async function listQueue(db, visitDate) {
  const { rows } = await db.query(
    `SELECT v.id               AS "visitId",
            v.queue_stage      AS "stage",
            v.stage_changed_at AS "stageChangedAt",
            floor(extract(epoch FROM (now() - v.stage_changed_at)) / 60)::int AS "waitingMinutes",
            p.id   AS "patientId",
            p.uhid,
            btrim(p.first_name || ' ' || p.last_name) AS "patientName",
            d.full_name AS "doctorName"
       FROM visit v
       JOIN patient  p ON p.id = v.patient_id
       JOIN app_user d ON d.id = v.doctor_id
      WHERE v.visit_date = $1
      ORDER BY v.stage_changed_at, v.created_at`,
    [visitDate],
  );
  return rows;
}

/** Visit + patient + doctor + creator for the Overview page. */
export async function findVisitOverview(db, visitId) {
  const { rows } = await db.query(
    `SELECT v.id, v.visit_date AS "visitDate", v.status, v.queue_stage AS "queueStage",
            v.stage_changed_at AS "stageChangedAt", v.created_at AS "createdAt",
            v.review_date AS "reviewDate",
            d.id AS "doctorId", d.full_name AS "doctorName",
            c.full_name AS "createdByName",
            p.id AS "patientId", p.uhid, p.first_name AS "firstName", p.last_name AS "lastName",
            p.gender, p.dob, p.dob_is_estimated AS "dobIsEstimated", p.mobile
       FROM visit v
       JOIN patient  p ON p.id = v.patient_id
       JOIN app_user d ON d.id = v.doctor_id
       LEFT JOIN app_user c ON c.id = v.created_by
      WHERE v.id = $1`,
    [visitId],
  );
  return rows[0] ?? null;
}

export async function listStageLog(db, visitId) {
  const { rows } = await db.query(
    `SELECT l.stage, l.at, u.full_name AS "byName"
       FROM visit_stage_log l
       LEFT JOIN app_user u ON u.id = l.by_user
      WHERE l.visit_id = $1
      ORDER BY l.at, l.id`,
    [visitId],
  );
  return rows;
}
