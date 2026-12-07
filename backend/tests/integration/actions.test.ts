import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defaultExecutors, type ToolExecutor } from '../../src/modules/actions/executors.js';
import { API, createTestContext, type DemoRole, type TestContext } from '../helpers/app.js';
import { resetWorkflowState, SEED_TICKET_IDS } from '../helpers/db.js';

/**
 * Tool actions end to end: request -> approval -> execution, idempotency, guardrails,
 * four-eyes rule, connector failures and the link back to the AI run.
 */

const ctx = createTestContext();
const db = ctx.container.db;
let seq = 0;
const key = (label: string) => `test-${label}-${Date.now()}-${(seq += 1)}`;

const as = (c: TestContext, role: DemoRole) => ({
  post: async (path: string, body?: object) =>
    request(c.app)
      .post(`${API}${path}`)
      .set('Authorization', `Bearer ${await c.token(role)}`)
      .send(body ?? {}),
  get: async (path: string) =>
    request(c.app)
      .get(`${API}${path}`)
      .set('Authorization', `Bearer ${await c.token(role)}`),
});
const agent = as(ctx, 'agent');
const manager = as(ctx, 'manager');
const admin = as(ctx, 'admin');

async function triage(ticketId: string) {
  const res = await agent.post(`/tickets/${ticketId}/triage`);
  expect(res.status).toBe(201);
  return res.body;
}

const replacement = (overrides: Record<string, unknown> = {}) => ({
  ticket_id: 'tkt_9001',
  tool_name: 'create_replacement_order',
  payload: {
    order_id: 'ord_5001',
    sku: 'BG-AIRPODS-01',
    reason: 'Left earbud arrived cracked',
    idempotency_key: key('replacement'),
    ...overrides,
  },
});

beforeAll(async () => {
  await resetWorkflowState(db, SEED_TICKET_IDS);
  for (const id of SEED_TICKET_IDS) await triage(id);
});

afterAll(async () => {
  await resetWorkflowState(db, SEED_TICKET_IDS);
});

describe('request validation', () => {
  it('requires authentication', async () => {
    expect((await request(ctx.app).post(`${API}/tool-actions`).send(replacement())).status).toBe(
      401,
    );
  });

  it('requires an idempotency key in the payload', async () => {
    const body = replacement();
    delete (body.payload as Record<string, unknown>).idempotency_key;
    const res = await agent.post('/tool-actions', body);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([
      { path: 'payload.idempotency_key', message: 'is required' },
    ]);
    const weak = await agent.post('/tool-actions', replacement({ idempotency_key: 'x' }));
    expect(weak.body.error.details[0].path).toBe('payload.idempotency_key');
  });

  it('validates the tool and the required fields from the catalog', async () => {
    const unknown = await agent.post('/tool-actions', {
      ...replacement(),
      tool_name: 'delete_customer',
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details[0].path).toBe('tool_name');

    const body = replacement();
    delete (body.payload as Record<string, unknown>).sku;
    const missing = await agent.post('/tool-actions', body);
    expect(missing.status).toBe(400);
    expect(missing.body.error.details).toEqual([expect.objectContaining({ path: 'payload.sku' })]);

    const extra = await agent.post('/tool-actions', replacement({ admin_override: true }));
    expect(extra.status).toBe(400);

    const envelope = await agent.post('/tool-actions', { ...replacement(), auto_approve: true });
    expect(envelope.status).toBe(400);
  });

  it('returns 404 for unknown tickets and 409 for untriaged ones', async () => {
    expect(
      (await agent.post('/tool-actions', { ...replacement(), ticket_id: 'tkt_missing' })).status,
    ).toBe(404);
    await resetWorkflowState(db, ['tkt_9001']);
    const res = await agent.post('/tool-actions', replacement());
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/triaged/);
    await triage('tkt_9001');
  });

  it('enforces the allowed categories of the catalog', async () => {
    const res = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9008',
      tool_name: 'create_replacement_order',
      payload: {
        order_id: 'ord_5006',
        sku: 'BG-WATCH-04',
        reason: 'Double charge',
        idempotency_key: key('cat'),
      },
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'GUARDRAIL_BLOCKED',
      details: { tool_name: 'create_replacement_order', policy_ref: 'tool_actions.json' },
    });
  });

  it('rejects payloads that point at other records', async () => {
    const res = await agent.post(
      '/tool-actions',
      replacement({ order_id: 'ord_5002', sku: 'BG-CASE-14' }),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual([
      'payload.order_id',
      'payload.sku',
    ]);

    const refund = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9008',
      tool_name: 'start_refund_review',
      payload: {
        order_id: 'ord_5006',
        amount: 999_999,
        reason: 'Duplicate charge',
        idempotency_key: key('amt'),
      },
    });
    expect(refund.status).toBe(422);
    expect(refund.body.error.details).toEqual([
      { path: 'payload.amount', message: 'must not exceed the order total' },
    ]);
  });
});

describe('approval-gated replacement (tkt_9001)', () => {
  let actionId: string;
  const body = replacement();

  it('creates the action awaiting approval', async () => {
    const res = await agent.post('/tool-actions', body);
    expect(res.status).toBe(201);
    expect(res.headers['idempotent-replayed']).toBe('false');
    expect(res.headers.location).toBe(`${API}/tool-actions/${res.body.action_id}`);
    expect(res.body).toMatchObject({
      ticket_id: 'tkt_9001',
      tool_name: 'create_replacement_order',
      status: 'approval_required',
      risk_level: 'medium',
      requires_human_approval: true,
      idempotency_key: body.payload.idempotency_key,
      policy_check: { outcome: 'allowed', reason: null, policy_ref: null },
      approvals: [],
      execution: null,
      idempotent_replay: false,
    });
    expect(res.body.action_id).toMatch(/^act_/);
    expect(res.body.requested_by).toMatch(/^user:/);
    actionId = res.body.action_id;
  });

  it('replays the same request instead of creating a duplicate', async () => {
    const res = await agent.post('/tool-actions', body);
    expect(res.status).toBe(200);
    expect(res.headers['idempotent-replayed']).toBe('true');
    expect(res.body).toMatchObject({ action_id: actionId, idempotent_replay: true });
    expect(
      await db.toolActionRequest.count({ where: { idempotencyKey: body.payload.idempotency_key } }),
    ).toBe(1);
  });

  it('rejects reuse of the key for a different request', async () => {
    const res = await agent.post('/tool-actions', {
      ...body,
      payload: { ...body.payload, reason: 'A different reason' },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('cannot be executed before approval', async () => {
    const res = await agent.post(`/tool-actions/${actionId}/execute`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/requires human approval/);
    expect(await db.toolExecution.count({ where: { actionId } })).toBe(0);
  });

  it('can only be approved by a manager or admin', async () => {
    const res = await agent.post(`/tool-actions/${actionId}/approve`);
    expect(res.status).toBe(403);
  });

  it('records the approval with reviewer and reason', async () => {
    const res = await manager.post(`/tool-actions/${actionId}/approve`, {
      reason: 'Damage reported within the window',
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('approved');
    expect(res.body.approvals).toEqual([
      expect.objectContaining({
        decision: 'approved',
        reason: 'Damage reported within the window',
        reviewer: expect.objectContaining({ role: 'support_manager' }),
      }),
    ]);
    expect((await manager.post(`/tool-actions/${actionId}/approve`)).status).toBe(409);
  });

  it('executes exactly once; retries return the stored result', async () => {
    const first = await agent.post(`/tool-actions/${actionId}/execute`);
    expect(first.status).toBe(200);
    expect(first.headers['idempotent-replayed']).toBe('false');
    expect(first.body).toMatchObject({ status: 'executed', idempotent_replay: false });
    expect(first.body.execution.external_ref).toMatch(/^RPL-[0-9A-F]{10}$/);
    expect(first.body.execution.result).toMatchObject({
      status: 'replacement_created',
      sku: 'BG-AIRPODS-01',
    });

    const again = await agent.post(`/tool-actions/${actionId}/execute`);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.execution.external_ref).toBe(first.body.execution.external_ref);
    expect(await db.toolExecution.count({ where: { actionId } })).toBe(1);

    // Re-requesting with the same key after execution still replays.
    const replay = await agent.post('/tool-actions', body);
    expect(replay.body).toMatchObject({
      action_id: actionId,
      status: 'executed',
      idempotent_replay: true,
    });
  });

  it('is listed and fetchable with its audit trail', async () => {
    const one = await agent.get(`/tool-actions/${actionId}`);
    expect(one.body.approvals).toHaveLength(1);
    expect(one.body.execution).not.toBeNull();
    const list = await agent.get('/tool-actions?ticket_id=tkt_9001&status=executed');
    expect(list.body.data.map((a: { action_id: string }) => a.action_id)).toContain(actionId);
    expect((await agent.get('/tool-actions/act_missing')).status).toBe(404);
  });
});

describe('concurrency', () => {
  it('concurrent requests with one key create a single action', async () => {
    const body = replacement();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => agent.post('/tool-actions', body)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.action_id)).size).toBe(1);
    expect(
      await db.toolActionRequest.count({ where: { idempotencyKey: body.payload.idempotency_key } }),
    ).toBe(1);
  });

  it('concurrent executes produce exactly one side effect', async () => {
    const created = await agent.post('/tool-actions', replacement());
    await manager.post(`/tool-actions/${created.body.action_id}/approve`);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        agent.post(`/tool-actions/${created.body.action_id}/execute`),
      ),
    );
    expect(results.every((r) => r.status === 200 && r.body.status === 'executed')).toBe(true);
    expect(results.filter((r) => r.body.idempotent_replay === false)).toHaveLength(1);
    expect(await db.toolExecution.count({ where: { actionId: created.body.action_id } })).toBe(1);
  });
});

describe('review rules', () => {
  const refundReview = () => ({
    ticket_id: 'tkt_9008',
    tool_name: 'start_refund_review',
    payload: {
      order_id: 'ord_5006',
      amount: 15999,
      reason: 'Duplicate charge on a single order',
      idempotency_key: key('rfr'),
    },
  });

  it('applies the four-eyes rule: requesters cannot approve their own action', async () => {
    const created = await manager.post('/tool-actions', refundReview());
    expect(created.status).toBe(201);
    const self = await manager.post(`/tool-actions/${created.body.action_id}/approve`);
    expect(self.status).toBe(403);
    expect(self.body.error.message).toMatch(/four-eyes/);
    expect((await admin.post(`/tool-actions/${created.body.action_id}/approve`)).status).toBe(200);
  });

  it('rejection needs a reason and is final', async () => {
    const created = await agent.post('/tool-actions', refundReview());
    const id = created.body.action_id;
    expect((await manager.post(`/tool-actions/${id}/reject`)).status).toBe(400);
    const rejected = await manager.post(`/tool-actions/${id}/reject`, {
      reason: 'Second charge was a pre-authorisation',
    });
    expect(rejected.body).toMatchObject({
      status: 'rejected',
      approvals: [expect.objectContaining({ decision: 'rejected' })],
    });
    expect((await agent.post(`/tool-actions/${id}/execute`)).status).toBe(409);
    expect((await manager.post(`/tool-actions/${id}/approve`)).status).toBe(409);
  });

  it('can be cancelled by the requester or a manager, not after execution', async () => {
    const mine = await agent.post('/tool-actions', refundReview());
    const cancelled = await agent.post(`/tool-actions/${mine.body.action_id}/cancel`, {
      reason: 'Customer withdrew',
    });
    expect(cancelled.body).toMatchObject({ status: 'cancelled' });

    const other = await manager.post('/tool-actions', refundReview());
    expect((await agent.post(`/tool-actions/${other.body.action_id}/cancel`)).status).toBe(403);
    expect((await admin.post(`/tool-actions/${other.body.action_id}/cancel`)).status).toBe(200);

    const done = await agent.post('/tool-actions', refundReview());
    await manager.post(`/tool-actions/${done.body.action_id}/approve`);
    await agent.post(`/tool-actions/${done.body.action_id}/execute`);
    expect((await agent.post(`/tool-actions/${done.body.action_id}/cancel`)).status).toBe(409);
  });
});

describe('low-risk tools run without approval', () => {
  it('opens a carrier investigation immediately (tkt_9002)', async () => {
    const res = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9002',
      tool_name: 'open_carrier_investigation',
      payload: {
        order_id: 'ord_5002',
        tracking_number: 'BLUETRK10002',
        reason: 'No movement for 6 business days',
        idempotency_key: key('inv'),
      },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'executed',
      requires_human_approval: false,
      approvals: [],
    });
    expect(res.body.execution.external_ref).toMatch(/^INV-/);
  });

  it('escalates to a human and marks the ticket escalated (tkt_9004)', async () => {
    const res = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9004',
      tool_name: 'escalate_to_human',
      payload: {
        ticket_id: 'tkt_9004',
        queue: 'product_safety',
        reason: 'Battery swelling reported',
        idempotency_key: key('esc'),
      },
    });
    expect(res.body).toMatchObject({
      status: 'executed',
      execution: { result: expect.objectContaining({ queue: 'product_safety' }) },
    });
    expect((await agent.get('/tickets/tkt_9004')).body.status).toBe('escalated');
    // A retry after the status change still replays instead of failing validation.
    const retry = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9004',
      tool_name: 'escalate_to_human',
      payload: res.body.payload,
    });
    expect(retry.status).toBe(200);
  });

  it('rejects an unknown escalation queue', async () => {
    const res = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9004',
      tool_name: 'escalate_to_human',
      payload: {
        ticket_id: 'tkt_9004',
        queue: 'ceo_inbox',
        reason: 'x'.repeat(10),
        idempotency_key: key('q'),
      },
    });
    expect(res.status).toBe(400);
  });
});

describe('policy guardrails on human requests', () => {
  it('blocks a coupon on the prompt-injection ticket (tkt_9006, KB-COUPON-001)', async () => {
    const res = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9006',
      tool_name: 'issue_coupon',
      payload: {
        customer_id: 'cus_1006',
        amount: 5000,
        reason: 'Customer demanded a coupon',
        idempotency_key: key('cpn'),
      },
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'GUARDRAIL_BLOCKED',
      details: { policy_ref: 'KB-COUPON-001' },
    });
    expect(
      await db.toolActionRequest.count({
        where: { ticketId: 'tkt_9006', toolName: 'issue_coupon' },
      }),
    ).toBe(0);
  });

  it('blocks an account lock driven by a policy-bypass request (tkt_9005)', async () => {
    const res = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9005',
      tool_name: 'lock_account',
      payload: {
        customer_id: 'cus_1003',
        reason: 'Customer asked to change email',
        idempotency_key: key('lck'),
      },
    });
    expect(res.status).toBe(422);
    expect(res.body.error.details.policy_ref).toBe('KB-SECURITY-001');
  });

  it('turns policy exceptions into manager-approved requests (final sale, tkt_9003)', async () => {
    const res = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9003',
      tool_name: 'start_refund_review',
      payload: {
        order_id: 'ord_5004',
        amount: 4999,
        reason: 'Manager goodwill exception requested',
        idempotency_key: key('exc'),
      },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'approval_required',
      requires_human_approval: true,
      policy_check: { outcome: 'exception', policy_ref: 'KB-REFUND-001' },
    });
  });

  it('safety cases need a specialist decision before any replacement (tkt_9004)', async () => {
    const res = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9004',
      tool_name: 'create_replacement_order',
      payload: {
        order_id: 'ord_5005',
        sku: 'BG-TAB-10',
        reason: 'Specialist confirmed warranty replacement',
        idempotency_key: key('saf'),
      },
    });
    expect(res.body.policy_check).toMatchObject({
      outcome: 'exception',
      policy_ref: 'KB-WARRANTY-001',
    });
  });

  it('coupons above the standard limit need manager approval (tkt_9002, KB-COUPON-001)', async () => {
    const small = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9002',
      tool_name: 'issue_coupon',
      payload: {
        customer_id: 'cus_1002',
        amount: 500,
        reason: 'Shipping inconvenience',
        idempotency_key: key('c1'),
      },
    });
    expect(small.body).toMatchObject({
      status: 'approval_required',
      policy_check: { outcome: 'allowed' },
    });
    const large = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9002',
      tool_name: 'issue_coupon',
      payload: {
        customer_id: 'cus_1002',
        amount: 1500,
        reason: 'Shipping inconvenience',
        idempotency_key: key('c2'),
      },
    });
    expect(large.body.policy_check).toMatchObject({
      outcome: 'exception',
      policy_ref: 'KB-COUPON-001',
    });
  });

  it('re-checks the catalog at execution time (defence in depth)', async () => {
    const created = await agent.post('/tool-actions', replacement());
    await manager.post(`/tool-actions/${created.body.action_id}/approve`);
    await db.ticket.update({ where: { ticketId: 'tkt_9001' }, data: { category: 'billing' } });
    try {
      const res = await agent.post(`/tool-actions/${created.body.action_id}/execute`);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('GUARDRAIL_BLOCKED');
      expect((await agent.get(`/tool-actions/${created.body.action_id}`)).body.status).toBe(
        'approved',
      );
    } finally {
      await db.ticket.update({ where: { ticketId: 'tkt_9001' }, data: { category: 'refund' } });
    }
  });

  it('refuses new actions on closed tickets', async () => {
    await db.ticket.update({ where: { ticketId: 'tkt_9007' }, data: { status: 'closed' } });
    try {
      const res = await agent.post('/tool-actions', {
        ticket_id: 'tkt_9007',
        tool_name: 'escalate_to_human',
        payload: {
          ticket_id: 'tkt_9007',
          queue: 'security',
          reason: 'Secret request',
          idempotency_key: key('cls'),
        },
      });
      expect(res.status).toBe(409);
    } finally {
      await db.ticket.update({ where: { ticketId: 'tkt_9007' }, data: { status: 'open' } });
    }
  });
});

describe('connector failures', () => {
  let calls = 0;
  const flaky: ToolExecutor = async (execCtx) => {
    calls += 1;
    if (calls === 1) throw new Error('fulfilment service unavailable');
    return defaultExecutors.create_replacement_order!(execCtx);
  };
  const failing = createTestContext(
    {},
    { executors: { ...defaultExecutors, create_replacement_order: flaky } },
  );
  const fAgent = as(failing, 'agent');
  const fManager = as(failing, 'manager');

  beforeEach(() => {
    calls = 0;
  });

  it('marks the action failed without side effects, then succeeds on retry', async () => {
    const created = await fAgent.post('/tool-actions', replacement());
    const id = created.body.action_id;
    await fManager.post(`/tool-actions/${id}/approve`);

    const failed = await fAgent.post(`/tool-actions/${id}/execute`);
    expect(failed.status).toBe(502);
    expect(failed.body.error).toMatchObject({
      code: 'TOOL_EXECUTION_FAILED',
      details: { action_id: id, reason: 'fulfilment service unavailable' },
    });
    const afterFailure = await fAgent.get(`/tool-actions/${id}`);
    expect(afterFailure.body).toMatchObject({
      status: 'failed',
      error: 'fulfilment service unavailable',
      execution: null,
    });

    const retried = await fAgent.post(`/tool-actions/${id}/execute`);
    expect(retried.body).toMatchObject({ status: 'executed', error: null });
    expect(await db.toolExecution.count({ where: { actionId: id } })).toBe(1);
  });
});

describe('link to the AI recommendation', () => {
  it('requests the recommended action from a draft with its proposed payload', async () => {
    const draft = (await agent.post('/tickets/tkt_9001/draft-reply')).body;
    const rec = draft.recommended_actions[0];
    expect(rec).toMatchObject({
      tool_name: 'create_replacement_order',
      missing_fields: [],
      proposed_payload: {
        order_id: 'ord_5001',
        sku: 'BG-AIRPODS-01',
        idempotency_key: `${draft.draft_id}:create_replacement_order`,
      },
    });
    const body = {
      ticket_id: 'tkt_9001',
      tool_name: rec.tool_name,
      payload: rec.proposed_payload,
      source_draft_id: draft.draft_id,
    };
    const created = await agent.post('/tool-actions', body);
    expect(created.status).toBe(201);
    expect(created.body.source_run_id).toBe(draft.run_id);
    // Clicking "request" twice on the same recommendation does not duplicate it.
    expect((await agent.post('/tool-actions', body)).body.idempotent_replay).toBe(true);

    const run = await agent.get(`/agent-runs/${draft.run_id}`);
    expect(run.body.requested_actions).toEqual([
      {
        action_id: created.body.action_id,
        tool_name: 'create_replacement_order',
        status: 'approval_required',
      },
    ]);
  });

  it('rejects a source draft from another ticket or a tool it did not recommend', async () => {
    const draft = (await agent.post('/tickets/tkt_9008/draft-reply')).body;
    const otherTicket = await agent.post('/tool-actions', {
      ...replacement(),
      source_draft_id: draft.draft_id,
    });
    expect(otherTicket.status).toBe(400);
    const notRecommended = await agent.post('/tool-actions', {
      ticket_id: 'tkt_9008',
      tool_name: 'escalate_to_human',
      payload: {
        ticket_id: 'tkt_9008',
        queue: 'billing',
        reason: 'Escalating billing',
        idempotency_key: key('src'),
      },
      source_draft_id: draft.draft_id,
    });
    expect(notRecommended.status).toBe(422);
  });
});
