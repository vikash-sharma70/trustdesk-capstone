import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api/endpoints';
import type { TicketDetail } from '../../api/types';
import { Button, Card, EmptyState, ErrorBanner, Spinner } from '../../components/ui';
import { keys } from '../../lib/queryKeys';
import { ActionCard } from '../actions/ActionCard';
import { RequestActionModal } from './RequestActionModal';

export function ActionsPanel({ ticket }: { ticket: TicketDetail }) {
  const [open, setOpen] = useState(false);
  const filter = { ticket_id: ticket.ticket_id };
  const query = useQuery({
    queryKey: keys.actions(filter),
    queryFn: () => api.actions({ ...filter, limit: 50 }),
  });
  return (
    <Card
      title="Tool actions"
      actions={
        <Button
          onClick={() => setOpen(true)}
          title="Request any catalog tool (the policy engine still decides)"
        >
          Request action manually
        </Button>
      }
    >
      {query.isPending && <Spinner />}
      <ErrorBanner error={query.error} />
      {query.data?.data.length === 0 && (
        <EmptyState>No actions yet. Request one from the draft&apos;s recommendations.</EmptyState>
      )}
      <div className="stack">
        {query.data?.data.map((action) => (
          <ActionCard key={action.action_id} action={action} />
        ))}
      </div>
      {open && <RequestActionModal ticket={ticket} onClose={() => setOpen(false)} />}
    </Card>
  );
}
