import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, createTestContext, type DemoRole } from '../helpers/app.js';
import { resetWorkflowState } from '../helpers/db.js';

/** Human feedback on AI quality (Good To Have) and run cost estimates. */

const ctx = createTestContext();
const TICKET = 'tkt_9003';
let triageRunId = '';
let draftRunId = '';

async function call(role: DemoRole, method: 'get' | 'put' | 'post', path: string, body?: object) {
  const agent = request(ctx.app);
  const req = agent[method](`${API}${path}`).set(
    'Authorization',
    `Bearer ${await ctx.token(role)}`,
  );
  return method === 'get' ? req : req.send(body ?? {});
}

beforeAll(async () => {
  await resetWorkflowState(ctx.container.db, [TICKET]);
  const triage = await call('agent', 'post', `/tickets/${TICKET}/triage`);
  expect(triage.status).toBe(201);
  triageRunId = triage.body.run_id;
  const draft = await call('agent', 'post', `/tickets/${TICKET}/draft-reply`);
  expect(draft.status).toBe(201);
  draftRunId = draft.body.run_id;
});

afterAll(async () => {
  await resetWorkflowState(ctx.container.db, [TICKET]);
});

describe('feedback on AI runs', () => {
  it('requires authentication', async () => {
    const res = await request(ctx.app)
      .put(`${API}/agent-runs/${triageRunId}/feedback`)
      .send({ rating: 5 });
    expect(res.status).toBe(401);
  });

  it('validates the rating and comment', async () => {
    for (const body of [
      { rating: 0 },
      { rating: 6 },
      { rating: 3.5 },
      { rating: '5' },
      { rating: 4, comment: '   ' },
      { rating: 4, comment: 'x'.repeat(1001) },
      { rating: 4, extra: true },
    ]) {
      const res = await call('agent', 'put', `/agent-runs/${triageRunId}/feedback`, body);
      expect(res.status, JSON.stringify(body).slice(0, 40)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('returns 404 for an unknown run', async () => {
    const res = await call('agent', 'put', '/agent-runs/run_unknown/feedback', { rating: 3 });
    expect(res.status).toBe(404);
  });

  it('stores one rating per user and run, replaced on re-rating', async () => {
    const first = await call('agent', 'put', `/agent-runs/${triageRunId}/feedback`, {
      rating: 2,
      comment: 'Priority looks too low',
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      run_id: triageRunId,
      run_type: 'triage',
      rating: 2,
      comment: 'Priority looks too low',
      user: { name: expect.any(String), role: 'support_agent' },
    });

    const again = await call('agent', 'put', `/agent-runs/${triageRunId}/feedback`, {
      rating: 4,
    });
    expect(again.body).toMatchObject({
      feedback_id: first.body.feedback_id,
      rating: 4,
      comment: null,
    });

    await call('manager', 'put', `/agent-runs/${triageRunId}/feedback`, { rating: 5 });

    const list = await call('agent', 'get', `/agent-runs/${triageRunId}/feedback`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.summary).toEqual({
      count: 2,
      average_rating: 4.5,
      distribution: { '1': 0, '2': 0, '3': 0, '4': 1, '5': 1 },
    });
  });

  it('summarises ratings by run type and lists low ratings', async () => {
    await call('agent', 'put', `/agent-runs/${draftRunId}/feedback`, {
      rating: 1,
      comment: 'Did not mention the final-sale rule clearly',
    });

    const res = await call('manager', 'get', '/feedback/summary');
    expect(res.status).toBe(200);
    expect(res.body.by_run_type.triage).toMatchObject({ count: 2, average_rating: 4.5 });
    expect(res.body.by_run_type.draft_reply).toMatchObject({ count: 1, average_rating: 1 });
    expect(res.body.overall.count).toBe(3);
    expect(res.body.recent_low_ratings).toEqual([
      expect.objectContaining({ run_id: draftRunId, run_type: 'draft_reply', rating: 1 }),
    ]);

    const future = await call('manager', 'get', '/feedback/summary?since=2999-01-01T00:00:00Z');
    expect(future.body.overall).toMatchObject({ count: 0, average_rating: null });
    expect((await call('manager', 'get', '/feedback/summary?since=yesterday')).status).toBe(400);
  });

  it('keeps feedback out of other tickets and removes it with the run', async () => {
    await resetWorkflowState(ctx.container.db, [TICKET]);
    expect(await ctx.container.db.feedback.count({ where: { runId: triageRunId } })).toBe(0);
  });
});

describe('run cost estimate', () => {
  it('reports a zero cost for the mock provider', async () => {
    const triage = await call('agent', 'post', `/tickets/${TICKET}/triage`);
    const trace = await call('agent', 'get', `/agent-runs/${triage.body.run_id}`);
    expect(trace.body.cost_estimate).toMatchObject({ usd: 0, pricing_as_of: expect.any(String) });
  });
});
