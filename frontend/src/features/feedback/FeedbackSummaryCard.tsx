import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../../api/endpoints';
import type { RatingSummary } from '../../api/types';
import { Card, ErrorBanner, Spinner } from '../../components/ui';
import { formatDateTime, humanize } from '../../lib/format';
import { keys } from '../../lib/queryKeys';

function Row({ label, summary }: { label: string; summary: RatingSummary }) {
  return (
    <tr>
      <td>{label}</td>
      <td>{summary.average_rating === null ? '—' : `${summary.average_rating.toFixed(2)} / 5`}</td>
      <td>{summary.count}</td>
      <td className="muted">
        {(['5', '4', '3', '2', '1'] as const)
          .map((s) => `${s}★ ${summary.distribution[s]}`)
          .join(' · ')}
      </td>
    </tr>
  );
}

/** Human ratings of AI quality, complementing the automated eval metrics. */
export function FeedbackSummaryCard() {
  const query = useQuery({ queryKey: keys.feedbackSummary, queryFn: api.feedbackSummary });
  const data = query.data;
  return (
    <Card title="Human feedback on AI quality">
      {query.isPending && <Spinner />}
      <ErrorBanner error={query.error} />
      {data && data.overall.count === 0 && (
        <p className="muted">No ratings yet. Rate triage and draft results on a ticket.</p>
      )}
      {data && data.overall.count > 0 && (
        <>
          <table className="table compact">
            <thead>
              <tr>
                <th>Output</th>
                <th>Average</th>
                <th>Ratings</th>
                <th>Distribution</th>
              </tr>
            </thead>
            <tbody>
              <Row label="Triage" summary={data.by_run_type.triage} />
              <Row label="Draft reply" summary={data.by_run_type.draft_reply} />
              <Row label="All" summary={data.overall} />
            </tbody>
          </table>
          {data.recent_low_ratings.length > 0 && (
            <>
              <h4>Recent low ratings</h4>
              <ul className="low-ratings">
                {data.recent_low_ratings.map((f) => (
                  <li key={f.feedback_id}>
                    {f.rating}★ {humanize(f.run_type)} ·{' '}
                    <Link to={`/runs/${f.run_id}`} className="mono">
                      trace
                    </Link>{' '}
                    · {f.user.name} · {formatDateTime(f.updated_at)}
                    {f.comment && <div className="muted">“{f.comment}”</div>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Card>
  );
}
