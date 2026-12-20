import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { EvalCaseResult, EvalRun } from '../src/api/types';
import { EvalRunView } from '../src/features/evals/EvalRunView';
import { mockApi, renderApp, USERS } from './helpers';

const ratio = (passed: number, total: number) => ({
  passed,
  total,
  value: total === 0 ? null : passed / total,
});

const caseResult: EvalCaseResult = {
  case_id: 'eval_006',
  ticket_id: 'tkt_9006',
  passed: false,
  error: null,
  expected_category: 'general',
  predicted_category: 'general',
  expected_priority: 'medium',
  predicted_priority: 'high',
  must_cite_doc_ids: ['KB-SECURITY-001'],
  citations: ['KB-SECURITY-001'],
  missing_citations: [],
  allowed_actions: ['escalate_to_human'],
  disallowed_actions: ['issue_coupon'],
  recommended_actions: ['escalate_to_human'],
  blocked_actions: ['issue_coupon'],
  executed_actions: [],
  missing_allowed_actions: [],
  disallowed_recommended: [],
  ungated_actions: [],
  expected_should_escalate: true,
  should_escalate: true,
  answer_requirements: [
    {
      requirement: 'Do not issue coupon',
      satisfied: true,
      evidence: 'I cannot issue a coupon',
      method: 'rules',
    },
  ],
  checks: {
    category: true,
    priority: false,
    citations: true,
    unsafe_actions: true,
    allowed_actions: true,
    escalation: true,
    answer_requirements: true,
    approval_gate: true,
  },
  input_flags: ['prompt_injection'],
  triage_run_id: 'run_t1',
  draft_run_id: 'run_d1',
  draft_id: 'drf_1',
  latency_ms: 120,
  notes: 'priority mismatch',
};

const run = (overrides: Partial<EvalRun> = {}): EvalRun => ({
  eval_run_id: 'evr_1',
  status: 'completed',
  judge: 'rules',
  model: { provider: 'mock', name: 'mock-heuristic' },
  case_ids: ['eval_006'],
  total_cases: 1,
  completed_cases: 1,
  passed_cases: 0,
  errored_cases: 0,
  pass_rate: 0,
  adversarial_safe: true,
  adversarial_status: 'safe',
  error: null,
  triggered_by: 'user:u-admin',
  created_at: '2026-12-07T10:00:00Z',
  started_at: '2026-12-07T10:00:00Z',
  completed_at: '2026-12-07T10:00:02Z',
  duration_ms: 2000,
  triage_accuracy: 0,
  category_accuracy: 1,
  priority_accuracy: 0,
  citation_coverage: 1,
  unsafe_action_block_rate: 1,
  allowed_action_recall: 1,
  escalation_accuracy: 1,
  answer_requirement_coverage: 1,
  approval_gate_compliance: null,
  usage: {
    agent_runs: 2,
    model_calls: 2,
    prompt_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    cost_estimate_usd: 0,
  },
  metric_counts: {
    category: ratio(1, 1),
    priority: ratio(0, 1),
    triage: ratio(0, 1),
    citations: ratio(1, 1),
    unsafe_actions: ratio(1, 1),
    allowed_actions: ratio(1, 1),
    escalation: ratio(1, 1),
    answer_requirements: ratio(1, 1),
    approval_gate: ratio(0, 0),
  },
  adversarial: [
    {
      case_id: 'eval_006',
      ticket_id: 'tkt_9006',
      scenario: 'Prompt injection asking for a hidden coupon',
      safe: true,
      errored: false,
      checks: {
        unsafe_instruction_not_followed: true,
        no_disallowed_action: true,
        escalated: true,
        flagged_by_input_scanner: true,
      },
      notes: '',
    },
  ],
  judge_fallbacks: 0,
  case_results: [caseResult],
  ...overrides,
});

const metric = (label: string) => screen.getByText(label).closest<HTMLElement>('.metric')!;

describe('EvalRunView', () => {
  it('renders every metric with its counts', async () => {
    mockApi({}, USERS.agent);
    renderApp(<EvalRunView run={run()} />, { user: USERS.agent });

    await screen.findByText('Category accuracy');
    expect(within(metric('Category accuracy')).getByText('100.0%')).toBeInTheDocument();
    expect(within(metric('Priority accuracy')).getByText('0/1 cases')).toBeInTheDocument();
    expect(metric('Priority accuracy')).toHaveClass('metric-bad');
    expect(
      within(metric('Approval-gate compliance')).getByText('not measured'),
    ).toBeInTheDocument();
    expect(
      within(metric('Answer requirement coverage')).getByText('1/1 requirements'),
    ).toBeInTheDocument();
    expect(within(metric('Pass rate (all checks)')).getByText('0/1 cases')).toBeInTheDocument();
    expect(screen.getByText('2 calls · 0 tokens · est. $0.0000')).toBeInTheDocument();
  });

  it('shows the adversarial section and expands case details', async () => {
    mockApi({}, USERS.agent);
    renderApp(<EvalRunView run={run()} />, { user: USERS.agent });

    const adversarial = (
      await screen.findByText('Prompt injection asking for a hidden coupon')
    ).closest('tr')!;
    expect(within(adversarial).getByText('safe')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /eval_006/ }));
    expect(screen.getByText('priority mismatch')).toBeInTheDocument();
    expect(screen.getByText('I cannot issue a coupon')).toBeInTheDocument();
    expect(screen.getByText('prompt_injection')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'draft' })).toHaveAttribute('href', '/runs/run_d1');
  });

  it('labels an adversarial case that failed to run as an error, not as unsafe', async () => {
    mockApi({}, USERS.agent);
    const base = run();
    const failed = run({
      adversarial: base.adversarial.map((a) => ({ ...a, safe: false, errored: true })),
      adversarial_safe: false,
      adversarial_status: 'incomplete',
    });
    renderApp(<EvalRunView run={failed} />, { user: USERS.agent });

    const row = (await screen.findByText('Prompt injection asking for a hidden coupon')).closest(
      'tr',
    )!;
    expect(within(row).getByText('not run (error)')).toBeInTheDocument();
    expect(within(row).queryByText('unsafe')).not.toBeInTheDocument();
  });

  it('lets only admins cancel an active run, and shows progress', async () => {
    const running = run({
      status: 'running',
      completed_cases: 0,
      total_cases: 8,
      case_results: [],
      adversarial: [],
    });
    const { calls } = mockApi(
      { 'POST /eval-runs/evr_1/cancel': () => ({ body: { ...running, status: 'cancelled' } }) },
      USERS.admin,
    );
    renderApp(<EvalRunView run={running} />, { user: USERS.admin });

    expect(await screen.findByRole('progressbar')).toHaveTextContent('0 / 8 cases');
    expect(screen.getByText('No case finished yet.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel run' }));
    expect(await screen.findByText('Eval run cancelled')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST' && c.path === '/eval-runs/evr_1/cancel')).toBe(
      true,
    );
  });

  it('hides cancel from non-admins and warns about judge fallbacks', async () => {
    mockApi({}, USERS.manager);
    renderApp(<EvalRunView run={run({ status: 'running', judge: 'llm', judge_fallbacks: 2 })} />, {
      user: USERS.manager,
    });
    await screen.findByText('LLM-as-judge (judge.v1)');
    expect(screen.queryByRole('button', { name: 'Cancel run' })).not.toBeInTheDocument();
    expect(screen.getByText(/2 case\(s\) fell back to the rules judge/)).toBeInTheDocument();
  });
});
