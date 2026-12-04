// SQL for patient. No business rules here.

const COLUMNS = `
  id, uhid, first_name AS "firstName", last_name AS "lastName", gender,
  dob, dob_is_estimated AS "dobIsEstimated", mobile, created_at AS "createdAt"`;

export async function insertPatient(db, { firstName, lastName, gender, dob, dobIsEstimated, mobile, userId }) {
  const { rows } = await db.query(
    `INSERT INTO patient (first_name, last_name, gender, dob, dob_is_estimated, mobile, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
     RETURNING ${COLUMNS}`,
    [firstName, lastName, gender, dob, dobIsEstimated, mobile, userId],
  );
  return rows[0];
}

/** Likely duplicates: same mobile and same first name, ignoring case and outer spaces. */
export async function findDuplicateCandidates(db, { mobile, firstName }) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS}
       FROM patient
      WHERE mobile = $1
        AND lower(btrim(first_name)) = lower(btrim($2))
        AND deleted_at IS NULL
      ORDER BY created_at
      LIMIT 10`,
    [mobile, firstName],
  );
  return rows;
}

export async function findPatientById(db, id) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM patient WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return rows[0] ?? null;
}

/** Escape LIKE wildcards so user input is matched literally. */
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Search by UHID (prefix), mobile (prefix) or name (contains).
 * Exact UHID/mobile matches first, then names starting with the term, then the rest.
 */
export async function searchPatients(db, q, limit = 20) {
  const term = likeEscape(q);
  const { rows } = await db.query(
    `SELECT ${COLUMNS}
       FROM patient
      WHERE deleted_at IS NULL
        AND (    uhid ILIKE $1 || '%'
              OR mobile LIKE $1 || '%'
              OR (first_name || ' ' || last_name) ILIKE '%' || $1 || '%')
      ORDER BY
        CASE WHEN upper(uhid) = upper($2) OR mobile = $2 THEN 0
             WHEN (first_name || ' ' || last_name) ILIKE $1 || '%' THEN 1
             ELSE 2 END,
        first_name, last_name, created_at
      LIMIT $3`,
    [term, q, limit],
  );
  return rows;
}
