// Append-only audit trail. Call writeAudit with the SAME `db` (transaction
// client) as the change it records, so the change and its audit row commit
// or roll back together.
const SECRET_KEYS = new Set(['password', 'passwordhash', 'password_hash', 'token']);

/** Deep-copy a value, replacing secret fields so they never reach audit_log. */
export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEYS.has(k.toLowerCase()) ? '[REDACTED]' : redact(v)]),
    );
  }
  return value;
}

export async function writeAudit(db, { userId = null, action, entity, entityId = null, before = null, after = null, requestId = null }) {
  await db.query(
    `INSERT INTO audit_log (user_id, action, entity, entity_id, before, after, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      userId,
      action,
      entity,
      entityId,
      before === null ? null : JSON.stringify(redact(before)),
      after === null ? null : JSON.stringify(redact(after)),
      requestId,
    ],
  );
}
