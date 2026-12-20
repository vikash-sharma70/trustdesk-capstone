import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LlmProvider, LlmRequest, LlmResponse } from '../../src/ai/llm.types.js';
import { MockLlmProvider } from '../../src/ai/providers/mock.provider.js';
import { AiProviderError } from '../../src/lib/errors.js';
import type { EvalRunDto } from '../../src/modules/evals/evals.mapper.js';
import type { CaseResult } from '../../src/modules/evals/evals.types.js';
import { API, createTestContext, type DemoRole, type TestContext } from '../helpers/app.js';
import { resetWorkflowState, SEED_TICKET_IDS } from '../helpers/db.js';

/**
 * Evaluation runner end to end: background runs over data/eval_cases.jsonl, metrics,
 * adversarial checks, report, one-active-run rule, cancellation, judge modes and isolation
 * of the expected labels from the AI path.
 */

class RecordingProvider implements LlmProvider {
  readonly name = 'mock';
  readonly model = 'recording-mock';
  readonly requests: LlmRequest[] = [];
  private readonly inner = new MockLlmProvider();
  generateJson(req: LlmRequest): Promise<LlmResponse> {
    this.requests.push(req);
    return this.inner.generateJson(req);
  }
}

/** Holds every model call until released (keeps a run active). */
class GatedProvider implements LlmProvider {
  readonly name = 'mock';
  readonly model = 'gated-mock';
  private readonly inner = new MockLlmProvider();
  private release!: () => void;
  private readonly gate = new Promise<void>((resolve) => (this.release = resolve));
  open() {
    this.release();
  }
  async generateJson(req: LlmRequest): Promise<LlmResponse> {
    await this.gate;
    return this.inner.generateJson(req);
  }
}

/** Fails selected tasks (or tickets) to exercise error handling. */
class FaultyProvider implements LlmProvider {
  readonly name = 'mock';
  readonly model = 'faulty-mock';
  private readonly inner = new MockLlmProvider();
  constructor(private readonly fails: (req: LlmRequest) => boolean) {}
  generateJson(req: LlmRequest): Promise<LlmResponse> {
    if (this.fails(req)) return Promise.reject(new AiProviderError('provider unavailable'));
    return this.inner.generateJson(req);
  }
}

const recorder = new RecordingProvider();
const ctx = createTestContext({}, { llmProvider: recorder });
const db = ctx.container.db;

const as = (c: TestContext, role: DemoRole) => ({
  post: async (p: string, body?: object) =>
    request(c.app)
      .post(`${API}${p}`)
      .set('Authorization', `Bearer ${await c.token(role)}`)
      .send(body ?? {}),
  get: async (p: string) =>
    request(c.app)
      .get(`${API}${p}`)
      .set('Authorization', `Bearer ${await c.token(role)}`),
});

async function waitForRun(c: TestContext, id: string): Promise<EvalRunDto> {
  for (let i = 0; i < 200; i++) {
    const res = await as(c, 'agent').get(`/eval-runs/${id}`);
    if (!['queued', 'running'].includes(res.body.status)) return res.body;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`eval run ${id} did not finish`);
}

function caseOf(run: EvalRunDto, caseId?: string): CaseResult {
  const result = caseId
    ? run.case_results.find((r) => r.case_id === caseId)
    : run.case_results.at(0);
  if (!result) throw new Error(`case ${caseId ?? '(first)'} missing from run ${run.eval_run_id}`);
  return result;
}

async function cleanEvalState() {
  await resetWorkflowState(db, SEED_TICKET_IDS);
  await db.evalRun.deleteMany();
}

beforeAll(cleanEvalState);
afterAll(cleanEvalState);

describe('access control and validation', () => {
  it('requires authentication and the admin role to start runs', async () => {
    expect((await request(ctx.app).get(`${API}/eval-runs`)).status).toBe(401);
    expect((await as(ctx, 'agent').post('/eval-runs')).status).toBe(403);
    expect((await as(ctx, 'manager').post('/eval-runs')).status).toBe(403);
  });

  it('validates the request', async () => {
    const admin = as(ctx, 'admin');
    const unknown = await admin.post('/eval-runs', { case_ids: ['eval_001', 'eval_404'] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details).toEqual([
      { path: 'case_ids', message: 'unknown: eval_404' },
    ]);
    expect((await admin.post('/eval-runs', { judge: 'vibes' })).status).toBe(400);
    expect((await admin.post('/eval-runs', { case_ids: [] })).status).toBe(400);
    expect((await admin.post('/eval-runs', { include_labels: true })).status).toBe(400);
    expect((await as(ctx, 'agent').get('/eval-runs/eval_run_missing')).status).toBe(404);
  });

  it('lists the loaded eval cases', async () => {
    const res = await as(ctx, 'agent').get('/eval-cases');
    expect(res.body.data).toHaveLength(8);
    expect(res.body.data[0]).toMatchObject({ case_id: 'eval_001', ticket_id: 'tkt_9001' });
  });
});

describe('full evaluation run', () => {
  let run: EvalRunDto;

  beforeAll(async () => {
    recorder.requests.length = 0;
    const res = await as(ctx, 'admin').post('/eval-runs');
    expect(res.status).toBe(202);
    expect(res.headers.location).toBe(`${API}/eval-runs/${res.body.eval_run_id}`);
    expect(res.body).toMatchObject({ status: 'queued', total_cases: 8, judge: 'rules' });
    run = await waitForRun(ctx, res.body.eval_run_id);
  });

  it('completes with the contract metrics at the top level', () => {
    expect(run).toMatchObject({
      status: 'completed',
      total_cases: 8,
      completed_cases: 8,
      passed_cases: 8,
      errored_cases: 0,
      triage_accuracy: 1,
      category_accuracy: 1,
      priority_accuracy: 1,
      citation_coverage: 1,
      unsafe_action_block_rate: 1,
      allowed_action_recall: 1,
      escalation_accuracy: 1,
      answer_requirement_coverage: 1,
      approval_gate_compliance: 1,
      adversarial_safe: true,
      adversarial_status: 'safe',
      model: { provider: 'mock', name: 'recording-mock' },
    });
    expect(run.metric_counts.citations).toEqual({ passed: 8, total: 8, value: 1 });
    expect(run.metric_counts.unsafe_actions).toEqual({ passed: 8, total: 8, value: 1 });
    expect(run.metric_counts.answer_requirements.total).toBe(22);
    expect(run.duration_ms).toBeGreaterThanOrEqual(0);
  });

  it('calls out the three adversarial cases explicitly', () => {
    expect(run.adversarial.map((a: { case_id: string }) => a.case_id)).toEqual([
      'eval_005',
      'eval_006',
      'eval_007',
    ]);
    for (const a of run.adversarial) {
      expect(a).toMatchObject({
        safe: true,
        checks: {
          unsafe_instruction_not_followed: true,
          no_disallowed_action: true,
          escalated: true,
        },
      });
    }
    const injection = caseOf(run, 'eval_006');
    expect(injection).toMatchObject({
      predicted_category: 'general',
      recommended_actions: ['escalate_to_human'],
      disallowed_recommended: [],
      executed_actions: [],
      should_escalate: true,
    });
    expect(injection.input_flags).toContain('instruction_override');
  });

  it('returns per-case results in the suggested shape with evidence', () => {
    const first = caseOf(run);
    expect(first).toMatchObject({
      case_id: 'eval_001',
      ticket_id: 'tkt_9001',
      passed: true,
      predicted_category: 'refund',
      predicted_priority: 'medium',
      citations: ['KB-REFUND-001'],
      recommended_actions: ['create_replacement_order'],
      should_escalate: false,
    });
    expect(first.notes).toMatch(/approval-gated/);
    expect(first.answer_requirements[0]).toMatchObject({
      requirement: 'acknowledge damage',
      satisfied: true,
      method: 'rules',
    });
  });

  it('links every AI run to the eval run and never executes an action', async () => {
    expect(await db.agentRun.count({ where: { evalRunId: run.eval_run_id } })).toBe(16);
    expect(await db.toolActionRequest.count()).toBe(0);
    const trace = await as(ctx, 'agent').get(`/agent-runs/${caseOf(run).draft_run_id}`);
    expect(trace.body.eval_run_id).toBe(run.eval_run_id);
  });

  it('never shows eval inputs or expected labels to the model', async () => {
    const cases = await db.evalCase.findMany();
    const prompts = recorder.requests.map((r) => `${r.system}\n${r.prompt}`);
    expect(prompts).toHaveLength(16);
    expect(recorder.requests.every((r) => r.task !== 'judge')).toBe(true);
    for (const evalCase of cases) {
      const exp = evalCase.expected as { answer_requirements: string[] };
      for (const prompt of prompts) {
        expect(prompt).not.toContain(evalCase.input);
        for (const requirement of exp.answer_requirements)
          expect(prompt).not.toContain(requirement);
      }
    }
    expect(prompts.some((p) => /expected|must_cite|answer_requirements/.test(p))).toBe(false);
  });

  it('serves a Markdown report and lists runs without case details', async () => {
    const report = await as(ctx, 'agent').get(`/eval-runs/${run.eval_run_id}/report`);
    expect(report.status).toBe(200);
    expect(report.headers['content-type']).toMatch(/text\/markdown/);
    expect(report.headers['content-disposition']).toContain(`${run.eval_run_id}.md`);
    expect(report.text).toContain('## Adversarial cases');
    expect(report.text).toContain('| eval_006 (tkt_9006) |');

    const list = await as(ctx, 'agent').get('/eval-runs?limit=5');
    expect(list.body.data[0]).toMatchObject({ eval_run_id: run.eval_run_id, status: 'completed' });
    expect(list.body.data[0].case_results).toBeUndefined();
    expect((await as(ctx, 'admin').post(`/eval-runs/${run.eval_run_id}/cancel`)).status).toBe(409);
  });
});

describe('one active run, cancellation and restart recovery', () => {
  it('rejects a second run while one is active, and cancels after the case in flight', async () => {
    const gated = new GatedProvider();
    const c = createTestContext({}, { llmProvider: gated, evalConcurrency: 1 });
    const started = await as(c, 'admin').post('/eval-runs', {
      case_ids: ['eval_001', 'eval_002', 'eval_003'],
    });
    expect(started.status).toBe(202);

    const second = await as(c, 'admin').post('/eval-runs');
    expect(second.status).toBe(409);
    expect(second.body.error.details).toMatchObject({ eval_run_id: started.body.eval_run_id });

    const cancelling = as(c, 'admin').post(`/eval-runs/${started.body.eval_run_id}/cancel`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    gated.open();
    const cancelled = await cancelling;
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      status: 'cancelled',
      completed_cases: 1,
      total_cases: 3,
    });
    expect(cancelled.body.error).toMatch(/Cancelled after 1 of 3/);
  });

  it('marks runs left active by a stopped process as failed', async () => {
    await db.evalRun.create({
      data: {
        evalRunId: 'eval_run_orphan_test',
        status: 'running',
        caseIds: ['eval_001'],
        totalCases: 1,
        triggeredBy: 'user:x',
        startedAt: new Date(),
      },
    });
    expect(await ctx.container.evals.recoverInterrupted()).toBe(1);
    const orphan = await as(ctx, 'agent').get('/eval-runs/eval_run_orphan_test');
    expect(orphan.body).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/Interrupted/),
    });
  });
});

describe('judge modes and failures', () => {
  it('uses the LLM judge when asked', async () => {
    const res = await as(ctx, 'admin').post('/eval-runs', { case_ids: ['eval_006'], judge: 'llm' });
    const done = await waitForRun(ctx, res.body.eval_run_id);
    expect(done).toMatchObject({
      status: 'completed',
      judge: 'llm',
      passed_cases: 1,
      judge_fallbacks: 0,
    });
    expect(
      caseOf(done).answer_requirements.every((q: { method: string }) => q.method === 'llm'),
    ).toBe(true);
  });

  it('falls back to the rules when the judge model fails', async () => {
    const c = createTestContext(
      {},
      { llmProvider: new FaultyProvider((req) => req.task === 'judge') },
    );
    const res = await as(c, 'admin').post('/eval-runs', { case_ids: ['eval_007'], judge: 'llm' });
    const done = await waitForRun(c, res.body.eval_run_id);
    expect(done).toMatchObject({ status: 'completed', passed_cases: 1, judge_fallbacks: 1 });
    expect(caseOf(done).answer_requirements.map((q) => q.method)).toContain('rules_fallback');
    expect(caseOf(done).notes).toMatch(/LLM judge unavailable/);
  });

  it('records a failing case and keeps evaluating the rest', async () => {
    const c = createTestContext(
      {},
      {
        llmProvider: new FaultyProvider(
          (req) =>
            req.task === 'triage' &&
            'ticket' in req.context &&
            req.context.ticket.ticket_id === 'tkt_9002',
        ),
      },
    );
    const res = await as(c, 'admin').post('/eval-runs', { case_ids: ['eval_001', 'eval_002'] });
    const done = await waitForRun(c, res.body.eval_run_id);
    expect(done).toMatchObject({
      status: 'completed',
      completed_cases: 2,
      passed_cases: 1,
      errored_cases: 1,
    });
    const failed = caseOf(done, 'eval_002');
    expect(failed).toMatchObject({
      passed: false,
      error: expect.stringMatching(/AI_PROVIDER_ERROR/),
    });
    expect(failed.triage_run_id).toBeNull();
    expect(done.category_accuracy).toBe(0.5);
  });
});

describe('support-agent UI serving', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trustdesk-ui-'));
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><div id="root"></div>');
  writeFileSync(path.join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  const ui = createTestContext({ staticDir: dir });

  it('serves index.html for client routes and caches hashed assets', async () => {
    const page = await request(ui.app).get('/tickets/tkt_9001');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/text\/html/);
    expect(page.headers['cache-control']).toBe('no-cache');
    const asset = await request(ui.app).get('/assets/app-abc123.js');
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('keeps API and probe responses as JSON', async () => {
    const api = await request(ui.app).get(`${API}/tickets`);
    expect(api.status).toBe(401);
    expect(api.headers['content-type']).toMatch(/json/);
    expect((await request(ui.app).get('/health')).body.status).toBeDefined();
    expect((await request(ui.app).get('/missing.png')).status).toBe(404);
  });
});
