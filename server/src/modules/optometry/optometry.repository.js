// SQL for the optometrist's visit records. No business rules here.
// Clinical numerics are returned as float8: every stored value has ≤ 2
// decimals, which doubles represent exactly enough for display and maths
// (the formulas in /shared work in integer hundredths/tenths anyway).

// ── Complaints ───────────────────────────────────────────────────────────
const COMPLAINT_SELECT = `
  SELECT vc.id, vc.complaint_id AS "complaintId", cm.name, cm.eye_related AS "eyeRelated",
         vc.eye, vc.duration_n AS "durationN", vc.duration_unit AS "durationUnit",
         vc.start_date AS "startDate", vc.created_at AS "createdAt"
    FROM visit_complaint vc
    JOIN complaint_master cm ON cm.id = vc.complaint_id`;

export async function listComplaints(db, visitId) {
  const { rows } = await db.query(`${COMPLAINT_SELECT} WHERE vc.visit_id = $1 AND vc.deleted_at IS NULL ORDER BY vc.created_at`, [visitId]);
  return rows;
}

export async function insertComplaint(db, { visitId, complaintId, eye, durationN, durationUnit, startDate, userId }) {
  const { rows } = await db.query(
    `INSERT INTO visit_complaint (visit_id, complaint_id, eye, duration_n, duration_unit, start_date, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [visitId, complaintId, eye, durationN, durationUnit, startDate, userId],
  );
  const { rows: full } = await db.query(`${COMPLAINT_SELECT} WHERE vc.id = $1`, [rows[0].id]);
  return full[0];
}

export async function softDeleteComplaint(db, { visitId, complaintRowId, userId }) {
  const { rows } = await db.query(
    `UPDATE visit_complaint SET deleted_at = now(), deleted_by = $3
      WHERE id = $2 AND visit_id = $1 AND deleted_at IS NULL
      RETURNING id, complaint_id AS "complaintId", eye, duration_n AS "durationN", duration_unit AS "durationUnit"`,
    [visitId, complaintRowId, userId],
  );
  return rows[0] ?? null;
}

// ── Vision (one jsonb document per visit) ─────────────────────────────────
export async function findVision(db, visitId, { forUpdate = false } = {}) {
  const { rows } = await db.query(
    `SELECT data, version, updated_at AS "updatedAt" FROM vision_reading WHERE visit_id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`,
    [visitId],
  );
  return rows[0] ?? null;
}

export async function insertVision(db, { visitId, data, userId }) {
  const { rows } = await db.query(
    `INSERT INTO vision_reading (visit_id, data, updated_by) VALUES ($1, $2, $3)
     RETURNING data, version, updated_at AS "updatedAt"`,
    [visitId, JSON.stringify(data), userId],
  );
  return rows[0];
}

/** Optimistic update: only if the stored version is still `version`. */
export async function updateVision(db, { visitId, data, version, userId }) {
  const { rows } = await db.query(
    `UPDATE vision_reading SET data = $2, version = version + 1, updated_at = now(), updated_by = $4
      WHERE visit_id = $1 AND version = $3
      RETURNING data, version, updated_at AS "updatedAt"`,
    [visitId, JSON.stringify(data), version, userId],
  );
  return rows[0] ?? null;
}

// ── Glass Rx (one row per visit) ─────────────────────────────────────────
const GLASS_COLUMNS = `
  re_sph::float8 AS re_sph, re_cyl::float8 AS re_cyl, re_axis, re_add::float8 AS re_add,
  le_sph::float8 AS le_sph, le_cyl::float8 AS le_cyl, le_axis, le_add::float8 AS le_add,
  near_override, version, updated_at`;

export async function findGlassRx(db, visitId, { forUpdate = false } = {}) {
  const { rows } = await db.query(`SELECT ${GLASS_COLUMNS} FROM glass_rx WHERE visit_id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`, [visitId]);
  return rows[0] ?? null;
}

const glassParams = ({ re, le, nearOverride }) => [
  re.sph, re.cyl, re.axis, re.add,
  le.sph, le.cyl, le.axis, le.add,
  nearOverride ? JSON.stringify(nearOverride) : null,
];

export async function insertGlassRx(db, { visitId, rx, userId }) {
  const { rows } = await db.query(
    `INSERT INTO glass_rx (visit_id, re_sph, re_cyl, re_axis, re_add, le_sph, le_cyl, le_axis, le_add, near_override, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING ${GLASS_COLUMNS}`,
    [visitId, ...glassParams(rx), userId],
  );
  return rows[0];
}

export async function updateGlassRx(db, { visitId, rx, version, userId }) {
  const { rows } = await db.query(
    `UPDATE glass_rx
        SET re_sph = $2, re_cyl = $3, re_axis = $4, re_add = $5,
            le_sph = $6, le_cyl = $7, le_axis = $8, le_add = $9,
            near_override = $10, version = version + 1, updated_at = now(), updated_by = $12
      WHERE visit_id = $1 AND version = $11
      RETURNING ${GLASS_COLUMNS}`,
    [visitId, ...glassParams(rx), version, userId],
  );
  return rows[0] ?? null;
}

// ── IOP (timed rows) ─────────────────────────────────────────────────────
const IOP_COLUMNS = `
  id, taken_at AS "takenAt", method,
  re_iop::float8 AS "reIop", le_iop::float8 AS "leIop", re_cct AS "reCct", le_cct AS "leCct"`;

export async function listIop(db, visitId) {
  const { rows } = await db.query(
    `SELECT ${IOP_COLUMNS} FROM iop_reading WHERE visit_id = $1 AND deleted_at IS NULL ORDER BY taken_at, id`,
    [visitId],
  );
  return rows;
}

export async function insertIop(db, { visitId, method, reIop, leIop, reCct, leCct, userId }) {
  const { rows } = await db.query(
    `INSERT INTO iop_reading (visit_id, method, re_iop, le_iop, re_cct, le_cct, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${IOP_COLUMNS}`,
    [visitId, method, reIop, leIop, reCct, leCct, userId],
  );
  return rows[0];
}
