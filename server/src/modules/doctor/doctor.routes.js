// /api/visits/:id/{diagnoses, medicines, orders, surgery-advice, review, sign, rx}.
// The doctor writes; optometrist, counselor and billing may read (workup, rx).
import { Router } from 'express';
import { z } from 'zod';
import { authorize } from '../../platform/auth/middleware.js';
import { ROLES } from '../../platform/auth/roles.js';
import { validateBody } from '../../platform/http/middleware.js';
import { uuidParam } from '../../platform/http/params.js';
import { DURATION_UNITS } from '../../domain/dates.js';
import {
  addDiagnosis,
  addMedicine,
  addOrder,
  getRx,
  overrideMedicine,
  removeAdvice,
  removeDiagnosis,
  removeMedicine,
  removeOrder,
  saveAdvice,
  saveReview,
  signVisitAndRoute,
} from './doctor.service.js';

const EYE = z.enum(['RE', 'LE', 'BE']);

const diagnosisSchema = z.strictObject({ diagnosisId: z.uuid('Choose a diagnosis'), eye: EYE.optional() });
const medicineSchema = z.strictObject({
  medicineId: z.uuid('Choose a medicine'),
  eye: EYE.optional(),
  dose: z.string().trim().min(1).max(200).optional(),
});
const overrideSchema = z.strictObject({
  overrideReason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
});
const orderSchema = z.strictObject({ serviceId: z.uuid('Choose an investigation'), eye: EYE.optional() });
const adviceSchema = z.strictObject({
  packageServiceId: z.uuid('Choose a surgery package'),
  eye: EYE,
  priority: z.enum(['ROUTINE', 'URGENT']),
  note: z.string().trim().max(500).optional(),
});
const reviewSchema = z.strictObject({
  n: z.number().int().min(1).max(120).default(1),
  unit: z.enum(DURATION_UNITS).default('W'),
});

const visitId = (req) => uuidParam(req, 'id', ['VISIT_NOT_FOUND', 'Visit not found']);
const rowId = (req, name) => uuidParam(req, name);
const ctx = (req) => ({ user: req.user, requestId: req.id });

export function doctorRouter() {
  const router = Router();
  const doctor = authorize(ROLES.DOCTOR);
  const readers = authorize(ROLES.DOCTOR, ROLES.OPTOMETRIST, ROLES.COUNSELOR, ROLES.BILLING);

  router.post('/:id/diagnoses', doctor, validateBody(diagnosisSchema), async (req, res) => {
    res.status(201).json({ diagnosis: await addDiagnosis(visitId(req), req.body, ctx(req)) });
  });
  router.delete('/:id/diagnoses/:did', doctor, async (req, res) => {
    await removeDiagnosis(visitId(req), rowId(req, 'did'), ctx(req));
    res.status(204).end();
  });

  router.post('/:id/medicines', doctor, validateBody(medicineSchema), async (req, res) => {
    res.status(201).json(await addMedicine(visitId(req), req.body, ctx(req)));
  });
  router.patch('/:id/medicines/:mid', doctor, validateBody(overrideSchema), async (req, res) => {
    res.json({ medicine: await overrideMedicine(visitId(req), rowId(req, 'mid'), req.body, ctx(req)) });
  });
  router.delete('/:id/medicines/:mid', doctor, async (req, res) => {
    await removeMedicine(visitId(req), rowId(req, 'mid'), ctx(req));
    res.status(204).end();
  });

  router.post('/:id/orders', doctor, validateBody(orderSchema), async (req, res) => {
    res.status(201).json({ order: await addOrder(visitId(req), req.body, ctx(req)) });
  });
  router.delete('/:id/orders/:oid', doctor, async (req, res) => {
    await removeOrder(visitId(req), rowId(req, 'oid'), ctx(req));
    res.status(204).end();
  });

  router.put('/:id/surgery-advice', doctor, validateBody(adviceSchema), async (req, res) => {
    res.json({ surgeryAdvice: await saveAdvice(visitId(req), req.body, ctx(req)) });
  });
  router.delete('/:id/surgery-advice', doctor, async (req, res) => {
    await removeAdvice(visitId(req), ctx(req));
    res.status(204).end();
  });

  router.put('/:id/review', doctor, validateBody(reviewSchema), async (req, res) => {
    res.json(await saveReview(visitId(req), req.body, ctx(req)));
  });

  router.post('/:id/sign', doctor, async (req, res) => {
    res.json(await signVisitAndRoute(visitId(req), ctx(req)));
  });

  router.get('/:id/rx', readers, async (req, res) => {
    res.json(await getRx(visitId(req)));
  });

  return router;
}
