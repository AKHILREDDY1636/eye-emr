// `npm run seed`: load the assessment seed file into DATABASE_URL.
// Requires SEED_PASSWORD. Prints usernames and roles, never passwords.
import { readFile } from 'node:fs/promises';
import { loadSeedConfig } from '../config/env.js';
import { closePool } from '../platform/db/pool.js';
import { runSeed } from './seed.js';

const PLACEHOLDER_PASSWORDS = new Set(['change-me', 'changeme', 'password', 'replace-me-with-a-local-password']);

try {
  const config = loadSeedConfig();
  if (PLACEHOLDER_PASSWORDS.has(config.SEED_PASSWORD.toLowerCase())) {
    throw new Error('SEED_PASSWORD is still a placeholder. Choose a real password.');
  }
  const file = config.SEED_FILE ?? new URL('../../seed/eye-emr-seed.json', import.meta.url);
  const raw = JSON.parse(await readFile(file, 'utf8'));

  const { users, deferred } = await runSeed(raw, { password: config.SEED_PASSWORD, bcryptCost: config.BCRYPT_COST });

  console.log(`[seed] ${users.length} users upserted (password = SEED_PASSWORD):`);
  for (const u of users) console.log(`  ${u.inserted ? 'created' : 'updated'}  ${u.username.padEnd(12)} ${u.role}`);
  if (deferred.length) {
    console.log('[seed] not loaded yet (their tables arrive in later steps):');
    for (const d of deferred) console.log(`  ${d.section.padEnd(17)} → ${d.loadedIn}`);
  }
  await closePool();
} catch (err) {
  console.error(`[seed] ${err.message}`);
  await closePool().catch(() => {});
  process.exit(1);
}
