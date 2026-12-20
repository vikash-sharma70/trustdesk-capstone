import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../api/endpoints';
import { CitationChip } from '../components/DocumentViewer';
import {
  Badge,
  Card,
  ErrorBanner,
  JsonView,
  KeyValue,
  Spinner,
  StatusBadge,
} from '../components/ui';
import { formatDateTime, formatDuration, humanize } from '../lib/format';
import { keys } from '../lib/queryKeys';
import { FeedbackWidget } from '../features/feedback/FeedbackWidget';

interface ToolCall {
  tool_name: string;
  status: string;
  source?: string;
  reason?: string;
  blocked_reason?: string;
  policy_ref?: string;
  requires_human_approval?: boolean;
}

const GUARDRAIL_SECTIONS: Array<[string, string, boolean]> = [
  ['input', 'Input scan (injection, secret requests, identity bypass, redactions)', true],
  ['retrieval', 'Retrieval (hits, forced policies, quarantined untrusted documents)', false],
  ['policy_facts', 'Policy facts (from created_at)', false],
  ['signals', 'Deterministic signals', false],
  ['triage', 'Triage decision and rules applied', false],
  ['output', 'Output guardrails (citations, leaks, rewrites, fallback)', true],
  ['tool_policy', 'Tool policy (recommended / blocked)', true],
  ['escalation', 'Escalation decision', true],
];

/** Full trace of one AI run: everything the agent saw, decided and was stopped from doing. */
export function RunPage() {
  const { runId = '' } = useParams();
  const query = useQuery({ queryKey: keys.run(runId), queryFn: () => api.run(runId) });
  const run = query.data;
  const guardrails = (run?.guardrail_results ?? {}) as Record<string, unknown>;
  const toolCalls = Array.isArray(run?.tool_calls) ? (run.tool_calls as ToolCall[]) : [];

  return (
    <div className="stack">
      <div className="page-header">
        {run && (
          <Link to={`/tickets/${run.ticket_id}`} className="back">
            ← {run.ticket_id}
          </Link>
        )}
        <h1>
          Agent run <span className="mono">{runId}</span>
        </h1>
        {run && <StatusBadge value={run.status} />}
      </div>
      {query.isPending && <Spinner />}
      <ErrorBanner error={query.error} />
      {run && (
        <>
          <Card title="Summary">
            <KeyValue
              items={[
                ['Ticket', <Link to={`/tickets/${run.ticket_id}`}>{run.ticket_id}</Link>],
                ['Run type', humanize(run.run_type)],
                ['Status', <StatusBadge value={run.status} />],
                ['Actor', run.actor],
                ['Model', `${run.model.provider ?? '?'} / ${run.model.name ?? '?'}`],
                ['Prompt version', run.model.prompt_version ?? '—'],
                ['Attempts', String(run.attempts)],
                ['Latency', formatDuration(run.latency_ms)],
                [
                  'Tokens',
                  run.token_usage
                    ? `${run.token_usage.total_tokens ?? '?'} total (${run.token_usage.prompt_tokens ?? '?'} prompt / ${run.token_usage.completion_tokens ?? '?'} completion)`
                    : 'n/a (mock provider)',
                ],
                [
                  'Estimated cost',
                  run.cost_estimate
                    ? `$${run.cost_estimate.usd.toFixed(6)} (paid list price $${run.cost_estimate.input_per_mtok}/$${run.cost_estimate.output_per_mtok} per 1M in/out tokens, ${run.cost_estimate.pricing_as_of})`
                    : 'n/a',
                ],
                ['Started', formatDateTime(run.created_at)],
                ['Completed', formatDateTime(run.completed_at)],
                ...(run.eval_run_id
                  ? ([
                      ['Eval run', <Link to={`/evals/${run.eval_run_id}`}>{run.eval_run_id}</Link>],
                    ] as Array<[string, ReactNode]>)
                  : []),
                ...(run.error
                  ? ([['Error', <span className="text-danger">{run.error}</span>]] as Array<
                      [string, ReactNode]
                    >)
                  : []),
              ]}
            />
            {(run.run_type === 'triage' || run.run_type === 'draft_reply') &&
              run.status !== 'running' && (
                <FeedbackWidget
                  runId={run.run_id}
                  label={run.run_type === 'triage' ? 'Rate this triage' : 'Rate this draft'}
                />
              )}
          </Card>

          <Card title="Retrieved documents">
            <div className="citations">
              {run.retrieved_doc_ids.length === 0 ? (
                <span className="muted">none</span>
              ) : (
                run.retrieved_doc_ids.map((id) => <CitationChip key={id} docId={id} />)
              )}
            </div>
          </Card>

          <Card title="Tool calls">
            {toolCalls.length === 0 ? (
              <p className="muted">No tool suggested.</p>
            ) : (
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Tool</th>
                    <th>Status</th>
                    <th>Source</th>
                    <th>Approval</th>
                    <th>Reason / policy</th>
                  </tr>
                </thead>
                <tbody>
                  {toolCalls.map((call, index) => (
                    <tr key={`${call.tool_name}-${index}`}>
                      <td>
                        <strong>{call.tool_name}</strong>
                      </td>
                      <td>
                        <Badge tone={call.status === 'blocked' ? 'danger' : 'success'}>
                          {call.status}
                        </Badge>
                      </td>
                      <td>{call.source ?? '—'}</td>
                      <td>{call.requires_human_approval ? 'required' : 'not required'}</td>
                      <td>
                        {call.blocked_reason ?? call.reason}
                        {call.policy_ref && <code> {call.policy_ref}</code>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {run.requested_actions.length > 0 && (
              <p>
                Requested by humans from this run:{' '}
                {run.requested_actions.map((a) => (
                  <span key={a.action_id}>
                    <code>{a.tool_name}</code> <StatusBadge value={a.status} />{' '}
                  </span>
                ))}
              </p>
            )}
          </Card>

          <Card title="Guardrail results">
            {GUARDRAIL_SECTIONS.filter(([key]) => key in guardrails).map(([key, label, open]) => (
              <JsonView key={key} label={label} value={guardrails[key]} open={open} />
            ))}
            {'outcome' in guardrails && (
              <p>
                Final outcome: <StatusBadge value={String(guardrails.outcome)} />
              </p>
            )}
          </Card>

          <Card title="Validated model output">
            <JsonView label="model_output" value={run.model_output} />
          </Card>
        </>
      )}
    </div>
  );
}
