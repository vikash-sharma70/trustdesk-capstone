import { ToolActionStatus } from '@prisma/client';
import { z } from 'zod';
import { paginationQuery, resourceId, storableText } from '../../lib/schemas.js';

/** Envelope of a tool action request; the payload is validated per tool by the service. */
export const createActionSchema = z
  .object({
    ticket_id: resourceId,
    tool_name: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z][a-z0-9_]*$/, 'must be a tool name such as create_replacement_order'),
    payload: z.record(z.string(), z.unknown()),
    /** Draft whose recommendation this request follows (links the action to the AI run). */
    source_draft_id: resourceId.optional(),
  })
  .strict();
export type CreateActionInput = z.infer<typeof createActionSchema>;

export const actionParams = z.object({ actionId: resourceId });

export const listActionsQuery = paginationQuery.extend({
  ticket_id: resourceId.optional(),
  status: z.enum(ToolActionStatus).optional(),
  tool_name: z.string().max(64).optional(),
});
export type ListActionsQuery = z.infer<typeof listActionsQuery>;

const reasonText = storableText(1000).refine(
  (value) => value.trim().length >= 3,
  'must be at least 3 characters',
);

export const approveSchema = z.object({ reason: reasonText.optional() }).strict();
export const rejectSchema = z.object({ reason: reasonText }).strict();
export const cancelSchema = z.object({ reason: reasonText.optional() }).strict();
