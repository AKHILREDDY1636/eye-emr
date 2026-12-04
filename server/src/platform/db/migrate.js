// Forward-only SQL migrations.
//
// Files: server/migrations/NNN_description.sql, applied in name order.
// Each file runs in its own transaction together with its bookkeeping row in
// schema_migrations, so a migration is either fully applied or not at all.
//
// Concurrency: pg_advisory_xact_lock serialises two deploys migrating at the
// same time. A *transaction*-scoped lock is used (not a session lock) because
// Neon's pooled endpoint is PgBouncer in transaction mode, where session-level
// state does not survive between transactions.
//
// Safety: a sha256 checksum of every applied file is stored. If an applied
// file is edited later, migrate refuses to run: change schema with a NEW file.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPool } from './pool.js';

const MIGRATIONS_DIR = new URL('../../../migrations/', import.meta.url);
const LOCK_KEY = 4_217_001; // arbitrary constant, unique to this app's migrations
const FILE_PATTERN = /^\d{3}_[a-z0-9_]+\.sql$/;

export async function listMigrationFiles(dir = MIGRATIONS_DIR) {
  return (await readdir(dir)).filter((f) => FILE_PATTERN.test(f)).sort();
}

export async function migrate({ dir = MIGRATIONS_DIR, log = () => {} } = {}) {
  const pool = getPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id         text PRIMARY KEY,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);

  const applied = [];
  for (const file of await listMigrationFiles(dir)) {
    const sql = await readFile(new URL(file, dir), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
      const { rows } = await client.query('SELECT checksum FROM schema_migrations WHERE id = $1', [file]);
      if (rows.length > 0) {
        await client.query('ROLLBACK');
        if (rows[0].checksum !== checksum) {
          throw new Error(`Migration ${file} changed after it was applied. Add a new migration instead.`);
        }
        continue;
      }
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)', [file, checksum]);
      await client.query('COMMIT');
      applied.push(file);
      log(`applied ${file}`);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err.message.startsWith('Migration ')) throw err;
      throw new Error(`Migration ${file} failed: ${err.message}`);
    } finally {
      client.release();
    }
  }
  return applied;
}
