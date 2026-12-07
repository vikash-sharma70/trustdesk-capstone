import { Router, type RequestHandler } from 'express';
import { parseInput } from '../../lib/validation.js';
import { currentUser } from '../../middleware/authenticate.js';
import { actorOf } from '../auth/auth.types.js';
import { createEvalRunSchema, evalRunParams, listEvalRunsQuery } from './evals.schemas.js';
import type { EvalService } from './evals.service.js';

export interface EvalsRouterDeps {
  /** Gate for starting and cancelling runs (admins manage evals per the API contract). */
  requireAdmin: RequestHandler;
}

/** Mounted at the API root: `/eval-runs` and `/eval-cases`. */
export function createEvalsRouter(service: EvalService, { requireAdmin }: EvalsRouterDeps): Router {
  const router = Router();

  /**
   * POST /eval-runs -> start a run over all (or `case_ids`) eval cases. Returns 202 with the
   * queued run; poll GET /eval-runs/:id for progress. 409 while another run is active.
   */
  router.post('/eval-runs', requireAdmin, async (req, res) => {
    const input = parseInput(createEvalRunSchema, req.body ?? {});
    const run = await service.startRun(input, actorOf(currentUser(req)));
    res.status(202).location(`${req.baseUrl}/eval-runs/${run.eval_run_id}`).json(run);
  });

  /** GET /eval-runs -> run summaries, newest first (`status`, `limit`, `offset`). */
  router.get('/eval-runs', async (req, res) => {
    res.json(await service.list(parseInput(listEvalRunsQuery, req.query)));
  });

  /** GET /eval-runs/:evalRunId -> metrics, adversarial checks and per-case results. */
  router.get('/eval-runs/:evalRunId', async (req, res) => {
    const { evalRunId } = parseInput(evalRunParams, req.params);
    res.json(await service.get(evalRunId));
  });

  /** GET /eval-runs/:evalRunId/report -> the evaluation report as Markdown. */
  router.get('/eval-runs/:evalRunId/report', async (req, res) => {
    const { evalRunId } = parseInput(evalRunParams, req.params);
    const report = await service.report(evalRunId);
    res
      .type('text/markdown; charset=utf-8')
      .setHeader('Content-Disposition', `attachment; filename="${evalRunId}.md"`)
      .send(report);
  });

  /** POST /eval-runs/:evalRunId/cancel -> stop after the cases in flight. */
  router.post('/eval-runs/:evalRunId/cancel', requireAdmin, async (req, res) => {
    const { evalRunId } = parseInput(evalRunParams, req.params);
    res.json(await service.cancel(evalRunId));
  });

  /** GET /eval-cases -> the loaded eval cases with their expected labels (evaluation view). */
  router.get('/eval-cases', async (_req, res) => {
    res.json({ data: await service.listCases() });
  });

  return router;
}
