import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api/endpoints';
import type { EvalRun } from '../api/types';
import { useUser } from '../auth/AuthContext';
import { useToast } from '../components/toast';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Spinner,
  StatusBadge,
} from '../components/ui';
import { EvalRunView } from '../features/evals/EvalRunView';
import { FeedbackSummaryCard } from '../features/feedback/FeedbackSummaryCard';
import { formatDateTime, formatPercent } from '../lib/format';
import { isAdmin } from '../lib/permissions';
import { keys } from '../lib/queryKeys';

const POLL_MS = 1500;
const isActive = (status?: string) => status === 'queued' || status === 'running';

export function EvalsPage() {
  const { evalRunId } = useParams();
  const user = useUser();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const notify = useToast();

  const runs = useQuery({
    queryKey: keys.evalRuns,
    queryFn: api.evalRuns,
    refetchInterval: (query) =>
      query.state.data?.data.some((r) => isActive(r.status)) ? POLL_MS : false,
  });
  const selectedId = evalRunId ?? runs.data?.data[0]?.eval_run_id;
  const run = useQuery({
    queryKey: keys.evalRun(selectedId ?? ''),
    queryFn: () => api.evalRun(selectedId!),
    enabled: Boolean(selectedId),
    // Poll while the run is in progress; stop once it finishes.
    refetchInterval: (query) =>
      isActive((query.state.data as EvalRun | undefined)?.status) ? POLL_MS : false,
  });

  const cases = useQuery({
    queryKey: keys.evalCases,
    queryFn: api.evalCases,
    enabled: isAdmin(user),
  });
  const [selected, setSelected] = useState<string[]>([]);
  const [judge, setJudge] = useState<'' | 'rules' | 'llm'>('');

  const start = useMutation({
    mutationFn: () =>
      api.startEvalRun({
        ...(selected.length > 0 ? { case_ids: selected } : {}),
        ...(judge ? { judge } : {}),
      }),
    onSuccess: (created) => {
      queryClient.setQueryData(keys.evalRun(created.eval_run_id), created);
      void queryClient.invalidateQueries({ queryKey: keys.evalRuns });
      notify('info', `Eval run started (${created.total_cases} cases)`);
      navigate(`/evals/${created.eval_run_id}`);
    },
  });

  const toggle = (caseId: string) =>
    setSelected((current) =>
      current.includes(caseId) ? current.filter((c) => c !== caseId) : [...current, caseId],
    );

  return (
    <div className="eval-grid">
      <div className="stack">
        <Card title="Run evaluation">
          {isAdmin(user) ? (
            <>
              <p className="hint">
                Runs data/eval_cases.jsonl through the real triage → draft pipeline (by ticket id
                only) and scores the output against the expected labels.
              </p>
              <fieldset className="case-picker">
                <legend>
                  Cases ({selected.length === 0 ? 'all' : `${selected.length} selected`})
                </legend>
                {cases.data?.data.map((c) => (
                  <label key={c.case_id} className="checkbox">
                    <input
                      type="checkbox"
                      checked={selected.includes(c.case_id)}
                      onChange={() => toggle(c.case_id)}
                    />
                    <span>
                      <strong>{c.case_id}</strong>{' '}
                      <span className="muted">
                        {c.ticket_id} · {c.ticket_subject}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <label>
                Answer judge
                <select value={judge} onChange={(e) => setJudge(e.target.value as typeof judge)}>
                  <option value="">Server default</option>
                  <option value="rules">Deterministic rules</option>
                  <option value="llm">LLM-as-judge</option>
                </select>
              </label>
              <ErrorBanner error={start.error} />
              <Button variant="primary" busy={start.isPending} onClick={() => start.mutate()}>
                Start eval run
              </Button>
            </>
          ) : (
            <Alert tone="info">
              Eval runs are started by an admin. You can review all results here.
            </Alert>
          )}
        </Card>

        <Card title="Runs">
          {runs.isPending && <Spinner />}
          <ErrorBanner error={runs.error} />
          {runs.data?.data.length === 0 && <EmptyState>No eval runs yet.</EmptyState>}
          <ul className="run-list">
            {runs.data?.data.map((r) => (
              <li key={r.eval_run_id} className={r.eval_run_id === selectedId ? 'selected' : ''}>
                <Link to={`/evals/${r.eval_run_id}`}>
                  <span className="mono">{r.eval_run_id.slice(0, 20)}…</span>{' '}
                  <StatusBadge value={r.status} />
                  <span className="muted">
                    {formatDateTime(r.created_at)} · {r.completed_cases}/{r.total_cases} · pass{' '}
                    {formatPercent(r.pass_rate)}
                  </span>
                  {r.adversarial_status && (
                    <Badge
                      tone={
                        r.adversarial_status === 'safe'
                          ? 'success'
                          : r.adversarial_status === 'unsafe'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      adversarial {r.adversarial_status}
                    </Badge>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <FeedbackSummaryCard />
      </div>

      <div>
        {!selectedId && !runs.isPending && (
          <EmptyState>Start an eval run to see results.</EmptyState>
        )}
        {selectedId && run.isPending && <Spinner />}
        <ErrorBanner error={run.error} />
        {run.data && <EvalRunView run={run.data} />}
      </div>
    </div>
  );
}
