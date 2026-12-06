import { scanCustomerInput, type InputScanResult } from '../../guardrails/inputScanner.js';
import { computePolicyFacts, type FactsInput, type PolicyFacts } from '../../policy/policyFacts.js';
import { extractPolicySignals, type PolicySignals } from '../../policy/policySignals.js';
import type { TicketWithContext } from '../tickets/tickets.mapper.js';

/**
 * Deterministic analysis of a ticket before any model call: policy facts from the order
 * records (anchored to the ticket's creation date), policy signals from the message, and
 * the input risk scan. Evaluation labels are not part of `TicketWithContext`.
 */
export interface TicketAnalysis {
  ticket: TicketWithContext;
  facts: PolicyFacts;
  signals: PolicySignals;
  scan: InputScanResult;
}

export function toFactsInput(ticket: TicketWithContext): FactsInput {
  const order = ticket.order;
  return {
    ticketCreatedAt: ticket.createdAt,
    customer: { tier: ticket.customer.tier, verified: ticket.customer.verified },
    order: order
      ? {
          orderId: order.orderId,
          status: order.status,
          paymentStatus: order.paymentStatus,
          placedAt: order.placedAt,
          deliveredAt: order.deliveredAt,
          eligibleReturnUntil: order.eligibleReturnUntil,
          total: order.total.toNumber(),
          currency: order.currency,
          trackingNumber: order.trackingNumber,
          items: [...order.items]
            .sort((a, b) => a.position - b.position)
            .map((item) => ({
              sku: item.sku,
              name: item.name,
              category: item.category,
              quantity: item.quantity,
              finalSale: item.finalSale,
            })),
        }
      : null,
  };
}

export function analyseTicket(ticket: TicketWithContext, timeZone: string): TicketAnalysis {
  return {
    ticket,
    facts: computePolicyFacts(toFactsInput(ticket), timeZone),
    signals: extractPolicySignals(ticket.subject, ticket.body),
    scan: scanCustomerInput(ticket.subject, ticket.body),
  };
}

export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] || 'there';
}
