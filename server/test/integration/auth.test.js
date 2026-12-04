// End-to-end over HTTP (supertest) against a real Postgres with the real seed.
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadAppConfig } from '../../src/config/env.js';
import { closePool, db } from '../../src/platform/db/pool.js';
import { CONSOLES } from '../../src/platform/auth/roles.js';
import { TEST_PASSWORD } from '../testEnv.js';

const seed = JSON.parse(readFileSync(new URL('../../seed/eye-emr-seed.json', import.meta.url), 'utf8'));
const app = createApp(loadAppConfig());
const tokens = {};

async function login(username, password = TEST_PASSWORD) {
  return request(app).post('/api/auth/login').send({ username, password });
}

beforeAll(async () => {
  for (const u of seed.users) {
    const res = await login(u.username);
    tokens[u.username] = res.body.token;
  }
});
afterAll(closePool);

describe('GET /health', () => {
  it('reports ok with a live database and is not cached', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('POST /api/auth/login', () => {
  it.each(seed.users.map((u) => [u.username, u.role]))('%s logs in and lands on the %s console', async (username, role) => {
    const res = await login(username);
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({ username, role, console: { key: CONSOLES[role].key } });
    expect(JSON.stringify(res.body)).not.toMatch(/password|\$2[aby]\$/i);
  });

  it('treats the username case-insensitively', async () => {
    expect((await login('ADMIN')).status).toBe(200);
  });

  it('gives the same 401 for a wrong password and an unknown user', async () => {
    const wrong = await login('admin', 'not-the-password');
    const unknown = await login('nobody', 'not-the-password');
    for (const res of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect(res.body.error).toMatchObject({ code: 'UNAUTHENTICATED', message: 'Invalid username or password' });
    }
  });

  it('validates input on the server without echoing it back', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: '', password: 'secret-value', extra: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('secret-value');
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});

describe('GET /api/auth/me', () => {
  it('returns the current user for a valid token, with no-store', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tokens.optom}`);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ username: 'optom', role: 'OPTOMETRIST' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('401 without a token, with a tampered token, and for an unknown route behind auth', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    const tampered = `${tokens.optom.slice(0, -2)}xx`;
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tampered}`)).status).toBe(401);
    expect((await request(app).get('/api/anything')).status).toBe(401);
  });
});

describe('RBAC on /api/consoles/:key (server-side, every role × every console)', () => {
  const cases = seed.users.flatMap((u) =>
    Object.entries(CONSOLES).map(([role, c]) => [u.username, c.key, role === u.role ? 200 : 403]),
  );

  it.each(cases)('%s → /api/consoles/%s = %i', async (username, key, expected) => {
    const res = await request(app).get(`/api/consoles/${key}`).set('Authorization', `Bearer ${tokens[username]}`);
    expect(res.status).toBe(expected);
    if (expected === 403) expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

describe('Deactivation applies immediately', () => {
  it('an existing token stops working once the user is inactive', async () => {
    await db.query("UPDATE app_user SET is_active = false WHERE username = 'counselor2'");
    try {
      const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tokens.counselor2}`);
      expect(res.status).toBe(401);
      expect((await login('counselor2')).status).toBe(401);
    } finally {
      await db.query("UPDATE app_user SET is_active = true WHERE username = 'counselor2'");
    }
  });
});

describe('CORS', () => {
  it('allows the configured frontend origin', async () => {
    const res = await request(app).options('/api/auth/login')
      .set('Origin', 'https://eye-emr-web.example.com')
      .set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBe('https://eye-emr-web.example.com');
  });

  it('gives no CORS headers to any other origin', async () => {
    const res = await request(app).get('/health').set('Origin', 'https://evil.example.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('Audit log', () => {
  it('records successful and failed logins without secrets', async () => {
    const { rows } = await db.query(
      `SELECT action, count(*)::int AS n FROM audit_log WHERE action IN ('LOGIN','LOGIN_FAILED') GROUP BY action`,
    );
    const counts = Object.fromEntries(rows.map((r) => [r.action, r.n]));
    expect(counts.LOGIN).toBeGreaterThanOrEqual(seed.users.length);
    expect(counts.LOGIN_FAILED).toBeGreaterThanOrEqual(2);

    const { rows: dump } = await db.query('SELECT before, after FROM audit_log');
    expect(JSON.stringify(dump)).not.toMatch(/\$2[aby]\$|test-only-password/);
  });

  it('is append-only at the database level', async () => {
    await expect(db.query('UPDATE audit_log SET action = action')).rejects.toThrow(/append-only/);
    await expect(db.query('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
  });
});

describe('Passwords at rest', () => {
  it('stores only bcrypt hashes', async () => {
    const { rows } = await db.query('SELECT password_hash FROM app_user');
    expect(rows).toHaveLength(seed.users.length);
    for (const r of rows) expect(r.password_hash).toMatch(/^\$2[aby]\$/);
  });
});
