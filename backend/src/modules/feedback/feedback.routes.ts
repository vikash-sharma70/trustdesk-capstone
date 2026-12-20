import { Router } from 'express';
import { parseInput } from '../../lib/validation.js';
import { currentUser } from '../../middleware/authenticate.js';
import { feedbackParams, feedbackSummaryQuery, putFeedbackSchema } from './feedback.schemas.js';
import type { FeedbackService } from './feedback.service.js';

/** Mounted at the API root: `/agent-runs/:runId/feedback` and `/feedback/summary`. */
export function createFeedbackRouter(service: FeedbackService): Router {
  const router = Router();

  /** PUT /agent-runs/:runId/feedback -> rate a triage or draft run (replaces your rating). */
  router.put('/agent-runs/:runId/feedback', async (req, res) => {
    const { runId } = parseInput(feedbackParams, req.params);
    const input = parseInput(putFeedbackSchema, req.body);
    res.json(await service.put(runId, currentUser(req), input));
  });

  /** GET /agent-runs/:runId/feedback -> all ratings of one run with a summary. */
  router.get('/agent-runs/:runId/feedback', async (req, res) => {
    const { runId } = parseInput(feedbackParams, req.params);
    res.json(await service.forRun(runId));
  });

  /** GET /feedback/summary -> quality ratings across runs, by run type. */
  router.get('/feedback/summary', async (req, res) => {
    res.json(await service.summary(parseInput(feedbackSummaryQuery, req.query)));
  });

  return router;
}
