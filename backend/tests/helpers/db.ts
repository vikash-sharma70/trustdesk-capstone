import type { PrismaClient } from '@prisma/client';

export const SEED_TICKET_IDS = [
  'tkt_9001',
  'tkt_9002',
  'tkt_9003',
  'tkt_9004',
  'tkt_9005',
  'tkt_9006',
  'tkt_9007',
  'tkt_9008',
];

/**
 * Removes all AI and workflow state (actions, executions, approvals, drafts, triage,
 * runs) for the given tickets and restores them to their seeded, untriaged `open` state.
 * Deletion order follows the foreign keys.
 */
export async function resetWorkflowState(db: PrismaClient, ticketIds: string[]): Promise<void> {
  const actions = { ticketId: { in: ticketIds } };
  await db.toolExecution.deleteMany({ where: { action: actions } });
  await db.approval.deleteMany({
    where: { OR: [{ action: actions }, { draft: { ticketId: { in: ticketIds } } }] },
  });
  await db.toolActionRequest.deleteMany({ where: actions });
  await db.draftReply.deleteMany({ where: { ticketId: { in: ticketIds } } });
  await db.triageResult.deleteMany({ where: { ticketId: { in: ticketIds } } });
  await db.agentRun.deleteMany({ where: { ticketId: { in: ticketIds } } });
  await db.ticket.updateMany({
    where: { ticketId: { in: ticketIds } },
    data: {
      status: 'open',
      category: null,
      priority: null,
      sentiment: null,
      shouldEscalate: null,
      triagedAt: null,
    },
  });
}
