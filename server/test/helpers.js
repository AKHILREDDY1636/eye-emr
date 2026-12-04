// Shared helpers for integration tests.
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadAppConfig } from '../src/config/env.js';
import { TEST_PASSWORD } from './testEnv.js';

export const app = createApp(loadAppConfig());

const tokens = new Map();

/** Log in once per username per test file; returns the bearer token. */
export async function tokenFor(username) {
  if (!tokens.has(username)) {
    const res = await request(app).post('/api/auth/login').send({ username, password: TEST_PASSWORD });
    if (res.status !== 200) throw new Error(`login failed for ${username}: ${res.status}`);
    tokens.set(username, res.body.token);
  }
  return tokens.get(username);
}

/**
 * Requests pre-authorised as `username`. Each call sends the request and
 * resolves to the response. (A supertest request is thenable, so it can't be
 * returned unsent from an async function: the body is passed in instead.)
 */
export function as(username) {
  const auth = async () => ({ Authorization: `Bearer ${await tokenFor(username)}` });
  return {
    get: async (path) => request(app).get(path).set(await auth()),
    post: async (path, body) => request(app).post(path).set(await auth()).send(body),
    put: async (path, body) => request(app).put(path).set(await auth()).send(body),
    patch: async (path, body) => request(app).patch(path).set(await auth()).send(body),
    delete: async (path) => request(app).delete(path).set(await auth()),
  };
}

let mobileCounter = 0;
/** A 10-digit mobile unique within this test run. */
export const uniqueMobile = () => `8${String(Date.now()).slice(-6)}${String(mobileCounter++).padStart(3, '0')}`;
