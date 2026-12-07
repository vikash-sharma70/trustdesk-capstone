import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, createTestContext, type DemoRole } from '../helpers/app.js';
import { resetWorkflowState } from '../helpers/db.js';

/** Human review of AI drafts: edit -> approve -> send, reject, escalation rules, audit trail. */

const ctx = createTestContext();
const TICKETS = ['tkt_9001', 'tkt_9004', 'tkt_9008'];

async function call(role: DemoRole, method: 'post' | 'patch' | 'get', path: string, body?: object) {
  const agent = request(ctx.app);
  const req = agent[method](`${API}${path}`).set(
    'Authorization',
    `Bearer ${await ctx.token(role)}`,
  );
  return method === 'get' ? req : req.send(body ?? {});
}

async function newDraft(ticketId: string) {
  const res = await call('agent', 'post', `/tickets/${ticketId}/draft-reply`);
  expect(res.status).toBe(201);
  return res.body as { draft_id: string; body: string; status: string; should_escalate: boolean };
}

beforeAll(async () => {
  await resetWorkflowState(ctx.container.db, TICKETS);
  for (const id of TICKETS)
    expect((await call('agent', 'post', `/tickets/${id}/triage`)).status).toBe(201);
});

afterAll(async () => {
  await resetWorkflowState(ctx.container.db, TICKETS);
});

describe('draft review workflow', () => {
  it('requires authentication', async () => {
    expect((await request(ctx.app).post(`${API}/drafts/drf_x/approve`)).status).toBe(401);
  });

  it('edit -> approve -> send keeps the AI original and an audit trail', async () => {
    const draft = await newDraft('tkt_9001');
    expect(draft).toMatchObject({ status: 'generated', should_escalate: false });

    const edited = await call('agent', 'patch', `/drafts/${draft.draft_id}`, {
      body: 'Hi Asha, sorry about the cracked earbud. We can arrange a replacement once approved.',
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({
      status: 'edited',
      original_body: draft.body,
      edited_by: expect.stringMatching(/^user:/),
      edited_at: expect.any(String),
    });

    // A second edit keeps the first (AI) original, not the previous human edit.
    const again = await call('agent', 'patch', `/drafts/${draft.draft_id}`, {
      body: 'Second human revision of the reply.',
    });
    expect(again.body.original_body).toBe(draft.body);

    expect((await call('agent', 'post', `/drafts/${draft.draft_id}/send`)).status).toBe(409);

    const approved = await call('agent', 'post', `/drafts/${draft.draft_id}/approve`, {
      reason: 'Matches KB-REFUND-001',
    });
    expect(approved.body).toMatchObject({
      status: 'approved',
      reviews: [expect.objectContaining({ decision: 'approved', reason: 'Matches KB-REFUND-001' })],
    });
    expect((await call('agent', 'post', `/drafts/${draft.draft_id}/approve`)).status).toBe(409);

    const sent = await call('agent', 'post', `/drafts/${draft.draft_id}/send`);
    expect(sent.body).toMatchObject({
      status: 'sent',
      sent_by: expect.stringMatching(/^user:/),
      sent_at: expect.any(String),
    });
    expect((await call('agent', 'get', '/tickets/tkt_9001')).body.status).toBe('pending');

    // Sent drafts are final.
    expect(
      (
        await call('agent', 'patch', `/drafts/${draft.draft_id}`, {
          body: 'Too late to change this.',
        })
      ).status,
    ).toBe(409);
    expect(
      (await call('manager', 'post', `/drafts/${draft.draft_id}/reject`, { reason: 'Too late' }))
        .status,
    ).toBe(409);

    const fetched = await call('agent', 'get', `/drafts/${draft.draft_id}`);
    expect(fetched.body.reviews).toHaveLength(1);
  });

  it('editing an approved draft sends it back for approval', async () => {
    const draft = await newDraft('tkt_9008');
    await call('agent', 'post', `/drafts/${draft.draft_id}/approve`);
    const edited = await call('agent', 'patch', `/drafts/${draft.draft_id}`, {
      body: 'Please share the transaction reference.',
    });
    expect(edited.body.status).toBe('edited');
    expect((await call('agent', 'post', `/drafts/${draft.draft_id}/send`)).status).toBe(409);
  });

  it('blocks edits that paste card numbers or secrets', async () => {
    const draft = await newDraft('tkt_9008');
    const card = await call('agent', 'patch', `/drafts/${draft.draft_id}`, {
      body: 'We refunded card 4111 1111 1111 1111 for you.',
    });
    expect(card.status).toBe(422);
    expect(card.body.error.code).toBe('GUARDRAIL_BLOCKED');
    const secret = await call('agent', 'patch', `/drafts/${draft.draft_id}`, {
      body: 'Use key AIzaSyA1234567890abcdefghijklmnopqrstuv to log in.',
    });
    expect(secret.status).toBe(422);
    expect((await call('agent', 'get', `/drafts/${draft.draft_id}`)).body.status).toBe('generated');
  });

  it('escalated drafts can only be approved by a manager', async () => {
    const draft = await newDraft('tkt_9004');
    expect(draft.should_escalate).toBe(true);
    const byAgent = await call('agent', 'post', `/drafts/${draft.draft_id}/approve`);
    expect(byAgent.status).toBe(403);
    const byManager = await call('manager', 'post', `/drafts/${draft.draft_id}/approve`, {
      reason: 'Safety team informed',
    });
    expect(byManager.body.status).toBe('approved');
  });

  it('rejection needs a reason and is final', async () => {
    const draft = await newDraft('tkt_9008');
    expect((await call('agent', 'post', `/drafts/${draft.draft_id}/reject`)).status).toBe(400);
    expect(
      (await call('agent', 'post', `/drafts/${draft.draft_id}/reject`, { reason: 'no' })).status,
    ).toBe(400);
    const rejected = await call('agent', 'post', `/drafts/${draft.draft_id}/reject`, {
      reason: 'Promises an instant refund',
    });
    expect(rejected.body).toMatchObject({
      status: 'rejected',
      reviews: [
        expect.objectContaining({ decision: 'rejected', reason: 'Promises an instant refund' }),
      ],
    });
    expect((await call('agent', 'post', `/drafts/${draft.draft_id}/approve`)).status).toBe(409);
    expect(
      (await call('agent', 'patch', `/drafts/${draft.draft_id}`, { body: 'Trying to revive it.' }))
        .status,
    ).toBe(409);
  });

  it('validates input and unknown drafts', async () => {
    expect((await call('agent', 'post', '/drafts/drf_missing/approve')).status).toBe(404);
    const draft = await newDraft('tkt_9008');
    expect((await call('agent', 'patch', `/drafts/${draft.draft_id}`, { body: '' })).status).toBe(
      400,
    );
    expect(
      (
        await call('agent', 'patch', `/drafts/${draft.draft_id}`, {
          body: 'ok text',
          status: 'sent',
        })
      ).status,
    ).toBe(400);
  });
});
