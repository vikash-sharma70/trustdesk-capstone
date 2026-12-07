import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api/endpoints';
import { TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES } from '../api/types';
import { Badge, Card, EmptyState, ErrorBanner, Spinner, StatusBadge } from '../components/ui';
import { formatDateTime, humanize } from '../lib/format';

const PAGE_SIZE = 25;

export function TicketsPage() {
  const [params, setParams] = useSearchParams();
  const filters = {
    status: params.get('status') ?? '',
    category: params.get('category') ?? '',
    priority: params.get('priority') ?? '',
  };
  const offset = Number(params.get('offset') ?? 0) || 0;
  const query = useQuery({
    queryKey: ['tickets', filters, offset],
    queryFn: () => api.tickets({ ...filters, limit: PAGE_SIZE, offset }),
  });

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('offset');
    setParams(next);
  };
  const page = (delta: number) => {
    const next = new URLSearchParams(params);
    next.set('offset', String(Math.max(0, offset + delta)));
    setParams(next);
  };

  const total = query.data?.pagination.total ?? 0;

  return (
    <Card
      title="Ticket queue"
      actions={
        <div className="filters">
          <Filter
            label="Status"
            value={filters.status}
            options={TICKET_STATUSES}
            onChange={(v) => setFilter('status', v)}
          />
          <Filter
            label="Category"
            value={filters.category}
            options={TICKET_CATEGORIES}
            onChange={(v) => setFilter('category', v)}
          />
          <Filter
            label="Priority"
            value={filters.priority}
            options={TICKET_PRIORITIES}
            onChange={(v) => setFilter('priority', v)}
          />
        </div>
      }
    >
      {query.isPending && <Spinner />}
      <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      {query.data && query.data.data.length === 0 && (
        <EmptyState>No tickets match these filters.</EmptyState>
      )}
      {query.data && query.data.data.length > 0 && (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Subject</th>
                <th>Customer</th>
                <th>Status</th>
                <th>Category</th>
                <th>Priority</th>
                <th>Escalate</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {query.data.data.map((ticket) => (
                <tr key={ticket.ticket_id}>
                  <td>
                    <Link to={`/tickets/${ticket.ticket_id}`} className="mono">
                      {ticket.ticket_id}
                    </Link>
                  </td>
                  <td>
                    <Link to={`/tickets/${ticket.ticket_id}`}>{ticket.subject}</Link>
                  </td>
                  <td>
                    {ticket.customer.name}{' '}
                    <Badge tone={ticket.customer.tier === 'gold' ? 'accent' : 'neutral'}>
                      {ticket.customer.tier}
                    </Badge>
                    {!ticket.customer.verified && <Badge tone="warning">unverified</Badge>}
                  </td>
                  <td>
                    <StatusBadge value={ticket.status} />
                  </td>
                  <td>
                    {ticket.triage ? (
                      humanize(ticket.triage.category)
                    ) : (
                      <span className="muted">not triaged</span>
                    )}
                  </td>
                  <td>{ticket.triage ? <StatusBadge value={ticket.triage.priority} /> : '—'}</td>
                  <td>
                    {ticket.triage?.should_escalate ? (
                      <Badge tone="danger">yes</Badge>
                    ) : ticket.triage ? (
                      'no'
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{formatDateTime(ticket.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pager">
            <span className="muted">
              {offset + 1}–{Math.min(offset + PAGE_SIZE, total)} of {total}
            </span>
            <button
              className="btn btn-ghost"
              disabled={offset === 0}
              onClick={() => page(-PAGE_SIZE)}
            >
              Previous
            </button>
            <button
              className="btn btn-ghost"
              disabled={offset + PAGE_SIZE >= total}
              onClick={() => page(PAGE_SIZE)}
            >
              Next
            </button>
          </div>
        </>
      )}
    </Card>
  );
}

function Filter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="filter">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {humanize(option)}
          </option>
        ))}
      </select>
    </label>
  );
}
