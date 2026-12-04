// Builds the Express application. No listen() here, so tests can mount it
// with supertest.
//
// Order matters:
//   request id → access log → security headers → CORS → JSON body
//   /health (public)
//   /api    → no-store → /auth (login public) → authenticate → everything else
//   404 → error handler
//
// Deny by default: every /api route mounted after `api.use(authenticate)` is
// authenticated automatically; each one still declares its roles with authorize().
import express, { Router } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { errorHandler, notFoundHandler } from './platform/http/errors.js';
import { noStore, requestId, requestLogger } from './platform/http/middleware.js';
import { authenticate as makeAuthenticate } from './platform/auth/middleware.js';
import { healthRouter } from './modules/health/health.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { consolesRouter } from './modules/consoles/consoles.routes.js';
import { patientsRouter } from './modules/patients/patients.routes.js';
import { doctorsRouter } from './modules/users/doctors.routes.js';
import { queueRouter, visitsRouter } from './modules/visits/visits.routes.js';
import { optometryRouter } from './modules/optometry/optometry.routes.js';
import { doctorRouter } from './modules/doctor/doctor.routes.js';
import { patientHistoryRouter } from './modules/patient-history/patient-history.routes.js';
import { mastersRouter, settingsRouter } from './modules/masters/masters.routes.js';

export function corsOptions(allowedOrigins) {
  const allowed = new Set(allowedOrigins);
  return {
    // No Origin header = not a browser cross-origin call (curl, health checks): allow.
    // Unknown origins get no CORS headers, so the browser blocks the response.
    origin: (origin, cb) => cb(null, !origin || allowed.has(origin)),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'X-Cache'],
    credentials: false, // Bearer tokens, not cookies
    maxAge: 600,
  };
}

export function createApp(config) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render terminates TLS in front of us; needed for per-IP rate limits

  app.use(requestId);
  app.use(requestLogger);
  app.use(helmet());
  app.use(cors(corsOptions(config.corsOrigins)));
  app.use(express.json({ limit: '100kb' }));

  app.use('/health', healthRouter());

  const authenticate = makeAuthenticate({ jwtSecret: config.JWT_SECRET });
  const api = Router();
  api.use(noStore);
  api.use('/auth', authRouter(config, { authenticate }));
  api.use(authenticate);
  api.use('/consoles', consolesRouter());
  api.use('/patients', patientsRouter());
  api.use('/patients', patientHistoryRouter());
  api.use('/doctors', doctorsRouter());
  api.use('/visits', visitsRouter());
  api.use('/visits', optometryRouter());
  api.use('/visits', doctorRouter());
  api.use('/queue', queueRouter());
  api.use('/masters', mastersRouter());
  api.use('/settings', settingsRouter());
  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
