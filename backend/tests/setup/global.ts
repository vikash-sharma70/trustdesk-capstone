import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { testEnvironment } from './testEnv.js';

/**
 * Once per test run:
 *  1. apply pending migrations to the test database (non-destructive `migrate deploy`);
 *  2. empty every application table so each run starts from a clean slate;
 *  3. load the seed pack through the real seed CLI, so tests exercise what production runs.
 *
 * `testEnvironment()` guarantees the target database name ends with `_test`.
 */
export default async function setup(): Promise<void> {
  const env = { ...process.env, ...testEnvironment() };
  const run = (command: string) => execSync(command, { env, stdio: 'pipe' });

  run('npx prisma migrate deploy');

  const db = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
  try {
    const tables = await db.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (tables.length > 0) {
      const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
      await db.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
    }
  } finally {
    await db.$disconnect();
  }

  run('npx tsx src/seed/cli.ts');
}
