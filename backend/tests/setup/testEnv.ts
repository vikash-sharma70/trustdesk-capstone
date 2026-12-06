import { existsSync } from 'node:fs';

/**
 * Environment for the test run. The test database is reset on every run, so we refuse
 * to proceed unless its name clearly marks it as a test database.
 */
export const TEST_DEMO_PASSWORD = 'TestDemoPassword!1';

export function testEnvironment(): Record<string, string> {
  if (existsSync('.env')) process.loadEnvFile('.env');

  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL must be set to run the test suite');

  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run tests against '${dbName}': database name must end with _test`);
  }

  return {
    NODE_ENV: 'test',
    DATABASE_URL: url,
    JWT_SECRET: 'test-only-jwt-secret-that-is-long-enough-123',
    RATE_LIMIT_MAX: '100000',
    LOGIN_RATE_LIMIT_MAX: '100000',
    SEED_DEMO_PASSWORD: TEST_DEMO_PASSWORD,
    DATA_DIR: '../data',
    CORS_ORIGINS: 'http://localhost:5173',
    // The AI suite never calls a real provider: deterministic mock (scripted providers are
    // injected per test where needed).
    LLM_PROVIDER: 'mock',
    AI_RATE_LIMIT_MAX: '100000',
    BUSINESS_TIMEZONE: 'Asia/Kolkata',
    RETRIEVAL_TOP_K: '4',
  };
}
