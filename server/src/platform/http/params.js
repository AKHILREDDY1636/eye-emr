// Path-parameter checks. A malformed id can't match any row, so it is a 404
// (not a 500 from a failed uuid cast, and not a 400 that hints at the format).
import { AppError } from './errors.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuidParam(req, name, notFound = ['NOT_FOUND', 'Not found']) {
  const value = req.params[name];
  if (!UUID.test(value ?? '')) throw new AppError(404, notFound[0], notFound[1]);
  return value;
}
