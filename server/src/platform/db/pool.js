// PostgreSQL access through one shared pg.Pool.
//
// - query(): single statement, autocommit. Fine for reads.
// - withTx(fn): runs fn(client) inside BEGIN/COMMIT on ONE connection and
//   rolls back on any error. Services own transactions; repositories accept
//   whichever `db` (pool or tx client) they are given, so the same repository
//   function works inside or outside a transaction.
import pg from 'pg';
import { loadDbConfig } from '../../config/env.js';
import { logger } from '../logger.js';

// DATE columns come back as 'YYYY-MM-DD' strings, never JS Date objects.
// A JS Date is a UTC instant, so a calendar date like 2026-12-04 would be
// shifted by the process time zone and could print as the 3rd.
const PG_DATE_OID = 1082;
pg.types.setTypeParser(PG_DATE_OID, (value) => value);

let pool;

export function getPool() {
  if (!pool) {
    const { DATABASE_URL, DB_POOL_MAX } = loadDbConfig();
    pool = new pg.Pool({
      connectionString: DATABASE_URL, // Neon: include ?sslmode=require
      max: DB_POOL_MAX,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000, // Neon can take a few seconds to wake
    });
    // An idle client erroring (e.g. Neon closing it) must not crash the process.
    pool.on('error', (err) => logger.error('pg_pool_error', { code: err.code, message: err.message }));
  }
  return pool;
}

/** Object with a .query() method: the pool itself, for autocommit statements. */
export const db = {
  query: (text, params) => getPool().query(text, params),
};

export async function withTx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (pool) {
    const p = pool;
    pool = undefined;
    await p.end();
  }
}
