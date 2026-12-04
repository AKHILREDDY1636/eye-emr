// Environment configuration, validated once at startup.
//
// Every value the server needs comes from env vars (never from code), and
// each is checked with zod so a misconfigured deploy fails fast with a clear
// message. Error messages name the missing variable but never print a value.
import 'dotenv/config';
import { z } from 'zod';

const dbSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
});

const appSchema = dbSchema.extend({
  // Any value is accepted (some machines export e.g. NODE_ENV=default globally);
  // the code only ever asks "is this production?".
  NODE_ENV: z.string().trim().default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  // HS256 signing key. 32+ chars, so it can't be a short guessable word.
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_TTL: z.string().regex(/^\d+[smhd]$/, 'JWT_TTL must look like 8h, 30m, 1d').default('8h'),
  // Comma-separated list of browser origins allowed to call the API.
  CORS_ORIGINS: z.string().default(''),
  LOGIN_RATE_LIMIT: z.coerce.number().int().positive().default(50),
  BCRYPT_COST: z.coerce.number().int().min(4).max(14).default(10),
});

const seedSchema = dbSchema.extend({
  // Optional: without it, users are left untouched and only masters/settings load.
  SEED_PASSWORD: z.string().min(8, 'SEED_PASSWORD must be at least 8 characters').optional(),
  SEED_FILE: z.string().optional(),
  BCRYPT_COST: z.coerce.number().int().min(4).max(14).default(10),
});

function parse(schema, source = process.env) {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}

export const loadDbConfig = (source) => parse(dbSchema, source);
export const loadSeedConfig = (source) => parse(seedSchema, source);

export function loadAppConfig(source) {
  const config = parse(appSchema, source);
  return {
    ...config,
    isProduction: config.NODE_ENV === 'production',
    // Normalise origins: trim, drop trailing slashes, drop empties.
    corsOrigins: config.CORS_ORIGINS.split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  };
}
