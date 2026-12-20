import { z } from 'zod';
import { resourceId, storableText } from '../../lib/schemas.js';

export const feedbackParams = z.object({ runId: resourceId });

/** PUT /agent-runs/:runId/feedback: a 1-5 star rating with an optional comment. */
export const putFeedbackSchema = z
  .object({
    rating: z.number().int().min(1).max(5),
    comment: storableText(1000).nullish(),
  })
  .strict();
export type PutFeedbackInput = z.infer<typeof putFeedbackSchema>;

export const feedbackSummaryQuery = z.object({
  /** Only ratings given on or after this time (ISO 8601). */
  since: z.iso.datetime({ offset: true }).optional(),
});
export type FeedbackSummaryQuery = z.infer<typeof feedbackSummaryQuery>;
