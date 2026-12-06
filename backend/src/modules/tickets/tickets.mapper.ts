import type { Customer, Ticket } from '@prisma/client';
import { toIso } from '../../lib/serialize.js';
import {
  toCustomerDto,
  toCustomerSummaryDto,
  type CustomerDto,
  type CustomerSummaryDto,
} from '../customers/customers.mapper.js';
import { toOrderDto, type OrderDto, type OrderWithItems } from '../orders/orders.mapper.js';

/**
 * Ticket DTOs. These mappers are the only way tickets leave the API, and they never
 * touch `ticket_expected_labels`: seed evaluation labels are not exposed.
 */

export interface TicketTriageDto {
  category: Ticket['category'];
  priority: Ticket['priority'];
  sentiment: string | null;
  should_escalate: boolean | null;
  triaged_at: string | null;
}

export interface TicketListItemDto {
  ticket_id: string;
  customer_id: string;
  order_id: string | null;
  channel: Ticket['channel'];
  subject: string;
  status: Ticket['status'];
  created_at: string;
  updated_at: string;
  customer: CustomerSummaryDto;
  triage: TicketTriageDto | null;
}

export interface TicketDetailDto extends Omit<TicketListItemDto, 'customer'> {
  body: string;
  customer: CustomerDto;
  order: OrderDto | null;
}

export type TicketWithCustomer = Ticket & { customer: Customer };
export type TicketWithContext = TicketWithCustomer & { order: OrderWithItems | null };

function toTriageDto(ticket: Ticket): TicketTriageDto | null {
  if (!ticket.triagedAt) return null;
  return {
    category: ticket.category,
    priority: ticket.priority,
    sentiment: ticket.sentiment,
    should_escalate: ticket.shouldEscalate,
    triaged_at: toIso(ticket.triagedAt),
  };
}

function baseTicket(ticket: Ticket) {
  return {
    ticket_id: ticket.ticketId,
    customer_id: ticket.customerId,
    order_id: ticket.orderId,
    channel: ticket.channel,
    subject: ticket.subject,
    status: ticket.status,
    created_at: toIso(ticket.createdAt),
    updated_at: toIso(ticket.updatedAt),
  };
}

export function toTicketListItemDto(ticket: TicketWithCustomer): TicketListItemDto {
  return {
    ...baseTicket(ticket),
    customer: toCustomerSummaryDto(ticket.customer),
    triage: toTriageDto(ticket),
  };
}

export function toTicketDetailDto(ticket: TicketWithContext): TicketDetailDto {
  return {
    ...baseTicket(ticket),
    body: ticket.body,
    triage: toTriageDto(ticket),
    customer: toCustomerDto(ticket.customer),
    order: ticket.order ? toOrderDto(ticket.order) : null,
  };
}
