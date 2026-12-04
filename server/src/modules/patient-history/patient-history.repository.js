// SQL for patient_history and patient_allergy (patient-level, carried forward).

const HISTORY_COLUMNS = `id, type, text, relation, created_at AS "createdAt"`;
const ALLERGY_COLUMNS = `id, salt, is_nkda AS "isNkda", created_at AS "createdAt"`;

/** Lock the patient row so concurrent allergy edits are serialised (NKDA vs salts). */
export async function lockPatient(db, patientId) {
  const { rows } = await db.query('SELECT id FROM patient WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [patientId]);
  return rows[0] ?? null;
}

export async function patientExists(db, patientId) {
  const { rows } = await db.query('SELECT 1 FROM patient WHERE id = $1 AND deleted_at IS NULL', [patientId]);
  return rows.length > 0;
}

export async function listHistory(db, patientId) {
  const { rows } = await db.query(
    `SELECT ${HISTORY_COLUMNS} FROM patient_history
      WHERE patient_id = $1 AND deleted_at IS NULL ORDER BY type, created_at`,
    [patientId],
  );
  return rows;
}

export async function insertHistory(db, { patientId, type, text, relation, userId }) {
  const { rows } = await db.query(
    `INSERT INTO patient_history (patient_id, type, text, relation, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING ${HISTORY_COLUMNS}`,
    [patientId, type, text, relation, userId],
  );
  return rows[0];
}

export async function softDeleteHistory(db, { patientId, historyId, userId }) {
  const { rows } = await db.query(
    `UPDATE patient_history SET deleted_at = now(), deleted_by = $3
      WHERE id = $2 AND patient_id = $1 AND deleted_at IS NULL
      RETURNING ${HISTORY_COLUMNS}`,
    [patientId, historyId, userId],
  );
  return rows[0] ?? null;
}

export async function listAllergies(db, patientId) {
  const { rows } = await db.query(
    `SELECT ${ALLERGY_COLUMNS} FROM patient_allergy
      WHERE patient_id = $1 AND deleted_at IS NULL ORDER BY is_nkda DESC, lower(salt)`,
    [patientId],
  );
  return rows;
}

export async function insertAllergy(db, { patientId, salt, isNkda, userId }) {
  const { rows } = await db.query(
    `INSERT INTO patient_allergy (patient_id, salt, is_nkda, created_by)
     VALUES ($1, $2, $3, $4) RETURNING ${ALLERGY_COLUMNS}`,
    [patientId, salt, isNkda, userId],
  );
  return rows[0];
}

export async function softDeleteAllergy(db, { patientId, allergyId, userId }) {
  const { rows } = await db.query(
    `UPDATE patient_allergy SET deleted_at = now(), deleted_by = $3
      WHERE id = $2 AND patient_id = $1 AND deleted_at IS NULL
      RETURNING ${ALLERGY_COLUMNS}`,
    [patientId, allergyId, userId],
  );
  return rows[0] ?? null;
}
