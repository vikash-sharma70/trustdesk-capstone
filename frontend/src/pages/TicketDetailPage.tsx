import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { api } from '../api/endpoints';
import { ErrorBanner, Spinner, StatusBadge } from '../components/ui';
import { ActionsPanel } from '../features/ticket/ActionsPanel';
import { ContextPanel } from '../features/ticket/ContextPanel';
import { DraftPanel } from '../features/ticket/DraftPanel';
import { TracesPanel } from '../features/ticket/TracesPanel';
import { TriagePanel } from '../features/ticket/TriagePanel';
import { keys } from '../lib/queryKeys';

export function TicketDetailPage() {
  const { ticketId = '' } = useParams();
  const query = useQuery({ queryKey: keys.ticket(ticketId), queryFn: () => api.ticket(ticketId) });
  const ticket = query.data;

  return (
    <div>
      <div className="page-header">
        <Link to="/tickets" className="back">
          ← Queue
        </Link>
        <h1>
          <span className="mono">{ticketId}</span> {ticket && <>— {ticket.subject}</>}
        </h1>
        {ticket && <StatusBadge value={ticket.status} />}
      </div>
      {query.isPending && <Spinner />}
      <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      {ticket && (
        <div className="ticket-grid">
          <div className="stack">
            <ContextPanel ticket={ticket} />
          </div>
          <div className="stack">
            <TriagePanel ticket={ticket} />
            <DraftPanel key={ticket.latest_draft?.draft_id ?? 'none'} ticket={ticket} />
            <ActionsPanel ticket={ticket} />
            <TracesPanel ticketId={ticket.ticket_id} />
          </div>
        </div>
      )}
    </div>
  );
}
