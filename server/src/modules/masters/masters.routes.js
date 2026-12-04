// /api/masters/* and /api/settings/*: reference data for type-aheads.
// Readable by every signed-in role. (Caching with X-Cache arrives in Step 7;
// until then these responses inherit the API's no-store default.)
import { Router } from 'express';
import { z } from 'zod';
import { authorize } from '../../platform/auth/middleware.js';
import { ROLES } from '../../platform/auth/roles.js';
import { AppError } from '../../platform/http/errors.js';
import { db } from '../../platform/db/pool.js';
import { getSettings, searchComplaints, searchDiagnoses, searchMedicines, searchSalts, searchServices } from './masters.repository.js';

const ALL_ROLES = Object.values(ROLES);
const qSchema = z.object({ q: z.string().trim().max(60).optional().default('') });

const serviceQuery = z.object({
  q: z.string().trim().max(60).optional().default(''),
  type: z.enum(['OPD', 'IPD', 'ALL', 'PACKAGE']).optional(),
  orderable: z.enum(['0', '1', 'true', 'false']).optional().transform((v) => v === '1' || v === 'true'),
});

const parseQuery = (req) => {
  const r = qSchema.safeParse(req.query);
  if (!r.success) throw new AppError(400, 'VALIDATION_ERROR', 'Search text is too long');
  return r.data.q;
};

export function mastersRouter() {
  const router = Router();

  router.get('/complaints', authorize(...ALL_ROLES), async (req, res) => {
    res.json({ complaints: await searchComplaints(db, parseQuery(req)) });
  });

  router.get('/salts', authorize(...ALL_ROLES), async (req, res) => {
    res.json({ salts: await searchSalts(db, parseQuery(req)) });
  });

  router.get('/diagnoses', authorize(...ALL_ROLES), async (req, res) => {
    res.json({ diagnoses: await searchDiagnoses(db, parseQuery(req)) });
  });

  router.get('/medicines', authorize(...ALL_ROLES), async (req, res) => {
    res.json({ medicines: await searchMedicines(db, parseQuery(req)) });
  });

  // ?type=OPD|IPD|ALL|PACKAGE filters exactly; ?orderable=1 excludes packages.
  router.get('/services', authorize(...ALL_ROLES), async (req, res) => {
    const r = serviceQuery.safeParse(req.query);
    if (!r.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid service search');
    res.json({ services: await searchServices(db, r.data) });
  });

  return router;
}

export function settingsRouter() {
  const router = Router();
  router.get('/history', authorize(...ALL_ROLES), async (req, res) => {
    const s = await getSettings(db, ['historyOptions', 'familyRelations']);
    res.json({ historyOptions: s.historyOptions ?? {}, familyRelations: s.familyRelations ?? [] });
  });
  return router;
}
