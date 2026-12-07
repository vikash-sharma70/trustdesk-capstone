import type { DraftStatus, Prisma, PrismaClient } from '@prisma/client';
import { scanHumanEdit } from '../../guardrails/outputScanner.js';
import {
  ConflictError,
  ForbiddenError,
  GuardrailBlockedError,
  NotFoundError,
} from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import type { Logger } from '../../lib/logger.js';
import { actorOf, type AuthUser } from '../auth/auth.types.js';
import type { DraftResponseDto } from './agent.mapper.js';
import type { AgentQueries } from './agent.queries.js';

/**
 * Human review of AI drafts:
 *
 *   generated ──edit──► edited ──approve──► approved ──send──► sent
 *        │                │  ▲                 │
 *        └──approve───────┘  └──── edit ───────┘   (editing an approved draft needs re-approval)
 *   generated / edited / approved ──reject──► rejected
 *
 * Only approved drafts can be sent. Drafts flagged for escalation can only be approved by a
 * manager or admin. Every decision is stored as an approval with reviewer, time and reason.
 */

const MANAGER_ROLES = new Set<AuthUser['role']>(['support_manager', 'admin']);
const EDITABLE: DraftStatus[] = ['generated', 'edited', 'approved'];
const APPROVABLE: DraftStatus[] = ['generated', 'edited'];
const REJECTABLE: DraftStatus[] = ['generated', 'edited', 'approved'];

export class DraftWorkflowService {
  constructor(
    private readonly db: PrismaClient,
    private readonly queries: AgentQueries,
    private readonly logger: Logger,
  ) {}

  async edit(draftId: string, user: AuthUser, body: string): Promise<DraftResponseDto> {
    const violations = scanHumanEdit(body);
    if (violations.length > 0) {
      throw new GuardrailBlockedError('The edited reply contains sensitive data', violations);
    }
    await this.inTransaction(draftId, EDITABLE, 'edited', async (tx, draft) => {
      await tx.draftReply.update({
        where: { draftId },
        data: {
          status: 'edited',
          body,
          originalBody: draft.originalBody ?? draft.body,
          editedBy: actorOf(user),
          editedAt: new Date(),
        },
      });
    });
    this.logger.info({ draftId, editor: user.id }, 'draft edited');
    return this.queries.getDraft(draftId);
  }

  async approve(draftId: string, user: AuthUser, reason?: string): Promise<DraftResponseDto> {
    await this.inTransaction(draftId, APPROVABLE, 'approved', async (tx, draft) => {
      if (draft.shouldEscalate && !MANAGER_ROLES.has(user.role)) {
        throw new ForbiddenError('Drafts flagged for escalation must be approved by a manager');
      }
      await tx.approval.create({
        data: {
          approvalId: newId('apr'),
          draftId,
          reviewerId: user.id,
          decision: 'approved',
          reason: reason?.trim() ?? 'Approved',
        },
      });
      await tx.draftReply.update({ where: { draftId }, data: { status: 'approved' } });
    });
    this.logger.info({ draftId, reviewer: user.id }, 'draft approved');
    return this.queries.getDraft(draftId);
  }

  async reject(draftId: string, user: AuthUser, reason: string): Promise<DraftResponseDto> {
    await this.inTransaction(draftId, REJECTABLE, 'rejected', async (tx) => {
      await tx.approval.create({
        data: {
          approvalId: newId('apr'),
          draftId,
          reviewerId: user.id,
          decision: 'rejected',
          reason: reason.trim(),
        },
      });
      await tx.draftReply.update({ where: { draftId }, data: { status: 'rejected' } });
    });
    this.logger.info({ draftId, reviewer: user.id }, 'draft rejected');
    return this.queries.getDraft(draftId);
  }

  /** Marks an approved draft as sent (delivery channel is out of scope: mock send). */
  async send(draftId: string, user: AuthUser): Promise<DraftResponseDto> {
    await this.inTransaction(draftId, ['approved'], 'sent', async (tx, draft) => {
      await tx.draftReply.update({
        where: { draftId },
        data: { status: 'sent', sentBy: actorOf(user), sentAt: new Date() },
      });
      // The ticket now waits for the customer (unless it was already closed).
      await tx.ticket.updateMany({
        where: { ticketId: draft.ticketId, status: { in: ['open', 'escalated', 'pending'] } },
        data: { status: 'pending' },
      });
    });
    this.logger.info({ draftId, sender: user.id }, 'draft sent');
    return this.queries.getDraft(draftId);
  }

  /** Locks the draft row, checks the allowed source states, then applies the change. */
  private async inTransaction(
    draftId: string,
    from: DraftStatus[],
    target: DraftStatus,
    apply: (
      tx: Prisma.TransactionClient,
      draft: {
        ticketId: string;
        body: string;
        originalBody: string | null;
        shouldEscalate: boolean;
      },
    ) => Promise<void>,
  ): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          ticket_id: string;
          status: DraftStatus;
          body: string;
          original_body: string | null;
          should_escalate: boolean;
        }>
      >`SELECT ticket_id, status, body, original_body, should_escalate
        FROM draft_replies WHERE draft_id = ${draftId} FOR UPDATE`;
      const row = rows[0];
      if (!row) throw new NotFoundError('Draft', draftId);
      if (!from.includes(row.status)) {
        throw new ConflictError(`Draft is '${row.status}' and cannot become '${target}'`, {
          status: row.status,
        });
      }
      await apply(tx, {
        ticketId: row.ticket_id,
        body: row.body,
        originalBody: row.original_body,
        shouldEscalate: row.should_escalate,
      });
    });
  }
}
