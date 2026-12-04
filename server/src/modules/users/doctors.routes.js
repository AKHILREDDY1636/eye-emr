// /api/doctors: active doctors for the OPD visit form.
import { Router } from 'express';
import { authorize } from '../../platform/auth/middleware.js';
import { ROLES } from '../../platform/auth/roles.js';
import { db } from '../../platform/db/pool.js';
import { listActiveDoctors } from './users.repository.js';

export function doctorsRouter() {
  const router = Router();
  router.get('/', authorize(ROLES.FRONT_OFFICE), async (req, res) => {
    res.json({ doctors: await listActiveDoctors(db) });
  });
  return router;
}
