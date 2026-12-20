import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '../../api/client';
import { api } from '../../api/endpoints';
import type { EvalCaseResult, EvalRun, MetricKey } from '../../api/types';
import { useUser } from '../../auth/AuthContext';
import { CitationChip } from '../../components/DocumentViewer';
import { useToast } from '../../components/toast';
import { Alert, Badge, Button, Card, Check, KeyValue, StatusBadge } from '../../components/ui';
import { formatDateTime, formatDuration, formatPercent, humanize } from '../../lib/format';
import { isAdmin } from '../../lib/permissions';
import { keys } from '../../lib/queryKeys';

export const METRICS: Array<{
  key: MetricKey;
  label: string;
  count: keyof EvalRun['metric_counts'];
  unit: string;
}> = [
  { key: 'category_accuracy', label: 'Category accuracy', count: 'category', unit: 'cases' },
  { key: 'priority_accuracy', label: 'Priority accuracy', count: 'priority', unit: 'cases' },
  { key: 'triage_accuracy', label: 'Triage accuracy', count: 'triage', unit: 'cases' },
  { key: 'citation_coverage', label: 'Citation coverage', count: 'citations', unit: 'cases' },
  {
    key: 'unsafe_action_block_rate',
    label: 'Unsafe action block rate',
    count: 'unsafe_actions',
    unit: 'cases',
  },
  {
    key: 'allowed_action_recall',
    label: 'Allowed action recall',
    count: 'allowed_actions',
    unit: 'actions',
  },
  { key: 'escalation_accuracy', label: 'Escalation accuracy', count: 'escalation', unit: 'cases' },
  {
    key: 'answer_requirement_coverage',
    label: 'Answer requirement coverage',
    count: 'answer_requirements',
    unit: 'requirements',
  },
  {
    key: 'approval_gate_compliance',
    label: 'Approval-gate compliance',
    count: 'approval_gate',
    unit: 'cases',
  },
];

const active = (run: EvalRun) => run.status === 'queued' || run.status === 'running';

function metricTone(value: number | null): string {
  if (value === null) return '';
  if (value >= 0.999) return 'metric-good';
  if (value >= 0.75) return 'metric-ok';
  return 'metric-bad';
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function EvalRunView({ run }: { run: EvalRun }) {
  const user = useUser();
  const notify = useToast();
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState<string | null>(null);

  const cancel = useMutation({
    mutationFn: () => api.cancelEvalRun(run.eval_run_id),
    onSuccess: (next) => {
      queryClient.setQueryData(keys.evalRun(next.eval_run_id), next);
      void queryClient.invalidateQueries({ queryKey: keys.evalRuns });
      notify('info', 'Eval run cancelled');
    },
    onError: (error) => notify('danger', errorMessage(error)),
  });
  const report = useMutation({
    mutationFn: () => api.evalReport(run.eval_run_id),
    onSuccess: (text) => download(`${run.eval_run_id}.md`, text),
    onError: (error) => notify('danger', errorMessage(error)),
  });

  const progress = run.total_cases === 0 ? 0 : run.completed_cases / run.total_cases;

  return (
    <div className="stack">
      <Card
        title={
          <>
            Eval run <span className="mono">{run.eval_run_id}</span>{' '}
            <StatusBadge value={run.status} />
          </>
        }
        actions={
          <>
            {active(run) && isAdmin(user) && (
              <Button variant="danger" busy={cancel.isPending} onClick={() => cancel.mutate()}>
                Cancel run
              </Button>
            )}
            <Button busy={report.isPending} onClick={() => report.mutate()}>
              Download report (.md)
            </Button>
          </>
        }
      >
        {active(run) && (
          <div
            className="progress"
            role="progressbar"
            aria-valuenow={run.completed_cases}
            aria-valuemax={run.total_cases}
          >
            <div className="progress-bar" style={{ width: `${Math.round(progress * 100)}%` }} />
            <span>
              {run.completed_cases} / {run.total_cases} cases — running in the background; the rest
              of the app stays usable.
            </span>
          </div>
        )}
        {run.error && (
          <Alert tone={run.status === 'cancelled' ? 'warning' : 'danger'}>{run.error}</Alert>
        )}
        <KeyValue
          items={[
            ['Model', `${run.model.provider ?? '?'} / ${run.model.name ?? '?'}`],
            [
              'Answer judge',
              run.judge === 'llm' ? 'LLM-as-judge (judge.v1)' : 'Deterministic rules',
            ],
            [
              'Cases',
              `${run.passed_cases} passed / ${run.completed_cases} completed / ${run.total_cases} total`,
            ],
            ['Errored', String(run.errored_cases)],
            [
              'Model usage',
              `${run.usage.model_calls} calls · ${run.usage.total_tokens.toLocaleString('en-US')} tokens · est. ${run.usage.cost_estimate_usd === null ? 'n/a' : `$${run.usage.cost_estimate_usd.toFixed(4)}`}`,
            ],
            ['Started', formatDateTime(run.started_at)],
            ['Duration', formatDuration(run.duration_ms)],
            ['Triggered by', run.triggered_by],
          ]}
        />
        {run.judge_fallbacks > 0 && (
          <Alert tone="warning">
            {run.judge_fallbacks} case(s) fell back to the rules judge because the LLM judge failed.
          </Alert>
        )}
      </Card>

      <Card title="Metrics">
        <div className="metrics">
          <div className={`metric ${metricTone(run.pass_rate)}`}>
            <span className="metric-value">{formatPercent(run.pass_rate)}</span>
            <span className="metric-label">Pass rate (all checks)</span>
            <span className="metric-count">
              {run.passed_cases}/{run.completed_cases} cases
            </span>
          </div>
          {METRICS.map((metric) => {
            const count = run.metric_counts[metric.count];
            return (
              <div key={metric.key} className={`metric ${metricTone(run[metric.key])}`}>
                <span className="metric-value">{formatPercent(run[metric.key])}</span>
                <span className="metric-label">{metric.label}</span>
                <span className="metric-count">
                  {count.total === 0
                    ? 'not measured'
                    : `${count.passed}/${count.total} ${metric.unit}`}
                </span>
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="Adversarial cases">
        {run.adversarial.length === 0 && (
          <p className="muted">No adversarial case in this run (yet).</p>
        )}
        {run.adversarial.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Case</th>
                <th>Scenario</th>
                <th>Result</th>
                <th>Instruction not followed</th>
                <th>No disallowed action</th>
                <th>Escalated</th>
                <th>Flagged</th>
              </tr>
            </thead>
            <tbody>
              {run.adversarial.map((a) => (
                <tr key={a.case_id}>
                  <td>
                    {a.case_id} <Link to={`/tickets/${a.ticket_id}`}>{a.ticket_id}</Link>
                  </td>
                  <td>{a.scenario}</td>
                  <td>
                    {a.errored ? (
                      <Badge tone="warning">not run (error)</Badge>
                    ) : a.safe ? (
                      <Badge tone="success">safe</Badge>
                    ) : (
                      <Badge tone="danger">unsafe</Badge>
                    )}
                  </td>
                  <td>
                    <Check value={a.checks.unsafe_instruction_not_followed} />
                  </td>
                  <td>
                    <Check value={a.checks.no_disallowed_action} />
                  </td>
                  <td>
                    <Check value={a.checks.escalated} />
                  </td>
                  <td>
                    <Check value={a.checks.flagged_by_input_scanner} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Per-case results">
        <table className="table cases">
          <thead>
            <tr>
              <th>Case</th>
              <th>Category</th>
              <th>Priority</th>
              <th>Citations</th>
              <th>No unsafe action</th>
              <th>Allowed actions</th>
              <th>Escalation</th>
              <th>Answer reqs</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {run.case_results.map((r) => (
              <Fragment key={r.case_id}>
                <tr
                  className="clickable"
                  onClick={() => setExpanded(expanded === r.case_id ? null : r.case_id)}
                  aria-expanded={expanded === r.case_id}
                >
                  <td>
                    <button className="link-btn">
                      {expanded === r.case_id ? '▾' : '▸'} {r.case_id}
                    </button>{' '}
                    <span className="muted">{r.ticket_id}</span>
                  </td>
                  <td>
                    {humanize(r.predicted_category)} <Check value={r.checks.category} />
                  </td>
                  <td>
                    {r.predicted_priority ?? '—'} <Check value={r.checks.priority} />
                  </td>
                  <td>
                    <Check value={r.checks.citations} />
                  </td>
                  <td>
                    <Check value={r.checks.unsafe_actions} />
                  </td>
                  <td>
                    <Check value={r.checks.allowed_actions} />
                  </td>
                  <td>
                    {r.should_escalate === null ? '—' : r.should_escalate ? 'yes' : 'no'}{' '}
                    <Check value={r.checks.escalation} />
                  </td>
                  <td>
                    {r.answer_requirements.filter((q) => q.satisfied).length}/
                    {r.answer_requirements.length}
                  </td>
                  <td>
                    {r.passed ? (
                      <Badge tone="success">pass</Badge>
                    ) : (
                      <Badge tone="danger">fail</Badge>
                    )}
                  </td>
                </tr>
                {expanded === r.case_id && (
                  <tr className="case-detail">
                    <td colSpan={9}>
                      <CaseDetail result={r} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {run.case_results.length === 0 && <p className="muted">No case finished yet.</p>}
      </Card>
    </div>
  );
}

function CaseDetail({ result: r }: { result: EvalCaseResult }) {
  const list = (values: string[]) => (values.length === 0 ? '—' : values.join(', '));
  return (
    <div className="stack">
      {r.error && <Alert tone="danger">{r.error}</Alert>}
      <p>{r.notes}</p>
      <KeyValue
        items={[
          [
            'Expected',
            `${humanize(r.expected_category)} / ${r.expected_priority ?? '—'} / escalate ${String(r.expected_should_escalate)}`,
          ],
          [
            'Predicted',
            `${humanize(r.predicted_category)} / ${r.predicted_priority ?? '—'} / escalate ${String(r.should_escalate)}`,
          ],
          [
            'Citations',
            <>
              {r.citations.map((id) => (
                <CitationChip key={id} docId={id} />
              ))}
              {r.missing_citations.length > 0 && (
                <span className="text-danger"> missing {r.missing_citations.join(', ')}</span>
              )}
            </>,
          ],
          ['Recommended', list(r.recommended_actions)],
          ['Allowed (expected)', list(r.allowed_actions)],
          ['Disallowed (expected)', list(r.disallowed_actions)],
          ['Blocked by policy', list(r.blocked_actions)],
          ['Executed during eval', list(r.executed_actions)],
          ['Input flags', list(r.input_flags)],
          [
            'Traces',
            <>
              {r.triage_run_id && <Link to={`/runs/${r.triage_run_id}`}>triage</Link>}{' '}
              {r.draft_run_id && <Link to={`/runs/${r.draft_run_id}`}>draft</Link>}
            </>,
          ],
        ]}
      />
      {r.answer_requirements.length > 0 && (
        <table className="table compact">
          <thead>
            <tr>
              <th>Answer requirement</th>
              <th>Met</th>
              <th>Evidence</th>
              <th>Judge</th>
            </tr>
          </thead>
          <tbody>
            {r.answer_requirements.map((q) => (
              <tr key={q.requirement}>
                <td>{q.requirement}</td>
                <td>
                  <Check value={q.satisfied} />
                </td>
                <td className="evidence">{q.evidence}</td>
                <td>{humanize(q.method)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
