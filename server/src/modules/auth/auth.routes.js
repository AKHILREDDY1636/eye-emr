// /api/auth: login is public; me and logout need a valid token.
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { validateBody } from '../../platform/http/middleware.js';
import { createAuthService, toPublicUser } from './auth.service.js';

// strictObject: unknown fields are rejected, not silently ignored.
const loginSchema = z.strictObject({
  username: z.string().trim().toLowerCase().min(1, 'Username is required').max(50),
  password: z.string().min(1, 'Password is required').max(200),
});

export function authRouter(config, { authenticate }) {
  const router = Router();
  const auth = createAuthService({
    jwtSecret: config.JWT_SECRET,
    jwtTtl: config.JWT_TTL,
    bcryptCost: config.BCRYPT_COST,
  });

  // Slows down password guessing from one IP.
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.LOGIN_RATE_LIMIT,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({
        error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many sign-in attempts. Try again later.', requestId: req.id },
      }),
  });

  router.post('/login', loginLimiter, validateBody(loginSchema), async (req, res) => {
    res.json(await auth.login(req.body, { requestId: req.id }));
  });

  router.get('/me', authenticate, (req, res) => {
    res.json({ user: toPublicUser(req.user) });
  });

  router.post('/logout', authenticate, async (req, res) => {
    await auth.logout(req.user, { requestId: req.id });
    res.status(204).end();
  });

  return router;
}
