import { EvalRunStatus } from '@prisma/client';
import { z } from 'zod';
import { paginationQuery, resourceId } from '../../lib/schemas.js';

export const createEvalRunSchema = z
  .object({
    /** Subset of `data/eval_cases.jsonl` to run; omitted = all cases. */
    case_ids: z.array(resourceId).min(1).max(100).optional(),
    /** Answer-requirement judge: deterministic `rules` or `llm` (LLM-as-judge). */
    judge: z.enum(['rules', 'llm']).optional(),
  })
  .strict();
export type CreateEvalRunInput = z.infer<typeof createEvalRunSchema>;

export const evalRunParams = z.object({ evalRunId: resourceId });

export const listEvalRunsQuery = paginationQuery.extend({
  status: z.enum(EvalRunStatus).optional(),
});
export type ListEvalRunsQuery = z.infer<typeof listEvalRunsQuery>;
