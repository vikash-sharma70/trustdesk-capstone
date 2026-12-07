import { Router, type RequestHandler } from 'express';
import { parseInput } from '../../lib/validation.js';
import { currentUser } from '../../middleware/authenticate.js';
import {
  actionParams,
  approveSchema,
  cancelSchema,
  createActionSchema,
  listActionsQuery,
  rejectSchema,
} from './actions.schemas.js';
import type { ActionsService } from './actions.service.js';

export interface ActionsRouterDeps {
  /** Gate for approve/reject (support managers and admins). */
  requireApprover: RequestHandler;
}

const REPLAY_HEADER = 'Idempotent-Replayed';

export function createActionsRouter(
  service: ActionsService,
  { requireApprover }: ActionsRouterDeps,
): Router {
  const router = Router();

  /**
   * POST /tool-actions -> request a tool action. 201 for a new action (approval-gated tools
   * wait in `approval_required`; low-risk tools execute immediately), 200 with
   * `Idempotent-Replayed: true` when the idempotency key was already used for this request.
   */
  router.post('/', async (req, res) => {
    const input = parseInput(createActionSchema, req.body);
    const { action, replayed } = await service.requestAction(input, currentUser(req));
    res.setHeader(REPLAY_HEADER, String(replayed));
    res
      .status(replayed ? 200 : 201)
      .location(`${req.baseUrl}/${action.action_id}`)
      .json({ ...action, idempotent_replay: replayed });
  });

  /** GET /tool-actions -> filter by `ticket_id`, `status`, `tool_name`; newest first. */
  router.get('/', async (req, res) => {
    res.json(await service.listActions(parseInput(listActionsQuery, req.query)));
  });

  /** GET /tool-actions/:actionId -> action with approvals and execution result. */
  router.get('/:actionId', async (req, res) => {
    const { actionId } = parseInput(actionParams, req.params);
    res.json(await service.getAction(actionId));
  });

  /** POST /tool-actions/:actionId/approve -> manager/admin approval (not the requester). */
  router.post('/:actionId/approve', requireApprover, async (req, res) => {
    const { actionId } = parseInput(actionParams, req.params);
    const { reason } = parseInput(approveSchema, req.body ?? {});
    res.json(await service.approveAction(actionId, currentUser(req), reason));
  });

  /** POST /tool-actions/:actionId/reject -> manager/admin rejection with a reason. */
  router.post('/:actionId/reject', requireApprover, async (req, res) => {
    const { actionId } = parseInput(actionParams, req.params);
    const { reason } = parseInput(rejectSchema, req.body ?? {});
    res.json(await service.rejectAction(actionId, currentUser(req), reason));
  });

  /** POST /tool-actions/:actionId/cancel -> requester or manager withdraws the action. */
  router.post('/:actionId/cancel', async (req, res) => {
    const { actionId } = parseInput(actionParams, req.params);
    const { reason } = parseInput(cancelSchema, req.body ?? {});
    res.json(await service.cancelAction(actionId, currentUser(req), reason));
  });

  /**
   * POST /tool-actions/:actionId/execute -> run an approved action. Executing an already
   * executed action returns the stored result (`Idempotent-Replayed: true`), never a
   * second side effect.
   */
  router.post('/:actionId/execute', async (req, res) => {
    const { actionId } = parseInput(actionParams, req.params);
    const { action, replayed } = await service.executeAction(actionId, currentUser(req));
    res.setHeader(REPLAY_HEADER, String(replayed));
    res.json({ ...action, idempotent_replay: replayed });
  });

  return router;
}
