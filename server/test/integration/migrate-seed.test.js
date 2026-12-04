// Migrations and seed must be safe to re-run on every deploy.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { migrate, listMigrationFiles } from '../../src/platform/db/migrate.js';
import { runSeed } from '../../src/seed/seed.js';
import { closePool, db } from '../../src/platform/db/pool.js';
import { TEST_PASSWORD } from '../testEnv.js';

const seed = JSON.parse(readFileSync(new URL('../../seed/eye-emr-seed.json', import.meta.url), 'utf8'));
afterAll(closePool);

describe('migrations', () => {
  it('are all recorded and a second run applies nothing', async () => {
    const files = await listMigrationFiles();
    const { rows } = await db.query('SELECT id FROM schema_migrations ORDER BY id');
    expect(rows.map((r) => r.id)).toEqual(files);
    expect(await migrate()).toEqual([]);
  });

  it('two concurrent runs do not conflict', async () => {
    await expect(Promise.all([migrate(), migrate()])).resolves.toEqual([[], []]);
  });
});

describe('seed', () => {
  it('re-running updates the same 7 users instead of duplicating them', async () => {
    const { users, deferred } = await runSeed(seed, { password: TEST_PASSWORD, bcryptCost: 4 });
    expect(users).toHaveLength(7);
    expect(users.every((u) => u.inserted === false)).toBe(true);
    expect(deferred.map((d) => d.section)).toContain('services');
    const { rows } = await db.query('SELECT count(*)::int AS n FROM app_user');
    expect(rows[0].n).toBe(7);
  });

  it('rejects a seed user with an unknown role before touching the database', async () => {
    const bad = { users: [{ username: 'x.user', fullName: 'X', role: 'SUPERUSER' }] };
    await expect(runSeed(bad, { password: TEST_PASSWORD, bcryptCost: 4 })).rejects.toThrow();
  });
});
