import type { PrismaClient } from '@prisma/client';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import type { Paginated } from '../../lib/schemas.js';
import {
  toTicketDetailDto,
  toTicketListItemDto,
  type TicketDetailDto,
  type TicketListItemDto,
} from './tickets.mapper.js';
import type { TicketsRepository } from './tickets.repository.js';
import type { CreateTicketInput, ListTicketsQuery } from './tickets.schemas.js';

export class TicketsService {
  constructor(
    private readonly db: PrismaClient,
    private readonly repository: TicketsRepository,
  ) {}

  async listTickets(query: ListTicketsQuery): Promise<Paginated<TicketListItemDto>> {
    const { rows, total } = await this.repository.list(query);
    return {
      data: rows.map(toTicketListItemDto),
      pagination: { limit: query.limit, offset: query.offset, total },
    };
  }

  async getTicket(ticketId: string): Promise<TicketDetailDto> {
    const ticket = await this.repository.findWithContext(ticketId);
    if (!ticket) throw new NotFoundError('Ticket', ticketId);
    return toTicketDetailDto(ticket, await this.repository.latestAiHistory(ticketId));
  }

  /** Store an incoming ticket, linking customer and (optionally) one of their orders. */
  async createTicket(input: CreateTicketInput): Promise<TicketDetailDto> {
    const customer = await this.db.customer.findUnique({
      where: { customerId: input.customer_id },
      select: { customerId: true },
    });
    if (!customer) {
      throw new ValidationError('Unknown customer', [
        { path: 'customer_id', message: `customer '${input.customer_id}' does not exist` },
      ]);
    }

    if (input.order_id) {
      const order = await this.db.order.findUnique({
        where: { orderId: input.order_id },
        select: { customerId: true },
      });
      if (!order || order.customerId !== input.customer_id) {
        throw new ValidationError('Order does not belong to customer', [
          {
            path: 'order_id',
            message: `order '${input.order_id}' does not exist for customer '${input.customer_id}'`,
          },
        ]);
      }
    }

    const ticket = await this.repository.create({
      ticketId: newId('tkt'),
      customerId: input.customer_id,
      orderId: input.order_id ?? null,
      channel: input.channel,
      subject: input.subject,
      body: input.body,
      status: 'open',
      createdAt: new Date(),
    });
    return toTicketDetailDto(ticket);
  }
}
