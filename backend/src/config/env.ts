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

  // --- AI / LLM -----------------------------------------------------------
  /** `gemini` (Google Gemini API) or `mock` (deterministic offline provider for tests/demos). */
  LLM_PROVIDER: z.enum(['gemini', 'mock']).default('mock'),
  GEMINI_API_KEY: z.string().min(10).optional(),
  GEMINI_MODEL: z
    .string()
    .regex(/^[a-z0-9.-]+$/, 'GEMINI_MODEL must be a model id such as gemini-2.5-flash')
    .default('gemini-2.5-flash'),
  GEMINI_API_BASE_URL: z.url().default('https://generativelanguage.googleapis.com'),
  /** Optional thinking budget (0 disables thinking on Flash models for lower latency). */
  GEMINI_THINKING_BUDGET: z.coerce.number().int().min(0).max(24_576).optional(),
  /** Timeout of a single model call. Timeouts are not retried (fail fast). */
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(25_000),
  /** Retries for transient provider errors (429 / 5xx / network). */
  LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  /** Maximum concurrent model calls per process (protects provider quotas). */
  LLM_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  /**
   * Requests per minute the process paces model calls to (0 = no pacing). Set it a little
   * below the provider quota, e.g. 8 for a 10 RPM Gemini free-tier model.
   */
  LLM_MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().min(0).max(10_000).default(0),
  /** Per-user limit for AI endpoints (triage / draft). */
  AI_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  AI_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  /** Number of knowledge documents retrieved as policy context. */
  RETRIEVAL_TOP_K: z.coerce.number().int().min(1).max(10).default(4),
  // --- Evaluation ---------------------------------------------------------
  /** Answer-requirement judge: `rules`, `llm`, or `auto` (llm with Gemini, rules with mock). */
  EVAL_JUDGE: z.enum(['auto', 'rules', 'llm']).default('auto'),
  /** Eval cases processed in parallel (keep below LLM_MAX_CONCURRENCY). */
  EVAL_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),

  // --- Frontend -------------------------------------------------------------
  /** Directory with the built support-agent UI; served at `/` when set. */
  STATIC_DIR: z.string().optional(),

  /** Business time zone used to turn ticket timestamps into calendar dates for policy windows. */
  BUSINESS_TIMEZONE: z
    .string()
    .default('Asia/Kolkata')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-CA', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'BUSINESS_TIMEZONE must be a valid IANA time zone'),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  // `KEY=` (as docker compose passes unset `${KEY:-}` values) means "not set", not "".
  const defined = Object.fromEntries(
    Object.entries(process.env).filter(([, value]) => value !== undefined && value !== ''),
  );
  const parsed = envSchema.safeParse(defined);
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
  if (env.LLM_PROVIDER === 'gemini' && !env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required when LLM_PROVIDER=gemini');
  }
  return env;
}

export const env = loadEnv();

/** Absolute path of the capstone seed pack. */
export const dataDir = path.resolve(process.cwd(), env.DATA_DIR);

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
