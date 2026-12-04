// JWT signing/verification (HS256).
//
// The token carries only the user id (sub) and role. It holds no patient
// data and no password material. The role in the token is NOT trusted for
// authorisation: authenticate() reloads the user from the database on every
// request, so deactivating a user or changing their role applies at once.
import jwt from 'jsonwebtoken';

const ISSUER = 'eye-emr';
const AUDIENCE = 'eye-emr-api';

export function signToken(user, { secret, ttl }) {
  const token = jwt.sign({ role: user.role }, secret, {
    algorithm: 'HS256',
    subject: user.id,
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: ttl,
  });
  const { exp } = jwt.decode(token);
  return { token, expiresAt: new Date(exp * 1000).toISOString() };
}

/** Throws if the token is malformed, tampered with, expired, or not ours. */
export function verifyToken(token, { secret }) {
  return jwt.verify(token, secret, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE });
}
