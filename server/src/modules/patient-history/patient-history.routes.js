// /api/patients/:id/history and /api/patients/:id/allergies (optometrist writes).
import { Router } from 'express';
import { z } from 'zod';
import { authorize } from '../../platform/auth/middleware.js';
import { ROLES } from '../../platform/auth/roles.js';
import { validateBody } from '../../platform/http/middleware.js';
import { uuidParam } from '../../platform/http/params.js';
import { addAllergy, addHistory, removeAllergy, removeHistory } from './patient-history.service.js';

const clean = (s) => s.replace(/\s+/g, ' ').trim();

const historySchema = z
  .strictObject({
    type: z.enum(['OCULAR', 'SYSTEMIC', 'FAMILY']),
    text: z.string().transform(clean).pipe(z.string().min(1, 'Text is required').max(100)),
    relation: z.string().transform(clean).pipe(z.string().min(1).max(40)).optional(),
  })
  .refine((b) => (b.type === 'FAMILY') === (b.relation !== undefined), {
    message: 'Relation is required for family history, and only for family history',
    path: ['relation'],
  });

const allergySchema = z.union(
  [
    z.strictObject({ salt: z.string().transform(clean).pipe(z.string().min(2, 'Salt is required').max(100)) }),
    z.strictObject({ nkda: z.literal(true) }),
  ],
  { message: 'Send either { salt } or { nkda: true }' },
);

const patientId = (req) => uuidParam(req, 'id', ['PATIENT_NOT_FOUND', 'Patient not found']);
const ctx = (req) => ({ user: req.user, requestId: req.id });

export function patientHistoryRouter() {
  const router = Router();
  const canWrite = authorize(ROLES.OPTOMETRIST);

  router.post('/:id/history', canWrite, validateBody(historySchema), async (req, res) => {
    res.status(201).json({ history: await addHistory(patientId(req), req.body, ctx(req)) });
  });

  router.delete('/:id/history/:hid', canWrite, async (req, res) => {
    await removeHistory(patientId(req), uuidParam(req, 'hid'), ctx(req));
    res.status(204).end();
  });

  router.post('/:id/allergies', canWrite, validateBody(allergySchema), async (req, res) => {
    res.status(201).json({ allergy: await addAllergy(patientId(req), req.body, ctx(req)) });
  });

  router.delete('/:id/allergies/:aid', canWrite, async (req, res) => {
    await removeAllergy(patientId(req), uuidParam(req, 'aid'), ctx(req));
    res.status(204).end();
  });

  return router;
}
