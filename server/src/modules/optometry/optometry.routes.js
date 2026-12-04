// /api/visits/:id/{workup, complaints, vision, glass-rx, iop, send-to-doctor}.
// The optometrist writes; doctor, counselor and billing may read the workup.
import { Router } from 'express';
import { z } from 'zod';
import { authorize } from '../../platform/auth/middleware.js';
import { ROLES } from '../../platform/auth/roles.js';
import { validateBody } from '../../platform/http/middleware.js';
import { uuidParam } from '../../platform/http/params.js';
import { DISTANCE_VA, EYE_SITES, NEAR_VA, VISION_ROWS } from '../../domain/clinical.js';
import { DURATION_UNITS } from '../../domain/dates.js';
import { sendToDoctor } from '../visits/visits.service.js';
import { addComplaint, addIop, getWorkup, removeComplaint, saveGlassRx, saveVision } from './optometry.service.js';

// ── Schemas. Hard bounds only stop garbage that can't be stored; clinical
// ranges (Sph ±30 …) are FLAGGED by the service, never rejected. ──────────
const version = z.number().int().min(0, 'version must be ≥ 0');

const complaintSchema = z.strictObject({
  complaintId: z.uuid('Choose a complaint'),
  eye: z.enum(EYE_SITES).optional(),
  durationN: z.number().int('Duration must be a whole number').min(0).max(1200),
  durationUnit: z.enum(DURATION_UNITS),
});

const vaValue = (allowed) => z.union([z.enum(allowed), z.literal(''), z.null()]).optional();
const vaEyes = (allowed) => z.strictObject({ re: vaValue(allowed), le: vaValue(allowed) }).optional();
const vaBlock = (allowed) => z.strictObject(Object.fromEntries(VISION_ROWS.map((r) => [r, vaEyes(allowed)]))).optional();

const visionSchema = z.strictObject({
  version,
  data: z.strictObject({ distance: vaBlock(DISTANCE_VA), near: vaBlock(NEAR_VA) }),
});

const power = z.number().min(-999.99).max(999.99).nullable().optional().transform((v) => v ?? null);
const axis = z.number().int('Axis must be whole degrees').min(-999).max(999).nullable().optional().transform((v) => v ?? null);
const eyeRx = z.strictObject({ sph: power, cyl: power, axis, add: power }).optional()
  .transform((v) => v ?? { sph: null, cyl: null, axis: null, add: null });
const nearManual = z.strictObject({ sph: power, cyl: power, axis }).nullable().optional().transform((v) => v ?? null);

const glassRxSchema = z.strictObject({
  version,
  re: eyeRx,
  le: eyeRx,
  nearOverride: z.strictObject({ re: nearManual, le: nearManual }).nullable().optional(),
});

const iopValue = z.number().min(-999.9).max(999.9).nullable().optional().transform((v) => v ?? null);
const cctValue = z.number().int('CCT must be whole µm').min(0).max(9999).nullable().optional().transform((v) => v ?? null);
const iopSchema = z
  .strictObject({
    method: z.string().trim().min(1, 'Method is required').max(40),
    reIop: iopValue,
    leIop: iopValue,
    reCct: cctValue,
    leCct: cctValue,
  })
  .refine((b) => b.reIop !== null || b.leIop !== null, { message: 'Enter IOP for at least one eye', path: ['reIop'] });

const visitId = (req) => uuidParam(req, 'id', ['VISIT_NOT_FOUND', 'Visit not found']);
const ctx = (req) => ({ user: req.user, requestId: req.id });

export function optometryRouter() {
  const router = Router();
  const canWrite = authorize(ROLES.OPTOMETRIST);
  const canRead = authorize(ROLES.OPTOMETRIST, ROLES.DOCTOR, ROLES.COUNSELOR, ROLES.BILLING);

  router.get('/:id/workup', canRead, async (req, res) => {
    res.json(await getWorkup(visitId(req)));
  });

  router.post('/:id/complaints', canWrite, validateBody(complaintSchema), async (req, res) => {
    res.status(201).json({ complaint: await addComplaint(visitId(req), req.body, ctx(req)) });
  });

  router.delete('/:id/complaints/:cid', canWrite, async (req, res) => {
    await removeComplaint(visitId(req), uuidParam(req, 'cid'), ctx(req));
    res.status(204).end();
  });

  router.put('/:id/vision', canWrite, validateBody(visionSchema), async (req, res) => {
    res.json({ vision: await saveVision(visitId(req), req.body, ctx(req)) });
  });

  router.put('/:id/glass-rx', canWrite, validateBody(glassRxSchema), async (req, res) => {
    res.json({ glassRx: await saveGlassRx(visitId(req), req.body, ctx(req)) });
  });

  router.post('/:id/iop', canWrite, validateBody(iopSchema), async (req, res) => {
    res.status(201).json({ iop: await addIop(visitId(req), req.body, ctx(req)) });
  });

  router.post('/:id/send-to-doctor', canWrite, async (req, res) => {
    res.json(await sendToDoctor(visitId(req), ctx(req)));
  });

  return router;
}
