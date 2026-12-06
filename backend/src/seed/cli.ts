import { dataDir, env } from '../config/env.js';
import { createContainer } from '../container.js';
import { loadSeedPack } from './packLoader.js';

/**
 * `npm run seed` - load the capstone pack (DATA_DIR) into the database. Safe to re-run.
 */
async function main(): Promise<void> {
  const container = createContainer();
  try {
    const pack = await loadSeedPack(dataDir);
    const opts = env.SEED_DEMO_PASSWORD ? { demoPassword: env.SEED_DEMO_PASSWORD } : {};
    const summary = await container.seed.seed(pack, opts);
    console.log(`Seed completed from ${dataDir}`);
    console.table({
      customers: summary.customers,
      orders: summary.orders,
      tickets: summary.tickets,
      tools: summary.tools,
      eval_cases: summary.eval_cases,
      knowledge_documents: summary.knowledge_documents,
      demo_users: summary.users,
    });
    if (summary.untrusted_documents.length) {
      console.log(
        `Untrusted documents (not used as policy): ${summary.untrusted_documents.join(', ')}`,
      );
    }
  } finally {
    await container.db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error('Seed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
