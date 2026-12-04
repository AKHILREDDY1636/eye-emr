// SQL for clinical masters and app settings. No business rules here.

/** Escape LIKE wildcards so user input is matched literally. */
export const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const COMPLAINT_COLUMNS = `id, name, eye_related AS "eyeRelated", is_default AS "isDefault"`;

/**
 * Type-ahead over active complaints. Empty q → the isDefault items.
 * Otherwise: names starting with q first, then names containing q,
 * alphabetical within each group.
 */
export async function searchComplaints(db, q, limit = 20) {
  if (!q) {
    const { rows } = await db.query(
      `SELECT ${COMPLAINT_COLUMNS} FROM complaint_master
        WHERE is_active AND is_default ORDER BY name LIMIT $1`,
      [limit],
    );
    return rows;
  }
  const { rows } = await db.query(
    `SELECT ${COMPLAINT_COLUMNS} FROM complaint_master
      WHERE is_active AND name ILIKE '%' || $1 || '%'
      ORDER BY (name ILIKE $1 || '%') DESC, name
      LIMIT $2`,
    [likeEscape(q), limit],
  );
  return rows;
}

export async function findComplaint(db, id) {
  const { rows } = await db.query(`SELECT ${COMPLAINT_COLUMNS}, is_active AS "isActive" FROM complaint_master WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

/**
 * Distinct salts from the medicine master: 'Moxifloxacin + Dexamethasone'
 * contributes both. Starts-with matches first.
 */
export async function searchSalts(db, q, limit = 20) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (lower(s.salt)) s.salt
       FROM medicine_master m,
            LATERAL (SELECT btrim(x) AS salt FROM regexp_split_to_table(m.salt, '\\s*\\+\\s*') x) s
      WHERE m.is_active AND s.salt <> '' AND ($1 = '' OR s.salt ILIKE '%' || $1 || '%')
      ORDER BY lower(s.salt)`,
    [likeEscape(q ?? '')],
  );
  const term = (q ?? '').toLowerCase();
  const startsFirst = (s) => (term && s.toLowerCase().startsWith(term) ? 0 : 1);
  return rows
    .map((r) => r.salt)
    .sort((a, b) => startsFirst(a) - startsFirst(b) || a.localeCompare(b))
    .slice(0, limit);
}

export async function getSettings(db, keys) {
  const { rows } = await db.query('SELECT key, value FROM app_setting WHERE key = ANY($1)', [keys]);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

// ── Seed upserts (idempotent by normalised name) ─────────────────────────

export async function upsertComplaint(db, { name, eyeRelated, isDefault }) {
  const { rows } = await db.query(
    `INSERT INTO complaint_master (name, eye_related, is_default)
     VALUES ($1, $2, $3)
     ON CONFLICT (norm_name(name)) DO UPDATE
        SET name = EXCLUDED.name, eye_related = EXCLUDED.eye_related,
            is_default = EXCLUDED.is_default, is_active = true, updated_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [name, eyeRelated, isDefault],
  );
  return rows[0];
}

export async function upsertMedicine(db, { name, salt, eyeRelated, defaultDose, isDefault }) {
  const { rows } = await db.query(
    `INSERT INTO medicine_master (name, salt, eye_related, default_dose, is_default)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (norm_name(name)) DO UPDATE
        SET name = EXCLUDED.name, salt = EXCLUDED.salt, eye_related = EXCLUDED.eye_related,
            default_dose = EXCLUDED.default_dose, is_default = EXCLUDED.is_default,
            is_active = true, updated_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [name, salt, eyeRelated, defaultDose ?? null, isDefault],
  );
  return rows[0];
}

export async function upsertSetting(db, key, value) {
  await db.query(
    `INSERT INTO app_setting (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

// ── Step 4: diagnoses, medicines, services ───────────────────────────────

/** Name contains q, or ICD starts with q. Starts-with (name or ICD) first. */
export async function searchDiagnoses(db, q, limit = 20) {
  const { rows } = await db.query(
    `SELECT id, name, icd, eye_related AS "eyeRelated"
       FROM diagnosis_master
      WHERE is_active AND ($1 = '' OR name ILIKE '%' || $1 || '%' OR icd ILIKE $1 || '%')
      ORDER BY (name ILIKE $1 || '%' OR icd ILIKE $1 || '%') DESC, name
      LIMIT $2`,
    [likeEscape(q ?? ''), limit],
  );
  return rows;
}

export async function findDiagnosisMaster(db, id) {
  const { rows } = await db.query(
    `SELECT id, name, icd, eye_related AS "eyeRelated", is_active AS "isActive" FROM diagnosis_master WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

const MEDICINE_COLUMNS = `id, name, salt, eye_related AS "eyeRelated", default_dose AS "defaultDose", is_default AS "isDefault"`;

/** Empty q → default items. Otherwise starts-with first, then contains; defaults first within each. */
export async function searchMedicines(db, q, limit = 20) {
  const { rows } = await db.query(
    `SELECT ${MEDICINE_COLUMNS}
       FROM medicine_master
      WHERE is_active AND ($1 = '' AND is_default OR $1 <> '' AND (name ILIKE '%' || $1 || '%' OR salt ILIKE '%' || $1 || '%'))
      ORDER BY (name ILIKE $1 || '%') DESC, is_default DESC, name
      LIMIT $2`,
    [likeEscape(q ?? ''), limit],
  );
  return rows;
}

export async function findMedicine(db, id) {
  const { rows } = await db.query(`SELECT ${MEDICINE_COLUMNS}, is_active AS "isActive" FROM medicine_master WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

const SERVICE_COLUMNS = `s.id, s.code, s.name, s.department, s.category, s.type, s.eye_related AS "eyeRelated"`;

/**
 * Add Services picker: search name, code, category or department.
 * `type` filters exactly; `orderable` hides PACKAGE (investigations only).
 * Includes the GENERAL rate (paise) for display.
 */
export async function searchServices(db, { q = '', type, orderable = false, limit = 30 }) {
  const { rows } = await db.query(
    `SELECT ${SERVICE_COLUMNS}, r.rate_paise::int AS "generalRatePaise"
       FROM service s
       LEFT JOIN rate_list_item r ON r.service_id = s.id AND r.bed_category = 'GENERAL'
      WHERE s.is_active
        AND ($1 = '' OR s.name ILIKE '%' || $1 || '%' OR s.code ILIKE $1 || '%'
             OR s.category ILIKE '%' || $1 || '%' OR s.department ILIKE '%' || $1 || '%')
        AND ($2::text IS NULL OR s.type = $2)
        AND (NOT $3 OR s.type <> 'PACKAGE')
      ORDER BY (s.name ILIKE $1 || '%' OR s.code ILIKE $1 || '%') DESC, s.name
      LIMIT $4`,
    [likeEscape(q), type ?? null, orderable, limit],
  );
  return rows;
}

export async function findService(db, id) {
  const { rows } = await db.query(`SELECT ${SERVICE_COLUMNS}, s.is_active AS "isActive" FROM service s WHERE s.id = $1`, [id]);
  return rows[0] ?? null;
}

// Seed loaders. Diagnoses and bed categories are upserted (reference data).
// Services and their RATES are insert-only: once loaded, the price list
// belongs to the admin (Step 7), and re-running the seed must never undo a
// price change.
export async function upsertDiagnosis(db, { name, icd, eyeRelated }) {
  const { rows } = await db.query(
    `INSERT INTO diagnosis_master (name, icd, eye_related) VALUES ($1, $2, $3)
     ON CONFLICT (norm_name(name)) DO UPDATE
        SET name = EXCLUDED.name, icd = EXCLUDED.icd, eye_related = EXCLUDED.eye_related, updated_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [name, icd ?? null, eyeRelated],
  );
  return rows[0];
}

export async function upsertBedCategory(db, { code, name, sort }) {
  const { rows } = await db.query(
    `INSERT INTO bed_category (code, name, sort) VALUES ($1, $2, $3)
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, sort = EXCLUDED.sort
     RETURNING (xmax = 0) AS inserted`,
    [code, name, sort],
  );
  return rows[0];
}

/** Insert the service and any missing rates; never overwrite existing ones. */
export async function insertServiceWithRates(db, s) {
  const ins = await db.query(
    `INSERT INTO service (code, name, department, category, type, eye_related, rate_editable)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (norm_name(code)) DO NOTHING
     RETURNING id`,
    [s.code, s.name, s.department, s.category, s.type, s.eyeRelated, s.rateEditable],
  );
  const inserted = ins.rows.length > 0;
  const id = inserted ? ins.rows[0].id : (await db.query('SELECT id FROM service WHERE norm_name(code) = norm_name($1)', [s.code])).rows[0].id;
  let rates = 0;
  for (const [bed, paise] of Object.entries(s.ratesPaise)) {
    const r = await db.query(
      `INSERT INTO rate_list_item (service_id, bed_category, rate_paise, max_discount_pct)
       VALUES ($1, $2, $3, $4) ON CONFLICT (service_id, bed_category) DO NOTHING`,
      [id, bed, paise, s.maxDiscountPct],
    );
    rates += r.rowCount;
  }
  return { inserted, rates };
}
