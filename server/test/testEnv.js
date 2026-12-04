// Test configuration. Tests NEVER use DATABASE_URL from .env: they require
// an explicit TEST_DATABASE_URL whose database name contains "test", because
// globalSetup wipes that database.
import 'dotenv/config';

export const TEST_PASSWORD = 'test-only-password-123';

export function testDatabaseUrl() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('Set TEST_DATABASE_URL (e.g. postgres://emr:emr_local_dev@localhost:5433/eye_emr_test)');
  }
  const dbName = new URL(url).pathname.slice(1);
  if (!dbName.includes('test')) {
    throw new Error(`Refusing to run tests against "${dbName}": the database name must contain "test"`);
  }
  return url;
}

export function applyTestEnv() {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: testDatabaseUrl(),
    JWT_SECRET: 'test-secret-that-is-at-least-32-characters-long',
    JWT_TTL: '1h',
    CORS_ORIGINS: 'https://eye-emr-web.example.com',
    BCRYPT_COST: '4', // fast hashing in tests only
    LOGIN_RATE_LIMIT: '1000',
  });
}
