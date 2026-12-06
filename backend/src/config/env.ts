import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/**
 * Centralised, validated configuration. The process fails fast at boot when a
 * required variable is missing or malformed, instead of failing later at request time.
 */

// Load a local .env file in development. In containers, variables are injected by the runtime.
if (process.env.NODE_ENV !== 'production' && existsSync('.env')) {
  process.loadEnvFile('.env');
}

const csv = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z
    .string()
    .regex(/^\d+[smhd]$/, 'JWT_EXPIRES_IN must look like 15m, 8h or 1d')
    .default('8h'),
  JWT_ISSUER: z.string().min(1).default('trustdesk-api'),
  JWT_AUDIENCE: z.string().min(1).default('trustdesk-clients'),

  CORS_ORIGINS: csv,
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  JSON_BODY_LIMIT: z.string().default('1mb'),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60_000),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),

  DATA_DIR: z.string().default('../data'),
  SEED_DEMO_PASSWORD: z.string().min(10).optional(),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production' && /change-me/i.test(env.JWT_SECRET)) {
    throw new Error('Refusing to start in production with the placeholder JWT_SECRET');
  }
  return env;
}

export const env = loadEnv();

/** Absolute path of the capstone seed pack. */
export const dataDir = path.resolve(process.cwd(), env.DATA_DIR);

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
