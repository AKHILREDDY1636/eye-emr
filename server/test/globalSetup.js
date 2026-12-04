// Once per test run: wipe the test database, run all migrations, load the
// real assessment seed file with a test-only password.
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { applyTestEnv, TEST_PASSWORD } from './testEnv.js';

export default async function setup() {
  applyTestEnv();

  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await admin.end();

  // Imported after env is set, because pool.js reads DATABASE_URL lazily.
  const { migrate } = await import('../src/platform/db/migrate.js');
  const { runSeed } = await import('../src/seed/seed.js');
  const { closePool } = await import('../src/platform/db/pool.js');

  await migrate();
  const seed = JSON.parse(await readFile(new URL('../seed/eye-emr-seed.json', import.meta.url), 'utf8'));
  await runSeed(seed, { password: TEST_PASSWORD, bcryptCost: 4 });
  await closePool();
}
