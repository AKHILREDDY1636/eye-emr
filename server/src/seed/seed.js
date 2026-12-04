// Loads eye-emr-seed.json into the database. Safe to run repeatedly: users
// are upserted by username.
//
// Loaded so far: users (Step 1); complaints, medicines, historyOptions and
// familyRelations (Step 3). Each later step adds its tables in a migration
// and a loader here (bed categories, holidays, services + rates …).
//
// Passwords: the seed file deliberately holds none. Every user gets the
// password from SEED_PASSWORD (as the seed file's meta.note specifies),
// stored only as a bcrypt hash. Without SEED_PASSWORD, users are skipped and
// only masters/settings load: safe to run against production any time.
//
// Masters are upserted by normalised name (case and spaces ignored), so a
// re-run updates rows instead of duplicating them. Note: a re-run also resets
// those rows to the seed's values (e.g. undoes an admin's edit to a seeded name).
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { withTx } from '../platform/db/pool.js';
import { writeAudit } from '../platform/audit/audit.repository.js';
import { ROLES } from '../platform/auth/roles.js';
import { upsertSeedUser } from '../modules/users/users.repository.js';
import { upsertComplaint, upsertMedicine, upsertSetting } from '../modules/masters/masters.repository.js';

const seedUserSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,50}$/),
  fullName: z.string().trim().min(1),
  role: z.enum(Object.values(ROLES)),
});

const complaintSchema = z.object({
  name: z.string().trim().min(1).max(100),
  eyeRelated: z.boolean(),
  isDefault: z.boolean().default(false),
});

const medicineSchema = z.object({
  name: z.string().trim().min(1).max(150),
  salt: z.string().trim().min(1),
  eyeRelated: z.boolean(),
  defaultDose: z.string().trim().optional(),
  isDefault: z.boolean().default(false),
});

const historyOptionsSchema = z.object({
  OCULAR: z.array(z.string().trim().min(1)),
  SYSTEMIC: z.array(z.string().trim().min(1)),
  FAMILY: z.array(z.string().trim().min(1)),
});

// looseObject: other sections are kept and validated by the step that loads them.
export const seedFileSchema = z
  .looseObject({
    users: z.array(seedUserSchema).min(1),
    complaints: z.array(complaintSchema).default([]),
    medicines: z.array(medicineSchema).default([]),
    historyOptions: historyOptionsSchema.optional(),
    familyRelations: z.array(z.string().trim().min(1)).optional(),
  })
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
  diagnoses: 'Step 4 (diagnosis master)',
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

/** Upsert one master list; returns { inserted, updated }. One audit row per list. */
async function seedList(tx, entity, items, upsert) {
  let inserted = 0;
  for (const item of items) if ((await upsert(tx, item)).inserted) inserted += 1;
  const counts = { inserted, updated: items.length - inserted };
  await writeAudit(tx, { action: 'SEED_UPSERT', entity, after: counts });
  return counts;
}

export async function seedMasters(seed) {
  return withTx(async (tx) => {
    const complaints = await seedList(tx, 'complaint_master', seed.complaints, upsertComplaint);
    const medicines = await seedList(tx, 'medicine_master', seed.medicines, upsertMedicine);
    const settings = [];
    for (const key of ['historyOptions', 'familyRelations']) {
      if (seed[key] !== undefined) {
        await upsertSetting(tx, key, seed[key]);
        settings.push(key);
      }
    }
    if (settings.length) await writeAudit(tx, { action: 'SEED_UPSERT', entity: 'app_setting', after: { keys: settings } });
    return { complaints, medicines, settings };
  });
}

export async function runSeed(rawSeed, { password, bcryptCost }) {
  const seed = seedFileSchema.parse(rawSeed);
  const users = password ? await seedUsers(seed.users, { password, bcryptCost }) : null;
  const masters = await seedMasters(seed);
  const deferred = Object.keys(SECTIONS_FOR_LATER_STEPS)
    .filter((k) => k in rawSeed)
    .map((k) => ({ section: k, loadedIn: SECTIONS_FOR_LATER_STEPS[k] }));
  return { users, masters, deferred };
}
