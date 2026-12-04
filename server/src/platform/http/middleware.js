// Small cross-cutting HTTP middleware.
import { randomUUID } from 'node:crypto';
import { AppError } from './errors.js';
import { logger } from '../logger.js';

/** Give every request an id (reuse a sane incoming X-Request-Id) and echo it back. */
export function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && /^[\w-]{1,64}$/.test(incoming) ? incoming : randomUUID();
  res.set('X-Request-Id', req.id);
  next();
}

/**
 * Path safe to log: query string dropped, UUIDs and numeric segments masked.
 * (req.route can't be used: Express resets req.baseUrl before 'finish'.)
 * The API never puts patient data in paths, so this keeps ids out of logs too.
 */
export const loggablePath = (url) =>
  url
    .split('?')[0]
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:n');

/** Access log: one line per request, no bodies, no query strings, no ids. */
export function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    logger.info('request', {
      requestId: req.id,
      method: req.method,
      path: loggablePath(req.originalUrl),
      status: res.statusCode,
      ms: Number((process.hrtime.bigint() - start) / 1_000_000n),
      userId: req.user?.id,
    });
  });
  next();
}

/**
 * Default for the whole API: responses carry patient/user data, so no browser
 * or proxy may cache them. Master-data routes (Step 7) override this.
 */
export function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

/** Validate req.body with a zod schema. Replaces req.body with the parsed value. */
export const validateBody = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    // Paths and messages only: input values are not echoed back.
    const details = result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    throw new AppError(400, 'VALIDATION_ERROR', 'Request is invalid', details);
  }
  req.body = result.data;
  next();
};
