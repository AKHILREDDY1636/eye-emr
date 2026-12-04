// `npm run seed`: load the assessment seed file into DATABASE_URL.
// SEED_PASSWORD set → users too; unset → masters/settings only. Never prints passwords.
import { readFile } from 'node:fs/promises';
import { loadSeedConfig } from '../config/env.js';
import { closePool } from '../platform/db/pool.js';
import { runSeed } from './seed.js';

const PLACEHOLDER_PASSWORDS = new Set(['change-me', 'changeme', 'password', 'replace-me-with-a-local-password']);

try {
  const config = loadSeedConfig();
  if (config.SEED_PASSWORD && PLACEHOLDER_PASSWORDS.has(config.SEED_PASSWORD.toLowerCase())) {
    throw new Error('SEED_PASSWORD is still a placeholder. Choose a real password.');
  }
  const file = config.SEED_FILE ?? new URL('../../seed/eye-emr-seed.json', import.meta.url);
  const raw = JSON.parse(await readFile(file, 'utf8'));

  const { users, masters, deferred } = await runSeed(raw, { password: config.SEED_PASSWORD, bcryptCost: config.BCRYPT_COST });

  if (users) {
    console.log(`[seed] ${users.length} users upserted (password = SEED_PASSWORD):`);
    for (const u of users) console.log(`  ${u.inserted ? 'created' : 'updated'}  ${u.username.padEnd(12)} ${u.role}`);
  } else {
    console.log('[seed] users skipped (SEED_PASSWORD not set); existing users and passwords unchanged');
  }
  const fmt = (c) => `${c.inserted} new, ${c.updated} updated`;
  console.log(`[seed] complaints: ${fmt(masters.complaints)} · medicines: ${fmt(masters.medicines)} · settings: ${masters.settings.join(', ') || 'none'}`);
  console.log(`[seed] diagnoses: ${fmt(masters.diagnoses)} · bed categories: ${fmt(masters.bedCategories)}`);
  console.log(`[seed] services: ${masters.services.inserted} new, ${masters.services.existing} already present (kept) · rates added: ${masters.services.ratesInserted}`);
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
