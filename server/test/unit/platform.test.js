import { describe, expect, it } from 'vitest';
import { authorize } from '../../src/platform/auth/middleware.js';
import { redact } from '../../src/platform/audit/audit.repository.js';
import { loadAppConfig } from '../../src/config/env.js';
import { loggablePath } from '../../src/platform/http/middleware.js';

function run(mw, user) {
  let passed;
  mw({ user }, {}, (err) => (passed = err ?? 'next'));
  return passed;
}

describe('authorize()', () => {
  it('passes a user whose role is allowed', () => {
    expect(run(authorize('BILLING', 'ADMIN'), { role: 'BILLING' })).toBe('next');
  });

  it('rejects other roles with 403 FORBIDDEN', () => {
    const err = run(authorize('BILLING'), { role: 'OPTOMETRIST' });
    expect(err.status).toBe(403);
    expect(err.code).toBe('FORBIDDEN');
  });

  it('rejects an unauthenticated request with 401', () => {
    expect(run(authorize('BILLING'), undefined).status).toBe(401);
  });

  it('fails fast on a misdeclared route', () => {
    expect(() => authorize()).toThrow(/at least one role/);
    expect(() => authorize('BILLNG')).toThrow(/unknown role/);
  });
});

describe('redact()', () => {
  it('removes secrets at any depth, keeps other fields', () => {
    expect(redact({ username: 'a', password: 'x', nested: [{ passwordHash: 'y', ok: 1 }] })).toEqual({
      username: 'a',
      password: '[REDACTED]',
      nested: [{ passwordHash: '[REDACTED]', ok: 1 }],
    });
  });
});

describe('loggablePath()', () => {
  it('drops query strings and masks ids', () => {
    expect(loggablePath('/api/visits/3f2b8c1e-1d2a-4c3b-9e8f-0a1b2c3d4e5f/iop/12?q=ajay')).toBe('/api/visits/:id/iop/:n');
  });
});

describe('loadAppConfig()', () => {
  const base = { DATABASE_URL: 'postgres://x', JWT_SECRET: 'a'.repeat(32) };

  it('rejects a short JWT secret and names the variable without printing it', () => {
    expect(() => loadAppConfig({ ...base, JWT_SECRET: 'short-secret' })).toThrow(/JWT_SECRET/);
    expect(() => loadAppConfig({ ...base, JWT_SECRET: 'short-secret' })).not.toThrow(/short-secret/);
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadAppConfig({ JWT_SECRET: base.JWT_SECRET })).toThrow(/DATABASE_URL/);
  });

  it('accepts any NODE_ENV and only treats "production" as production', () => {
    expect(loadAppConfig({ ...base, NODE_ENV: 'default' }).isProduction).toBe(false);
    expect(loadAppConfig({ ...base, NODE_ENV: 'production' }).isProduction).toBe(true);
  });

  it('normalises CORS origins', () => {
    const cfg = loadAppConfig({ ...base, CORS_ORIGINS: ' https://a.example.com/ ,https://b.example.com,' });
    expect(cfg.corsOrigins).toEqual(['https://a.example.com', 'https://b.example.com']);
  });
});
