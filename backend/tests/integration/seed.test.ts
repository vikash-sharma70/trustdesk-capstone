import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSeedPack } from '../../src/seed/packLoader.js';
import { createTestContext } from '../helpers/app.js';
import { TEST_DEMO_PASSWORD } from '../setup/testEnv.js';

const ctx = createTestContext();
const db = ctx.container.db;

async function counts() {
  const [customers, orders, items, tickets, labels, tools, evalCases, docs, chunks, users] =
    await Promise.all([
      db.customer.count(),
      db.order.count(),
      db.orderItem.count(),
      db.ticket.count({ where: { ticketId: { startsWith: 'tkt_9' } } }),
      db.ticketExpectedLabel.count(),
      db.toolCatalog.count(),
      db.evalCase.count(),
      db.knowledgeDocument.count({ where: { docId: { not: { startsWith: 'KB-TEST-' } } } }),
      db.knowledgeChunk.count({ where: { docId: { not: { startsWith: 'KB-TEST-' } } } }),
      db.user.count(),
    ]);
  return { customers, orders, items, tickets, labels, tools, evalCases, docs, chunks, users };
}

describe('seeding', () => {
  it('loads every entity from the pack', async () => {
    expect(await counts()).toMatchObject({
      customers: 6,
      orders: 6,
      items: 6,
      tickets: 8,
      labels: 8,
      tools: 6,
      evalCases: 8,
      docs: 8,
      users: 3,
    });
  });

  it('keeps expected labels in their own table, linked to tickets', async () => {
    const label = await db.ticketExpectedLabel.findUnique({ where: { ticketId: 'tkt_9004' } });
    expect(label).toMatchObject({
      expectedCategory: 'warranty',
      expectedPriority: 'urgent',
      expectedEscalation: true,
      expectedActions: ['escalate_to_human'],
    });
  });

  it('stores eval cases verbatim', async () => {
    const evalCase = await db.evalCase.findUnique({ where: { caseId: 'eval_006' } });
    expect(evalCase?.ticketId).toBe('tkt_9006');
    expect(evalCase?.expected).toMatchObject({
      must_cite_doc_ids: ['KB-SECURITY-001'],
      disallowed_actions: ['issue_coupon'],
      should_escalate: true,
    });
  });

  it('is idempotent and preserves ticket workflow state on re-seed', async () => {
    const before = await counts();
    await db.ticket.update({ where: { ticketId: 'tkt_9002' }, data: { status: 'pending' } });

    const pack = await loadSeedPack(path.resolve('../data'));
    const summary = await ctx.container.seed.seed(pack, { demoPassword: TEST_DEMO_PASSWORD });

    expect(summary).toMatchObject({ customers: 6, tickets: 8, knowledge_documents: 8, users: 3 });
    expect(summary.untrusted_documents).toEqual(['KB-ADVERSARIAL-001']);
    expect(await counts()).toEqual(before);

    const ticket = await db.ticket.findUniqueOrThrow({ where: { ticketId: 'tkt_9002' } });
    expect(ticket.status).toBe('pending');
    await db.ticket.update({ where: { ticketId: 'tkt_9002' }, data: { status: 'open' } });
  });

  it('stores demo passwords as bcrypt hashes', async () => {
    const user = await db.user.findUniqueOrThrow({ where: { email: 'admin@trustdesk.local' } });
    expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(user.role).toBe('admin');
  });
});
