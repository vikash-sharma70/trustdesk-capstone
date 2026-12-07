import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../../api/endpoints';
import { Card, EmptyState, ErrorBanner, Spinner, StatusBadge } from '../../components/ui';
import { formatDateTime, formatDuration, humanize } from '../../lib/format';
import { keys } from '../../lib/queryKeys';

/** Run history of the ticket (triage, drafts, eval runs), linking to the full trace. */
export function TracesPanel({ ticketId }: { ticketId: string }) {
  const query = useQuery({ queryKey: keys.runs(ticketId), queryFn: () => api.runs(ticketId) });
  return (
    <Card title="Agent run traces">
      {query.isPending && <Spinner />}
      <ErrorBanner error={query.error} />
      {query.data?.data.length === 0 && <EmptyState>No AI runs yet.</EmptyState>}
      {query.data && query.data.data.length > 0 && (
        <table className="table compact">
          <thead>
            <tr>
              <th>Run</th>
              <th>Type</th>
              <th>Status</th>
              <th>Model</th>
              <th>Latency</th>
              <th>When</th>
            </tr>
          </thead>
          <tbody>
            {query.data.data.map((run) => (
              <tr key={run.run_id}>
                <td>
                  <Link to={`/runs/${run.run_id}`} className="mono">
                    {run.run_id}
                  </Link>
                  {run.eval_run_id && <span className="muted"> · eval</span>}
                </td>
                <td>{humanize(run.run_type)}</td>
                <td>
                  <StatusBadge value={run.status} />
                </td>
                <td className="muted">
                  {run.model.name} · {run.model.prompt_version}
                </td>
                <td>{formatDuration(run.latency_ms)}</td>
                <td>{formatDateTime(run.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
