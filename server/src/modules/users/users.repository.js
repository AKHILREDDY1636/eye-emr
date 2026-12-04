// SQL for app_user. Repositories hold SQL only, with no business rules.
// Every function takes `db` (pool or transaction client) first.

const PUBLIC_COLUMNS = `id, username, full_name AS "fullName", role_code AS role, is_active AS "isActive"`;

/** For login only: the one query that returns password_hash. */
export async function findUserForLogin(db, username) {
  const { rows } = await db.query(
    `SELECT ${PUBLIC_COLUMNS}, password_hash AS "passwordHash"
       FROM app_user
      WHERE username = $1 AND deleted_at IS NULL`,
    [username],
  );
  return rows[0] ?? null;
}

export async function findActiveUserById(db, id) {
  // A malformed id (not a uuid) simply finds nothing, instead of a pg cast error.
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { rows } = await db.query(
    `SELECT ${PUBLIC_COLUMNS}
       FROM app_user
      WHERE id = $1 AND is_active AND deleted_at IS NULL`,
    [id],
  );
  return rows[0] ?? null;
}

export async function recordLogin(db, id) {
  await db.query('UPDATE app_user SET last_login_at = now() WHERE id = $1', [id]);
}

/**
 * Insert or update a seeded user by username. Returns the public row plus
 * `inserted` (true when the row was created by this call).
 */
export async function upsertSeedUser(db, { username, fullName, role, passwordHash }) {
  const { rows } = await db.query(
    `INSERT INTO app_user (username, full_name, role_code, password_hash)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (username) DO UPDATE
        SET full_name = EXCLUDED.full_name,
            role_code = EXCLUDED.role_code,
            password_hash = EXCLUDED.password_hash,
            is_active = true,
            deleted_at = NULL,
            updated_at = now()
     RETURNING ${PUBLIC_COLUMNS}, (xmax = 0) AS inserted`,
    [username, fullName, role, passwordHash],
  );
  return rows[0];
}

/** Active doctors, for the OPD visit form. */
export async function listActiveDoctors(db) {
  const { rows } = await db.query(
    `SELECT id, full_name AS "fullName"
       FROM app_user
      WHERE role_code = 'DOCTOR' AND is_active AND deleted_at IS NULL
      ORDER BY full_name`,
  );
  return rows;
}

/** The user if they are an active DOCTOR, else null. */
export async function findActiveDoctor(db, id) {
  const { rows } = await db.query(
    `SELECT id, full_name AS "fullName"
       FROM app_user
      WHERE id = $1 AND role_code = 'DOCTOR' AND is_active AND deleted_at IS NULL`,
    [id],
  );
  return rows[0] ?? null;
}
