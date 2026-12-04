// Login business rules. HTTP-free: routes call this, tests can too.
import bcrypt from 'bcryptjs';
import { db, withTx } from '../../platform/db/pool.js';
import { writeAudit } from '../../platform/audit/audit.repository.js';
import { unauthenticated } from '../../platform/http/errors.js';
import { consoleFor } from '../../platform/auth/roles.js';
import { signToken } from '../../platform/auth/tokens.js';
import { findUserForLogin, recordLogin } from '../users/users.repository.js';

// Compared against when the username does not exist, so "unknown user" and
// "wrong password" take about the same time and can't be told apart.
let dummyHash;
const getDummyHash = (cost) => (dummyHash ??= bcrypt.hashSync('timing-equaliser-not-a-password', cost));

/** The only user shape that ever leaves the server. */
export function toPublicUser(user) {
  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    console: consoleFor(user.role),
  };
}

export function createAuthService({ jwtSecret, jwtTtl, bcryptCost }) {
  return {
    async login({ username, password }, { requestId }) {
      const user = await findUserForLogin(db, username);
      const passwordOk = await bcrypt.compare(password, user?.passwordHash ?? getDummyHash(bcryptCost));

      if (!user || !user.isActive || !passwordOk) {
        // Staff username only, no password. Same message for every failure.
        await writeAudit(db, { action: 'LOGIN_FAILED', entity: 'auth', after: { username }, requestId });
        throw unauthenticated('Invalid username or password');
      }

      await withTx(async (tx) => {
        await recordLogin(tx, user.id);
        await writeAudit(tx, { userId: user.id, action: 'LOGIN', entity: 'app_user', entityId: user.id, requestId });
      });

      const { token, expiresAt } = signToken(user, { secret: jwtSecret, ttl: jwtTtl });
      return { token, expiresAt, user: toPublicUser(user) };
    },

    async logout(user, { requestId }) {
      // JWTs are stateless: the client discards the token. We record the event.
      await writeAudit(db, { userId: user.id, action: 'LOGOUT', entity: 'app_user', entityId: user.id, requestId });
    },
  };
}
