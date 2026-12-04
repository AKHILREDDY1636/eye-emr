// Loads eye-emr-seed.json into the database. Safe to run repeatedly: users
// are upserted by username.
//
// Step 1 loads only `users`, because only the users/roles/audit tables
// exist so far. Each later step adds its tables in a migration and a loader
// here (bed categories, holidays, services + rates, complaints, medicines …).
//
// Passwords: the seed file deliberately holds none. Every user gets the
// password from SEED_PASSWORD (as the seed file's meta.note specifies),
// stored only as a bcrypt hash.
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { withTx } from '../platform/db/pool.js';
import { writeAudit } from '../platform/audit/audit.repository.js';
import { ROLES } from '../platform/auth/roles.js';
import { upsertSeedUser } from '../modules/users/users.repository.js';

const seedUserSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,50}$/),
  fullName: z.string().trim().min(1),
  role: z.enum(Object.values(ROLES)),
});

// looseObject: other sections are kept and validated by the step that loads them.
export const seedFileSchema = z
  .looseObject({ users: z.array(seedUserSchema).min(1) })
  .superRefine((seed, ctx) => {
    const seen = new Set();
    for (const u of seed.users) {
      if (seen.has(u.username)) ctx.addIssue({ code: 'custom', message: `duplicate username ${u.username}` });
      seen.add(u.username);
    }
  });

// Seed sections that have no tables yet. Reported, not silently ignored.
const SECTIONS_FOR_LATER_STEPS = {
  bedCategories: 'Step 5/6 (pricing)',
  holidays: 'Step 5 (next working day)',
  theatres: 'Step 5 (OT booking)',
  otSlots: 'Step 5 (OT booking)',
  billSeries: 'Step 6 (billing)',
  payModes: 'Step 6 (billing)',
  payors: 'Step 5 (booking)',
  anaesthesiaTypes: 'Step 5 (booking)',
  operationTypes: 'Step 5 (booking)',
  services: 'Step 4/6/7 (service master + rate list)',
  complaints: 'Step 3 (complaint master)',
  diagnoses: 'Step 4 (diagnosis master)',
  medicines: 'Step 4 (medicine master)',
  historyOptions: 'Step 3 (history)',
  familyRelations: 'Step 3 (history)',
};

export async function seedUsers(users, { password, bcryptCost }) {
  // One hash per user (each gets its own salt), computed before the transaction.
  const hashed = await Promise.all(
    users.map(async (u) => ({ ...u, passwordHash: await bcrypt.hash(password, bcryptCost) })),
  );
  return withTx(async (tx) => {
    const results = [];
    for (const u of hashed) {
      const row = await upsertSeedUser(tx, u);
      await writeAudit(tx, {
        action: row.inserted ? 'SEED_CREATE' : 'SEED_UPDATE',
        entity: 'app_user',
        entityId: row.id,
        after: { username: row.username, fullName: row.fullName, role: row.role },
      });
      results.push(row);
    }
    return results;
  });
}

export async function runSeed(rawSeed, { password, bcryptCost }) {
  const seed = seedFileSchema.parse(rawSeed);
  const users = await seedUsers(seed.users, { password, bcryptCost });
  const deferred = Object.keys(SECTIONS_FOR_LATER_STEPS)
    .filter((k) => k in rawSeed)
    .map((k) => ({ section: k, loadedIn: SECTIONS_FOR_LATER_STEPS[k] }));
  return { users, deferred };
}
