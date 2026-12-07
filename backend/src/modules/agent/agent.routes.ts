import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { paginationQuery, resourceId, storableText } from '../../lib/schemas.js';
import { currentUser } from '../../middleware/authenticate.js';
import { parseInput } from '../../lib/validation.js';
import { actorOf } from '../auth/auth.types.js';
import type { AgentQueries } from './agent.queries.js';
import type { DraftService } from './draft.service.js';
import type { DraftWorkflowService } from './draftWorkflow.service.js';
import type { TriageService } from './triage.service.js';

const ticketParams = z.object({ ticketId: resourceId });
const runParams = z.object({ runId: resourceId });
const draftParams = z.object({ draftId: resourceId });
const reviewReason = storableText(1000).refine(
  (v) => v.trim().length >= 3,
  'must be at least 3 characters',
);
const editDraftSchema = z.object({ body: storableText(5000) }).strict();
const approveDraftSchema = z.object({ reason: reviewReason.optional() }).strict();
const rejectDraftSchema = z.object({ reason: reviewReason }).strict();

export interface AgentRouterDeps {
  triage: TriageService;
  drafts: DraftService;
  queries: AgentQueries;
  workflow: DraftWorkflowService;
  /** Per-user limiter for model-backed endpoints (they are slow and cost quota). */
  aiLimiter: RequestHandler;
}

/** Mounted at the API root (paths span `/tickets`, `/agent-runs` and `/drafts`). */
export function createAgentRouter({
  triage,
  drafts,
  queries,
  workflow,
  aiLimiter,
}: AgentRouterDeps): Router {
  const router = Router();

  /** POST /tickets/:ticketId/triage -> classify category, priority, sentiment, escalation. */
  router.post('/tickets/:ticketId/triage', aiLimiter, async (req, res) => {
    const { ticketId } = parseInput(ticketParams, req.params);
    const result = await triage.triage(ticketId, actorOf(currentUser(req)));
    res.status(201).location(`${req.baseUrl}/agent-runs/${result.run_id}`).json(result);
  });

  /** POST /tickets/:ticketId/draft-reply -> grounded, cited draft with recommended actions. */
  router.post('/tickets/:ticketId/draft-reply', aiLimiter, async (req, res) => {
    const { ticketId } = parseInput(ticketParams, req.params);
    const draft = await drafts.generateDraft(ticketId, actorOf(currentUser(req)));
    res.status(201).location(`${req.baseUrl}/drafts/${draft.draft_id}`).json(draft);
  });

  /** GET /tickets/:ticketId/agent-runs -> run traces for a ticket, newest first. */
  router.get('/tickets/:ticketId/agent-runs', async (req, res) => {
    const { ticketId } = parseInput(ticketParams, req.params);
    res.json(await queries.listRuns(ticketId, parseInput(paginationQuery, req.query)));
  });

  /** GET /tickets/:ticketId/drafts -> drafts for a ticket, newest first. */
  router.get('/tickets/:ticketId/drafts', async (req, res) => {
    const { ticketId } = parseInput(ticketParams, req.params);
    res.json(await queries.listDrafts(ticketId, parseInput(paginationQuery, req.query)));
  });

  /** GET /agent-runs/:runId -> full trace of one triage or draft run. */
  router.get('/agent-runs/:runId', async (req, res) => {
    const { runId } = parseInput(runParams, req.params);
    res.json(await queries.getRun(runId));
  });

  /** GET /drafts/:draftId -> one draft reply. */
  router.get('/drafts/:draftId', async (req, res) => {
    const { draftId } = parseInput(draftParams, req.params);
    res.json(await queries.getDraft(draftId));
  });

  /** PATCH /drafts/:draftId -> human edit (AI original kept; approved drafts need re-approval). */
  router.patch('/drafts/:draftId', async (req, res) => {
    const { draftId } = parseInput(draftParams, req.params);
    const { body } = parseInput(editDraftSchema, req.body);
    res.json(await workflow.edit(draftId, currentUser(req), body));
  });

  /** POST /drafts/:draftId/approve -> approve for sending (escalated drafts: managers only). */
  router.post('/drafts/:draftId/approve', async (req, res) => {
    const { draftId } = parseInput(draftParams, req.params);
    const { reason } = parseInput(approveDraftSchema, req.body ?? {});
    res.json(await workflow.approve(draftId, currentUser(req), reason));
  });

  /** POST /drafts/:draftId/reject -> reject with a reason. */
  router.post('/drafts/:draftId/reject', async (req, res) => {
    const { draftId } = parseInput(draftParams, req.params);
    const { reason } = parseInput(rejectDraftSchema, req.body ?? {});
    res.json(await workflow.reject(draftId, currentUser(req), reason));
  });

  /** POST /drafts/:draftId/send -> send an approved draft (mock delivery). */
  router.post('/drafts/:draftId/send', async (req, res) => {
    const { draftId } = parseInput(draftParams, req.params);
    res.json(await workflow.send(draftId, currentUser(req)));
  });

  return router;
}
