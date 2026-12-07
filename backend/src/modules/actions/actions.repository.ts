import type { Prisma, PrismaClient, ToolActionStatus } from '@prisma/client';
import { actionInclude, type ToolActionWithRelations } from './actions.mapper.js';
import type { ListActionsQuery } from './actions.schemas.js';

type Db = PrismaClient | Prisma.TransactionClient;

/** Data access for tool actions, approvals and executions. */
export class ActionsRepository {
  constructor(private readonly db: PrismaClient) {}

  transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn);
  }

  findById(actionId: string, db: Db = this.db): Promise<ToolActionWithRelations | null> {
    return db.toolActionRequest.findUnique({ where: { actionId }, include: actionInclude });
  }

  findByIdempotencyKey(key: string): Promise<ToolActionWithRelations | null> {
    return this.db.toolActionRequest.findUnique({
      where: { idempotencyKey: key },
      include: actionInclude,
    });
  }

  /** Row lock for the duration of the transaction: serialises approve/execute races. */
  async lock(tx: Prisma.TransactionClient, actionId: string): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ action_id: string }>>`
      SELECT action_id FROM tool_action_requests WHERE action_id = ${actionId} FOR UPDATE`;
    return rows.length === 1;
  }

  create(data: Prisma.ToolActionRequestUncheckedCreateInput): Promise<ToolActionWithRelations> {
    return this.db.toolActionRequest.create({ data, include: actionInclude });
  }

  /** Conditional state transition; returns false when the action was not in `from`. */
  async transition(
    tx: Prisma.TransactionClient,
    actionId: string,
    from: ToolActionStatus[],
    data: Prisma.ToolActionRequestUpdateManyMutationInput,
  ): Promise<boolean> {
    const { count } = await tx.toolActionRequest.updateMany({
      where: { actionId, status: { in: from } },
      data,
    });
    return count === 1;
  }

  async list(query: ListActionsQuery): Promise<{ rows: ToolActionWithRelations[]; total: number }> {
    const where: Prisma.ToolActionRequestWhereInput = {
      ...(query.ticket_id && { ticketId: query.ticket_id }),
      ...(query.status && { status: query.status }),
      ...(query.tool_name && { toolName: query.tool_name }),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.toolActionRequest.findMany({
        where,
        include: actionInclude,
        orderBy: [{ createdAt: 'desc' }, { actionId: 'asc' }],
        take: query.limit,
        skip: query.offset,
      }),
      this.db.toolActionRequest.count({ where }),
    ]);
    return { rows, total };
  }
}
