import type { Prisma, PrismaClient } from '@prisma/client';
import type { TicketAiHistory, TicketWithContext, TicketWithCustomer } from './tickets.mapper.js';
import type { ListTicketsQuery } from './tickets.schemas.js';

/**
 * Data access for tickets. Queries select explicit relations only; the
 * `expectedLabels` relation is deliberately never included.
 */
export class TicketsRepository {
  constructor(private readonly db: PrismaClient) {}

  async list(query: ListTicketsQuery): Promise<{ rows: TicketWithCustomer[]; total: number }> {
    const where: Prisma.TicketWhereInput = {
      ...(query.status && { status: query.status }),
      ...(query.category && { category: query.category }),
      ...(query.priority && { priority: query.priority }),
      ...(query.customer_id && { customerId: query.customer_id }),
    };

    const [rows, total] = await this.db.$transaction([
      this.db.ticket.findMany({
        where,
        include: { customer: true },
        orderBy: [{ createdAt: 'desc' }, { ticketId: 'asc' }],
        take: query.limit,
        skip: query.offset,
      }),
      this.db.ticket.count({ where }),
    ]);
    return { rows, total };
  }

  findWithContext(ticketId: string): Promise<TicketWithContext | null> {
    return this.db.ticket.findUnique({
      where: { ticketId },
      include: { customer: true, order: { include: { items: true } } },
    });
  }

  /** Most recent triage result and draft (AI history shown on the ticket detail). */
  async latestAiHistory(ticketId: string): Promise<TicketAiHistory> {
    const [latestTriage, latestDraft] = await Promise.all([
      this.db.triageResult.findFirst({ where: { ticketId }, orderBy: { createdAt: 'desc' } }),
      this.db.draftReply.findFirst({ where: { ticketId }, orderBy: { createdAt: 'desc' } }),
    ]);
    return { latestTriage, latestDraft };
  }

  create(data: Prisma.TicketUncheckedCreateInput): Promise<TicketWithContext> {
    return this.db.ticket.create({
      data,
      include: { customer: true, order: { include: { items: true } } },
    });
  }
}
