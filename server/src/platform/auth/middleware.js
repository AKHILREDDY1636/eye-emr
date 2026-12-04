// Authentication + role-based authorisation: the one policy layer every
// protected endpoint goes through.
//
//   router.get('/bills/:id', authorize(ROLES.BILLING), handler)
//
// authenticate() → who are you? (401 if unknown)
// authorize(...) → may your role do this? (403 if not)
import { forbidden, unauthenticated } from '../http/errors.js';
import { verifyToken } from './tokens.js';
import { isRole } from './roles.js';
import { findActiveUserById } from '../../modules/users/users.repository.js';
import { db } from '../db/pool.js';

export function authenticate({ jwtSecret }) {
  return async (req, res, next) => {
    const [scheme, token] = (req.get('authorization') ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw unauthenticated();

    let claims;
    try {
      claims = verifyToken(token, { secret: jwtSecret });
    } catch {
      throw unauthenticated('Session expired or invalid. Please sign in again.');
    }

    // Reload from the DB: the current role and active flag win over the token.
    const user = await findActiveUserById(db, claims.sub);
    if (!user) throw unauthenticated('Session expired or invalid. Please sign in again.');

    req.user = { id: user.id, username: user.username, fullName: user.fullName, role: user.role };
    next();
  };
}

export function authorize(...allowedRoles) {
  // Fail at startup, not at request time, if a route is declared wrongly.
  if (allowedRoles.length === 0) throw new Error('authorize() needs at least one role');
  for (const role of allowedRoles) {
    if (!isRole(role)) throw new Error(`authorize(): unknown role "${role}"`);
  }
  const allowed = new Set(allowedRoles);

  return (req, res, next) => {
    if (!req.user) return next(unauthenticated());
    if (!allowed.has(req.user.role)) return next(forbidden());
    return next();
  };
}
