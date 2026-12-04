// SQL for the doctor's visit records. No business rules here.

// ── Diagnoses ────────────────────────────────────────────────────────────
const DIAGNOSIS_COLUMNS = `id, diagnosis_id AS "diagnosisId", name, icd, eye, is_primary AS "isPrimary", created_at AS "createdAt"`;

export async function listDiagnoses(db, visitId) {
  const { rows } = await db.query(
    `SELECT ${DIAGNOSIS_COLUMNS} FROM diagnosis WHERE visit_id = $1 AND deleted_at IS NULL ORDER BY is_primary DESC, created_at`,
    [visitId],
  );
  return rows;
}

export async function insertDiagnosis(db, { visitId, master, eye, isPrimary, userId }) {
  const { rows } = await db.query(
    `INSERT INTO diagnosis (visit_id, diagnosis_id, name, icd, eye, is_primary, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${DIAGNOSIS_COLUMNS}`,
    [visitId, master.id, master.name, master.icd, eye, isPrimary, userId],
  );
  return rows[0];
}

export async function softDeleteDiagnosis(db, { visitId, rowId, userId }) {
  const { rows } = await db.query(
    `UPDATE diagnosis SET deleted_at = now(), deleted_by = $3, is_primary = false
      WHERE id = $2 AND visit_id = $1 AND deleted_at IS NULL
      RETURNING ${DIAGNOSIS_COLUMNS}, (SELECT is_primary FROM diagnosis WHERE id = $2) AS "wasPrimary"`,
    [visitId, rowId, userId],
  );
  return rows[0] ?? null;
}

/** After the primary is removed, the earliest remaining diagnosis becomes primary. */
export async function promoteEarliestDiagnosis(db, visitId) {
  await db.query(
    `UPDATE diagnosis SET is_primary = true
      WHERE id = (SELECT id FROM diagnosis WHERE visit_id = $1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1)`,
    [visitId],
  );
}

// ── Medicines ────────────────────────────────────────────────────────────
const MEDICINE_SELECT = `
  SELECT vm.id, vm.medicine_id AS "medicineId", mm.name, mm.salt, mm.eye_related AS "eyeRelated",
         vm.eye, vm.dose, vm.clash_salt AS "clashSalt", vm.override_reason AS "overrideReason",
         vm.created_at AS "createdAt"
    FROM visit_medicine vm
    JOIN medicine_master mm ON mm.id = vm.medicine_id`;

export async function listMedicines(db, visitId) {
  const { rows } = await db.query(`${MEDICINE_SELECT} WHERE vm.visit_id = $1 AND vm.deleted_at IS NULL ORDER BY vm.created_at`, [visitId]);
  return rows;
}

export async function findMedicineRow(db, { visitId, rowId }) {
  const { rows } = await db.query(`${MEDICINE_SELECT} WHERE vm.id = $2 AND vm.visit_id = $1 AND vm.deleted_at IS NULL`, [visitId, rowId]);
  return rows[0] ?? null;
}

export async function insertMedicine(db, { visitId, medicineId, eye, dose, clashSalt, userId }) {
  const { rows } = await db.query(
    `INSERT INTO visit_medicine (visit_id, medicine_id, eye, dose, clash_salt, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [visitId, medicineId, eye, dose, clashSalt, userId],
  );
  return findMedicineRow(db, { visitId, rowId: rows[0].id });
}

export async function setMedicineOverride(db, { visitId, rowId, clashSalt, reason, userId }) {
  await db.query(
    `UPDATE visit_medicine SET clash_salt = $3, override_reason = $4, overridden_by = $5
      WHERE id = $2 AND visit_id = $1 AND deleted_at IS NULL`,
    [visitId, rowId, clashSalt, reason, userId],
  );
  return findMedicineRow(db, { visitId, rowId });
}

export async function softDeleteMedicine(db, { visitId, rowId, userId }) {
  const { rows } = await db.query(
    `UPDATE visit_medicine SET deleted_at = now(), deleted_by = $3
      WHERE id = $2 AND visit_id = $1 AND deleted_at IS NULL RETURNING id, medicine_id AS "medicineId", clash_salt AS "clashSalt"`,
    [visitId, rowId, userId],
  );
  return rows[0] ?? null;
}

// ── Investigation orders ─────────────────────────────────────────────────
// The GENERAL rate is for display only; billing prices from the bill's bed category.
const ORDER_SELECT = `
  SELECT o.id, o.service_id AS "serviceId", s.code, s.name, s.category, s.department, o.eye,
         r.rate_paise::int AS "generalRatePaise", o.created_at AS "createdAt"
    FROM visit_order o
    JOIN service s ON s.id = o.service_id
    LEFT JOIN rate_list_item r ON r.service_id = s.id AND r.bed_category = 'GENERAL'`;

export async function listOrders(db, visitId) {
  const { rows } = await db.query(`${ORDER_SELECT} WHERE o.visit_id = $1 AND o.deleted_at IS NULL ORDER BY o.created_at`, [visitId]);
  return rows;
}

export async function insertOrder(db, { visitId, serviceId, eye, userId }) {
  const { rows } = await db.query(
    `INSERT INTO visit_order (visit_id, service_id, eye, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
    [visitId, serviceId, eye, userId],
  );
  const { rows: full } = await db.query(`${ORDER_SELECT} WHERE o.id = $1`, [rows[0].id]);
  return full[0];
}

export async function softDeleteOrder(db, { visitId, rowId, userId }) {
  const { rows } = await db.query(
    `UPDATE visit_order SET deleted_at = now(), deleted_by = $3
      WHERE id = $2 AND visit_id = $1 AND deleted_at IS NULL RETURNING id, service_id AS "serviceId", eye`,
    [visitId, rowId, userId],
  );
  return rows[0] ?? null;
}

// ── Surgery advice (one per visit) ───────────────────────────────────────
export async function findAdvice(db, visitId) {
  const { rows } = await db.query(
    `SELECT a.package_service_id AS "packageServiceId", s.code AS "packageCode", s.name AS "packageName",
            a.eye, a.priority, a.note, a.advised_by AS "advisedBy", u.full_name AS "advisedByName", a.updated_at AS "updatedAt"
       FROM surgery_advice a
       JOIN service s ON s.id = a.package_service_id
       JOIN app_user u ON u.id = a.advised_by
      WHERE a.visit_id = $1 AND a.deleted_at IS NULL`,
    [visitId],
  );
  return rows[0] ?? null;
}

export async function upsertAdvice(db, { visitId, packageServiceId, eye, priority, note, userId }) {
  await db.query(
    `INSERT INTO surgery_advice (visit_id, package_service_id, eye, priority, note, advised_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (visit_id) DO UPDATE
        SET package_service_id = EXCLUDED.package_service_id, eye = EXCLUDED.eye, priority = EXCLUDED.priority,
            note = EXCLUDED.note, advised_by = EXCLUDED.advised_by, updated_at = now(), deleted_at = NULL`,
    [visitId, packageServiceId, eye, priority, note, userId],
  );
  return findAdvice(db, visitId);
}

export async function softDeleteAdvice(db, visitId) {
  const { rowCount } = await db.query(
    'UPDATE surgery_advice SET deleted_at = now(), updated_at = now() WHERE visit_id = $1 AND deleted_at IS NULL',
    [visitId],
  );
  return rowCount > 0;
}

// ── Visit-level fields and signing ───────────────────────────────────────
/** Only while not signed; returns null otherwise. */
export async function setReviewDate(db, { visitId, reviewDate, userId }) {
  const { rows } = await db.query(
    `UPDATE visit SET review_date = $2, updated_at = now(), updated_by = $3
      WHERE id = $1 AND status <> 'SIGNED' RETURNING review_date AS "reviewDate"`,
    [visitId, reviewDate, userId],
  );
  return rows[0] ?? null;
}

/**
 * Sign + route, as ONE conditional update: only a visit still in
 * status DOCTOR / stage DOCTOR moves. Returns the row, or null.
 */
export async function signVisit(db, { visitId, toStage, userId }) {
  const { rows } = await db.query(
    `UPDATE visit
        SET status = 'SIGNED', signed_at = now(), signed_by = $3,
            queue_stage = $2, stage_changed_at = now(),
            version = version + 1, updated_at = now(), updated_by = $3
      WHERE id = $1 AND status = 'DOCTOR' AND queue_stage = 'DOCTOR'
      RETURNING id, status, queue_stage AS "queueStage", signed_at AS "signedAt", signed_by AS "signedBy", version`,
    [visitId, toStage, userId],
  );
  return rows[0] ?? null;
}
