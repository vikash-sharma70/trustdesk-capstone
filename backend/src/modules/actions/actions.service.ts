import { Prisma, type PrismaClient, type ToolActionStatus } from '@prisma/client';
import { evaluateToolRequest, type ToolRequestVerdict } from '../../guardrails/toolPolicy.js';
import {
  ConflictError,
  ForbiddenError,
  GuardrailBlockedError,
  IdempotencyConflictError,
  NotFoundError,
  ToolExecutionError,
  ValidationError,
} from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import type { Logger } from '../../lib/logger.js';
import type { Paginated } from '../../lib/schemas.js';
import { analyseTicket } from '../agent/agent.context.js';
import { actorOf, type AuthUser } from '../auth/auth.types.js';
import type { TicketWithContext } from '../tickets/tickets.mapper.js';
import type { TicketsRepository } from '../tickets/tickets.repository.js';
import type { ToolsService } from '../tools/tools.service.js';
import { toToolActionDto, type ToolActionDto } from './actions.mapper.js';
import type { ActionsRepository } from './actions.repository.js';
import type { CreateActionInput, ListActionsQuery } from './actions.schemas.js';
import type { ToolExecutor } from './executors.js';
import { IDEMPOTENCY_KEY, payloadSchema, requestHash } from './payload.js';

/**
 * Tool action lifecycle:
 *
 *   request ──► approval_required ──approve──► approved ──execute──► executed
 *      │               │ reject / cancel          │ connector error ──► failed ──execute (retry)
 *      │               ▼                          ▼
 *      │           rejected / cancelled       cancelled
 *      └─ no approval needed ──► approved ──auto-execute──► executed
 *
 * - Idempotency: the key is unique; the same key with the same request replays the stored
 *   action, a different request is rejected with IDEMPOTENCY_CONFLICT. Execution writes
 *   exactly one execution record per action (unique action_id and idempotency_key) while
 *   the action row is locked, so concurrent or repeated executes cannot double-execute.
 * - Guardrails at request time: catalog (tool exists, allowed category, required fields),
 *   payload integrity against the ticket's own records, and the KB policy. Policy
 *   exceptions (goodwill etc.) always need manager approval; hard violations are blocked.
 * - Four-eyes: the requester can never approve their own action.
 */

const MANAGER_ROLES = new Set<AuthUser['role']>(['support_manager', 'admin']);
const CLOSED_TICKET = new Set(['resolved', 'closed']);
const EXECUTABLE: ToolActionStatus[] = ['approved', 'failed'];
const CANCELLABLE: ToolActionStatus[] = ['approval_required', 'approved', 'failed'];

export interface ActionsServiceDeps {
  db: PrismaClient;
  repository: ActionsRepository;
  tickets: TicketsRepository;
  tools: ToolsService;
  executors: Record<string, ToolExecutor>;
  logger: Logger;
  timeZone: string;
}

export interface ActionResult {
  action: ToolActionDto;
  /** True when an idempotent retry returned an existing action or execution. */
  replayed: boolean;
}

/** Connector failure inside the execution transaction (rolls it back). */
class ConnectorFailure extends Error {}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export class ActionsService {
  constructor(private readonly deps: ActionsServiceDeps) {}

  // ------------------------------------------------------------------ request ----------
  async requestAction(input: CreateActionInput, user: AuthUser): Promise<ActionResult> {
    const { repository, tools, tickets, logger } = this.deps;
    const key = IDEMPOTENCY_KEY.safeParse(input.payload.idempotency_key);
    if (!key.success) {
      throw new ValidationError('Request validation failed', [
        {
          path: 'payload.idempotency_key',
          message:
            input.payload.idempotency_key === undefined
              ? 'is required'
              : (key.error.issues[0]?.message ?? 'is invalid'),
        },
      ]);
    }
    const hash = requestHash(input);

    // Replays are answered before any re-validation: state may have legitimately moved on
    // (e.g. the escalation already changed the ticket status).
    const existing = await repository.findByIdempotencyKey(key.data);
    if (existing) return this.replayOrConflict(existing, hash);

    const catalog = await tools.getCatalog();
    const tool = catalog.get(input.tool_name);
    if (!tool) {
      throw new ValidationError('Unknown tool', [
        { path: 'tool_name', message: `'${input.tool_name}' is not in the tool catalog` },
      ]);
    }

    const ticket = await tickets.findWithContext(input.ticket_id);
    if (!ticket) throw new NotFoundError('Ticket', input.ticket_id);
    if (CLOSED_TICKET.has(ticket.status)) {
      throw new ConflictError('Tool actions cannot be requested for a closed ticket', {
        ticket_status: ticket.status,
      });
    }
    const category = ticket.category;
    if (!category) {
      throw new ConflictError('The ticket must be triaged before tool actions can be requested');
    }

    const payload = this.parsePayload(tool.requiredFields, input.payload);
    this.checkPayloadAgainstTicket(payload, ticket);
    const sourceRunId = await this.resolveSourceRun(input, ticket.ticketId);

    const analysis = analyseTicket(ticket, this.deps.timeZone);
    let verdict: ToolRequestVerdict = evaluateToolRequest(tool.toolName, {
      category,
      catalog,
      facts: analysis.facts,
      signals: analysis.signals,
      scan: analysis.scan,
    });
    if (
      verdict.outcome === 'allowed' &&
      tool.maxAmountInr !== null &&
      typeof payload.amount === 'number' &&
      payload.amount > tool.maxAmountInr
    ) {
      verdict = {
        outcome: 'exception',
        reason: `amount exceeds the standard limit of INR ${tool.maxAmountInr}; manager approval required`,
        policy_ref: tool.toolName === 'issue_coupon' ? 'KB-COUPON-001' : 'tool_actions.json',
      };
    }
    if (verdict.outcome === 'blocked') {
      logger.warn(
        {
          ticketId: ticket.ticketId,
          tool: tool.toolName,
          reason: verdict.reason,
          actor: actorOf(user),
        },
        'tool action blocked by policy',
      );
      throw new GuardrailBlockedError(`Policy does not allow '${tool.toolName}' for this ticket`, {
        tool_name: tool.toolName,
        reason: verdict.reason,
        policy_ref: verdict.policy_ref,
      });
    }

    const requiresApproval = tool.requiresHumanApproval || verdict.outcome === 'exception';
    let created;
    try {
      created = await repository.create({
        actionId: newId('act'),
        ticketId: ticket.ticketId,
        toolName: tool.toolName,
        payload: payload as Prisma.InputJsonObject,
        riskLevel: tool.riskLevel,
        requiresHumanApproval: requiresApproval,
        status: requiresApproval ? 'approval_required' : 'approved',
        idempotencyKey: key.data,
        requestHash: hash,
        policyCheck: { ...verdict },
        requestedBy: actorOf(user),
        sourceRunId,
      });
    } catch (error) {
      // Lost a race with a concurrent request using the same key.
      if (isUniqueViolation(error)) {
        const winner = await repository.findByIdempotencyKey(key.data);
        if (winner) return this.replayOrConflict(winner, hash);
      }
      throw error;
    }
    logger.info(
      {
        actionId: created.actionId,
        tool: created.toolName,
        status: created.status,
        policy: verdict.outcome,
      },
      'tool action requested',
    );

    if (!requiresApproval) {
      // Low-risk tools that the catalog does not gate behind approval run immediately.
      try {
        const executed = await this.executeAction(created.actionId, user);
        return { action: executed.action, replayed: false };
      } catch (error) {
        if (!(error instanceof ToolExecutionError)) throw error;
        return { action: await this.getAction(created.actionId), replayed: false };
      }
    }
    return { action: toToolActionDto(created), replayed: false };
  }

  // ------------------------------------------------------------------ review -----------
  approveAction(actionId: string, reviewer: AuthUser, reason?: string): Promise<ToolActionDto> {
    return this.review(actionId, reviewer, 'approved', reason ?? 'Approved');
  }

  rejectAction(actionId: string, reviewer: AuthUser, reason: string): Promise<ToolActionDto> {
    return this.review(actionId, reviewer, 'rejected', reason);
  }

  private review(
    actionId: string,
    reviewer: AuthUser,
    decision: 'approved' | 'rejected',
    reason: string,
  ): Promise<ToolActionDto> {
    const { repository } = this.deps;
    return repository.transaction(async (tx) => {
      if (!(await repository.lock(tx, actionId))) throw new NotFoundError('Tool action', actionId);
      const action = await repository.findById(actionId, tx);
      if (!action) throw new NotFoundError('Tool action', actionId);
      if (action.status !== 'approval_required') {
        throw new ConflictError(
          `Action is '${action.status}'; only actions awaiting approval can be reviewed`,
          {
            status: action.status,
          },
        );
      }
      if (action.requestedBy === actorOf(reviewer)) {
        throw new ForbiddenError('The requester of an action cannot review it (four-eyes rule)');
      }
      await tx.approval.create({
        data: {
          approvalId: newId('apr'),
          actionId,
          reviewerId: reviewer.id,
          decision,
          reason: reason.trim(),
        },
      });
      await repository.transition(tx, actionId, ['approval_required'], { status: decision });
      this.deps.logger.info({ actionId, decision, reviewer: reviewer.id }, 'tool action reviewed');
      return toToolActionDto(await this.load(actionId, tx));
    });
  }

  async cancelAction(actionId: string, user: AuthUser, reason?: string): Promise<ToolActionDto> {
    const { repository } = this.deps;
    return repository.transaction(async (tx) => {
      if (!(await repository.lock(tx, actionId))) throw new NotFoundError('Tool action', actionId);
      const action = await repository.findById(actionId, tx);
      if (!action) throw new NotFoundError('Tool action', actionId);
      if (action.requestedBy !== actorOf(user) && !MANAGER_ROLES.has(user.role)) {
        throw new ForbiddenError('Only the requester or a manager can cancel this action');
      }
      if (!CANCELLABLE.includes(action.status)) {
        throw new ConflictError(`Action is '${action.status}' and can no longer be cancelled`, {
          status: action.status,
        });
      }
      await repository.transition(tx, actionId, CANCELLABLE, {
        status: 'cancelled',
        result: { cancelled_by: actorOf(user), reason: reason?.trim() ?? null },
      });
      return toToolActionDto(await this.load(actionId, tx));
    });
  }

  // ------------------------------------------------------------------ execute ----------
  async executeAction(actionId: string, user: AuthUser): Promise<ActionResult> {
    const { repository, executors, logger } = this.deps;
    const actor = actorOf(user);
    try {
      return await repository.transaction(async (tx) => {
        if (!(await repository.lock(tx, actionId)))
          throw new NotFoundError('Tool action', actionId);
        const action = await repository.findById(actionId, tx);
        if (!action) throw new NotFoundError('Tool action', actionId);

        if (action.status === 'executed')
          return { action: toToolActionDto(action), replayed: true };
        if (!EXECUTABLE.includes(action.status)) {
          throw new ConflictError(
            action.status === 'approval_required'
              ? 'This action requires human approval before it can be executed'
              : `Action is '${action.status}' and cannot be executed`,
            { status: action.status },
          );
        }
        if (
          action.requiresHumanApproval &&
          !action.approvals.some((a) => a.decision === 'approved')
        ) {
          throw new ConflictError('This action has no recorded approval');
        }

        // Defence in depth: the catalog must still allow the tool for the ticket's category.
        const [ticket, tool] = await Promise.all([
          tx.ticket.findUnique({
            where: { ticketId: action.ticketId },
            select: { category: true },
          }),
          tx.toolCatalog.findUnique({ where: { toolName: action.toolName } }),
        ]);
        if (!tool || !ticket?.category || !tool.allowedCategories.includes(ticket.category)) {
          throw new GuardrailBlockedError('The tool is no longer allowed for this ticket', {
            tool_name: action.toolName,
            ticket_category: ticket?.category ?? null,
          });
        }

        const executor = executors[action.toolName];
        if (!executor)
          throw new ConnectorFailure(`no connector is configured for '${action.toolName}'`);
        const now = new Date();
        let outcome;
        try {
          outcome = await executor({
            tx,
            action: {
              actionId: action.actionId,
              ticketId: action.ticketId,
              toolName: action.toolName,
              payload: action.payload as Record<string, unknown>,
              idempotencyKey: action.idempotencyKey,
            },
            actor,
            now,
          });
        } catch (error) {
          throw new ConnectorFailure(error instanceof Error ? error.message : 'connector error');
        }

        await tx.toolExecution.create({
          data: {
            actionId: action.actionId,
            toolName: action.toolName,
            idempotencyKey: action.idempotencyKey,
            externalRef: outcome.externalRef,
            result: outcome.result as Prisma.InputJsonObject,
          },
        });
        await repository.transition(tx, actionId, EXECUTABLE, {
          status: 'executed',
          result: { ...outcome.result, executed_by: actor } as Prisma.InputJsonObject,
          executedAt: now,
          error: null,
        });
        logger.info(
          { actionId, tool: action.toolName, ref: outcome.externalRef },
          'tool action executed',
        );
        return { action: toToolActionDto(await this.load(actionId, tx)), replayed: false };
      });
    } catch (error) {
      if (!(error instanceof ConnectorFailure)) throw error;
      // The transaction rolled back every side effect; record the failure for a later retry.
      await this.deps.db.toolActionRequest.updateMany({
        where: { actionId, status: { in: EXECUTABLE } },
        data: { status: 'failed', error: error.message.slice(0, 1000) },
      });
      logger.warn({ actionId, err: error.message }, 'tool action execution failed');
      throw new ToolExecutionError('Tool execution failed; the action can be retried', {
        action_id: actionId,
        reason: error.message,
      });
    }
  }

  // ------------------------------------------------------------------ queries ----------
  async getAction(actionId: string): Promise<ToolActionDto> {
    const action = await this.deps.repository.findById(actionId);
    if (!action) throw new NotFoundError('Tool action', actionId);
    return toToolActionDto(action);
  }

  async listActions(query: ListActionsQuery): Promise<Paginated<ToolActionDto>> {
    const { rows, total } = await this.deps.repository.list(query);
    return {
      data: rows.map(toToolActionDto),
      pagination: { limit: query.limit, offset: query.offset, total },
    };
  }

  // ------------------------------------------------------------------ helpers ----------
  private async load(actionId: string, tx: Prisma.TransactionClient) {
    const action = await this.deps.repository.findById(actionId, tx);
    if (!action) throw new NotFoundError('Tool action', actionId);
    return action;
  }

  private replayOrConflict(
    existing: Parameters<typeof toToolActionDto>[0],
    hash: string,
  ): ActionResult {
    if (existing.requestHash !== hash) {
      throw new IdempotencyConflictError(
        'This idempotency key was already used for a different request',
        { idempotency_key: existing.idempotencyKey },
      );
    }
    return { action: toToolActionDto(existing), replayed: true };
  }

  private parsePayload(
    requiredFields: string[],
    payload: Record<string, unknown>,
  ): Record<string, unknown> {
    const parsed = payloadSchema(requiredFields).safeParse(payload);
    if (!parsed.success) {
      throw new ValidationError(
        'Request validation failed',
        parsed.error.issues.map((issue) => ({
          path: ['payload', ...issue.path].join('.'),
          message: issue.message,
        })),
      );
    }
    return parsed.data as Record<string, unknown>;
  }

  /** Payload references must point at the ticket's own customer, order, item and tracking. */
  private checkPayloadAgainstTicket(
    payload: Record<string, unknown>,
    ticket: TicketWithContext,
  ): void {
    const problems: Array<{ path: string; message: string }> = [];
    const order = ticket.order;
    if ('ticket_id' in payload && payload.ticket_id !== ticket.ticketId) {
      problems.push({
        path: 'payload.ticket_id',
        message: 'must be the ticket the action is requested for',
      });
    }
    if ('customer_id' in payload && payload.customer_id !== ticket.customerId) {
      problems.push({ path: 'payload.customer_id', message: "must be the ticket's customer" });
    }
    if ('order_id' in payload && (!order || payload.order_id !== order.orderId)) {
      problems.push({ path: 'payload.order_id', message: "must be the ticket's linked order" });
    }
    if ('sku' in payload && !order?.items.some((item) => item.sku === payload.sku)) {
      problems.push({ path: 'payload.sku', message: 'must be an item of the order' });
    }
    if (
      'tracking_number' in payload &&
      (!order?.trackingNumber || payload.tracking_number !== order.trackingNumber)
    ) {
      problems.push({
        path: 'payload.tracking_number',
        message: "must be the order's tracking number",
      });
    }
    if (
      'order_id' in payload &&
      'amount' in payload &&
      order &&
      typeof payload.amount === 'number' &&
      payload.amount > order.total.toNumber()
    ) {
      problems.push({ path: 'payload.amount', message: 'must not exceed the order total' });
    }
    if (problems.length > 0) {
      throw new GuardrailBlockedError('The payload does not match the ticket records', problems);
    }
  }

  private async resolveSourceRun(
    input: CreateActionInput,
    ticketId: string,
  ): Promise<string | null> {
    if (!input.source_draft_id) return null;
    const draft = await this.deps.db.draftReply.findUnique({
      where: { draftId: input.source_draft_id },
      select: { ticketId: true, runId: true, recommendedActions: true },
    });
    if (!draft || draft.ticketId !== ticketId) {
      throw new ValidationError('Request validation failed', [
        { path: 'source_draft_id', message: 'must be a draft of the same ticket' },
      ]);
    }
    const recommended = Array.isArray(draft.recommendedActions)
      ? (draft.recommendedActions as Array<{ tool_name?: unknown }>)
      : [];
    if (!recommended.some((a) => a.tool_name === input.tool_name)) {
      throw new GuardrailBlockedError('The source draft did not recommend this tool', {
        tool_name: input.tool_name,
        source_draft_id: input.source_draft_id,
      });
    }
    return draft.runId;
  }
}
