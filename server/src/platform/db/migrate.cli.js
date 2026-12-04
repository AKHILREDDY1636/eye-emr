// `npm run migrate`: apply pending migrations, then exit.
import { closePool } from './pool.js';
import { migrate } from './migrate.js';

try {
  const applied = await migrate({ log: (m) => console.log(`[migrate] ${m}`) });
  console.log(`[migrate] done, ${applied.length} new migration(s) applied`);
  await closePool();
} catch (err) {
  console.error(`[migrate] ${err.message}`);
  await closePool().catch(() => {});
  process.exit(1);
}
