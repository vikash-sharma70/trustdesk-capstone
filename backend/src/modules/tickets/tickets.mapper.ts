import type { Customer, DraftReply, Ticket, TriageResult } from '@prisma/client';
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

export interface LatestTriageDto {
  run_id: string;
  category: TriageResult['category'];
  priority: TriageResult['priority'];
  sentiment: string;
  should_escalate: boolean;
  reason_summary: string;
  created_at: string;
}

export interface LatestDraftDto {
  draft_id: string;
  run_id: string;
  status: DraftReply['status'];
  citations: string[];
  should_escalate: boolean;
  created_at: string;
}

export interface TicketDetailDto extends Omit<TicketListItemDto, 'customer'> {
  body: string;
  customer: CustomerDto;
  order: OrderDto | null;
  latest_triage: LatestTriageDto | null;
  latest_draft: LatestDraftDto | null;
}

export interface TicketAiHistory {
  latestTriage: TriageResult | null;
  latestDraft: DraftReply | null;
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

export function toTicketDetailDto(
  ticket: TicketWithContext,
  history: TicketAiHistory = { latestTriage: null, latestDraft: null },
): TicketDetailDto {
  const { latestTriage: t, latestDraft: d } = history;
  return {
    ...baseTicket(ticket),
    body: ticket.body,
    triage: toTriageDto(ticket),
    customer: toCustomerDto(ticket.customer),
    order: ticket.order ? toOrderDto(ticket.order) : null,
    latest_triage: t
      ? {
          run_id: t.runId,
          category: t.category,
          priority: t.priority,
          sentiment: t.sentiment,
          should_escalate: t.shouldEscalate,
          reason_summary: t.reasonSummary,
          created_at: toIso(t.createdAt),
        }
      : null,
    latest_draft: d
      ? {
          draft_id: d.draftId,
          run_id: d.runId,
          status: d.status,
          citations: d.citations,
          should_escalate: d.shouldEscalate,
          created_at: toIso(d.createdAt),
        }
      : null,
  };
}
