import { TicketCategory, TicketChannel, TicketPriority, TicketStatus } from '@prisma/client';
import { z } from 'zod';
import { paginationQuery, resourceId, storableText } from '../../lib/schemas.js';

export const ticketParams = z.object({ ticketId: resourceId });

export const listTicketsQuery = paginationQuery.extend({
  status: z.enum(TicketStatus).optional(),
  category: z.enum(TicketCategory).optional(),
  priority: z.enum(TicketPriority).optional(),
  customer_id: resourceId.optional(),
});

export type ListTicketsQuery = z.infer<typeof listTicketsQuery>;

/**
 * New ticket. `subject` and `body` are validated but stored exactly as received
 * (no trimming or normalisation) to keep the original customer message auditable.
 */
export const createTicketSchema = z.object({
  customer_id: resourceId,
  order_id: resourceId.nullish(),
  channel: z.enum(TicketChannel),
  subject: storableText(200),
  body: storableText(10_000),
});

export type CreateTicketInput = z.infer<typeof createTicketSchema>;
