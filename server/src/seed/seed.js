// Loads eye-emr-seed.json into the database. Safe to run repeatedly: users
// are upserted by username.
//
// Loaded so far: users (Step 1); complaints, medicines, historyOptions and
// familyRelations (Step 3); diagnoses, bed categories, services + rates
// (Step 4). Seed money is whole rupees; it is stored as integer paise. Each later step adds its tables in a migration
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
import {
  insertServiceWithRates,
  upsertBedCategory,
  upsertComplaint,
  upsertDiagnosis,
  upsertMedicine,
  upsertSetting,
} from '../modules/masters/masters.repository.js';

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

const diagnosisSchema = z.object({
  name: z.string().trim().min(1).max(150),
  icd: z.string().trim().optional(),
  eyeRelated: z.boolean(),
});

const bedCategorySchema = z.object({ code: z.string().regex(/^[A-Z_]+$/), name: z.string().trim().min(1), sort: z.number().int() });

const rupees = z.number().nonnegative().refine((r) => Number.isInteger(Math.round(r * 100)) && Math.abs(r * 100 - Math.round(r * 100)) < 1e-6, 'at most 2 decimals');
const serviceSchema = z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(150),
  department: z.string().trim().min(1),
  category: z.string().trim().min(1),
  type: z.enum(['OPD', 'IPD', 'ALL', 'PACKAGE']),
  eyeRelated: z.boolean(),
  rateEditable: z.boolean().default(false),
  maxDiscountPct: z.number().min(0).max(100).default(0),
  rates: z.record(z.string(), rupees),
});

// looseObject: other sections are kept and validated by the step that loads them.
export const seedFileSchema = z
  .looseObject({
    users: z.array(seedUserSchema).min(1),
    complaints: z.array(complaintSchema).default([]),
    medicines: z.array(medicineSchema).default([]),
    historyOptions: historyOptionsSchema.optional(),
    familyRelations: z.array(z.string().trim().min(1)).optional(),
    diagnoses: z.array(diagnosisSchema).default([]),
    bedCategories: z.array(bedCategorySchema).default([]),
    services: z.array(serviceSchema).default([]),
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
  holidays: 'Step 5 (next working day)',
  theatres: 'Step 5 (OT booking)',
  otSlots: 'Step 5 (OT booking)',
  billSeries: 'Step 6 (billing)',
  payModes: 'Step 6 (billing)',
  payors: 'Step 5 (booking)',
  anaesthesiaTypes: 'Step 5 (booking)',
  operationTypes: 'Step 5 (booking)',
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

    const diagnoses = await seedList(tx, 'diagnosis_master', seed.diagnoses, upsertDiagnosis);
    const bedCategories = await seedList(tx, 'bed_category', seed.bedCategories, upsertBedCategory);
    const bedCodes = new Set(seed.bedCategories.map((b) => b.code));
    let servicesNew = 0;
    let ratesNew = 0;
    for (const svc of seed.services) {
      const unknown = Object.keys(svc.rates).filter((b) => !bedCodes.has(b));
      if (unknown.length) throw new Error(`Service ${svc.code}: unknown bed categories ${unknown.join(', ')}`);
      const ratesPaise = Object.fromEntries(Object.entries(svc.rates).map(([b, r]) => [b, Math.round(r * 100)]));
      const res = await insertServiceWithRates(tx, { ...svc, ratesPaise });
      if (res.inserted) servicesNew += 1;
      ratesNew += res.rates;
    }
    const services = { inserted: servicesNew, existing: seed.services.length - servicesNew, ratesInserted: ratesNew };
    await writeAudit(tx, { action: 'SEED_INSERT', entity: 'service', after: services });
    return { complaints, medicines, settings, diagnoses, bedCategories, services };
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
