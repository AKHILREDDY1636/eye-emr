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
