// /api/patients: registration and search (front office).
// Search is a POST so names and phone numbers never appear in URLs or logs.
import { Router } from 'express';
import { z } from 'zod';
import { authorize } from '../../platform/auth/middleware.js';
import { ROLES } from '../../platform/auth/roles.js';
import { validateBody } from '../../platform/http/middleware.js';
import { ageFromDob, isValidIsoDate, todayIST } from '../../domain/dates.js';
import { registerPatient, search } from './patients.service.js';

const MAX_AGE = 130;
// Letters from any script, plus space . ' - (e.g. "D'Souza", "K. Ravi").
const NAME = /^[\p{L}][\p{L}\p{M} .'-]*$/u;

const dobSchema = z
  .string()
  .refine(isValidIsoDate, 'Date of birth must be a real date (YYYY-MM-DD)')
  .refine((d) => !isValidIsoDate(d) || d <= todayIST(), 'Date of birth cannot be in the future')
  .refine((d) => !isValidIsoDate(d) || ageFromDob(d, todayIST()) <= MAX_AGE, `Age cannot exceed ${MAX_AGE}`);

export const registerSchema = z
  .strictObject({
    firstName: z.string().trim().min(1, 'First name is required').max(60).regex(NAME, 'First name has invalid characters'),
    lastName: z
      .string()
      .trim()
      .max(60)
      .refine((s) => s === '' || NAME.test(s), 'Last name has invalid characters')
      .default(''),
    gender: z.enum(['M', 'F', 'O'], { message: 'Gender must be M, F or O' }),
    dob: dobSchema.optional(),
    age: z.number().int('Age must be whole years').min(0).max(MAX_AGE).optional(),
    mobile: z.string().regex(/^\d{10}$/, 'Mobile must be exactly 10 digits'),
    confirmDuplicate: z.boolean().default(false),
  })
  .refine((b) => (b.dob === undefined) !== (b.age === undefined), {
    message: 'Give either date of birth or age (exactly one)',
    path: ['dob'],
  });

const searchSchema = z.strictObject({
  q: z.string().trim().min(2, 'Type at least 2 characters').max(60),
});

export function patientsRouter() {
  const router = Router();

  router.post('/', authorize(ROLES.FRONT_OFFICE), validateBody(registerSchema), async (req, res) => {
    const patient = await registerPatient(req.body, { user: req.user, requestId: req.id });
    res.status(201).json({ patient });
  });

  router.post('/search', authorize(ROLES.FRONT_OFFICE), validateBody(searchSchema), async (req, res) => {
    res.json({ patients: await search(req.body.q) });
  });

  return router;
}
