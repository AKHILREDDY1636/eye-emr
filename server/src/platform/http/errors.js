// One error shape for every API failure:
//   { "error": { "code": "FORBIDDEN", "message": "...", "requestId": "...", "details"?: [...] } }
//
// Unexpected errors become a generic 500. Their message is logged (without
// pg's `detail`, which can echo row values) but never sent to the client.
import { logger } from '../logger.js';

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const unauthenticated = (message = 'Sign in required') =>
  new AppError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message = 'Your role cannot access this resource') =>
  new AppError(403, 'FORBIDDEN', message);

/** True if `err` is a Postgres unique violation (optionally on a given index/constraint). */
export const isUniqueViolation = (err, constraint) =>
  err?.code === '23505' && (constraint === undefined || err.constraint === constraint);

function send(res, req, status, code, message, details) {
  res.status(status).json({ error: { code, message, requestId: req.id, ...(details ? { details } : {}) } });
}

export function notFoundHandler(req, res) {
  send(res, req, 404, 'NOT_FOUND', 'Route not found');
}

// eslint-disable-next-line no-unused-vars -- Express needs the 4-argument signature
export function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    if (err.status === 403) logger.warn('access_denied', { requestId: req.id, userId: req.user?.id, role: req.user?.role });
    return send(res, req, err.status, err.code, err.message, err.details);
  }
  // Raised by the sign-lock trigger (migration 003) if a write slips past the service check.
  if (err.code === 'EMR01') return send(res, req, 409, 'VISIT_SIGNED', 'Visit is signed; clinical data is read-only');
  // Safety net: services map known unique violations themselves; any other is still a 409, not a 500.
  if (err.code === '23505') return send(res, req, 409, 'DUPLICATE', 'This entry already exists');
  if (err.type === 'entity.parse.failed') return send(res, req, 400, 'INVALID_JSON', 'Request body is not valid JSON');
  if (err.type === 'entity.too.large') return send(res, req, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');

  logger.error('unhandled_error', { requestId: req.id, name: err.name, pgCode: err.code, message: err.message });
  return send(res, req, 500, 'INTERNAL_ERROR', 'Something went wrong');
}
