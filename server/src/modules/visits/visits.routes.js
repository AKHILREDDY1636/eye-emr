// /api/visits and /api/queue.
import { Router } from 'express';
import { z } from 'zod';
import { authorize } from '../../platform/auth/middleware.js';
import { ROLES } from '../../platform/auth/roles.js';
import { uuidParam } from '../../platform/http/params.js';
import { validateBody } from '../../platform/http/middleware.js';
import { createVisit, getOverview, getQueue } from './visits.service.js';

const createVisitSchema = z.strictObject({
  patientId: z.uuid('patientId must be a valid id'),
  doctorId: z.uuid('Choose a doctor'),
});

export const visitIdParam = (req) => uuidParam(req, 'id', ['VISIT_NOT_FOUND', 'Visit not found']);

export function visitsRouter() {
  const router = Router();

  router.post('/', authorize(ROLES.FRONT_OFFICE), validateBody(createVisitSchema), async (req, res) => {
    const result = await createVisit(req.body, { user: req.user, requestId: req.id });
    res.status(result.created ? 201 : 200).json(result);
  });

  router.get(
    '/:id/overview',
    authorize(ROLES.FRONT_OFFICE, ROLES.OPTOMETRIST, ROLES.DOCTOR, ROLES.COUNSELOR, ROLES.BILLING),
    async (req, res) => {
      res.json(await getOverview(visitIdParam(req)));
    },
  );

  return router;
}

export function queueRouter() {
  const router = Router();
  router.get('/', authorize(...Object.values(ROLES)), async (req, res) => {
    res.json(await getQueue());
  });
  return router;
}
