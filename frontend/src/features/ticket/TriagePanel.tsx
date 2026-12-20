import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../../api/endpoints';
import type { TicketDetail } from '../../api/types';
import { useToast } from '../../components/toast';
import { Badge, Button, Card, ErrorBanner, KeyValue, StatusBadge } from '../../components/ui';
import { formatDateTime, humanize } from '../../lib/format';
import { keys } from '../../lib/queryKeys';
import { FeedbackWidget } from '../feedback/FeedbackWidget';

export function TriagePanel({ ticket }: { ticket: TicketDetail }) {
  const queryClient = useQueryClient();
  const notify = useToast();
  const triage = useMutation({
    mutationFn: () => api.triage(ticket.ticket_id),
    onSuccess: (result) => {
      notify('success', `Triaged as ${humanize(result.category)} / ${result.priority}`);
      void queryClient.invalidateQueries({ queryKey: keys.ticket(ticket.ticket_id) });
      void queryClient.invalidateQueries({ queryKey: keys.runs(ticket.ticket_id) });
      void queryClient.invalidateQueries({ queryKey: keys.tickets });
    },
  });
  const result = ticket.latest_triage;

  return (
    <Card
      title="AI triage"
      actions={
        <Button
          variant={result ? 'secondary' : 'primary'}
          busy={triage.isPending}
          onClick={() => triage.mutate()}
        >
          {result ? 'Re-run triage' : 'Run triage'}
        </Button>
      }
    >
      <ErrorBanner error={triage.error} />
      {!result && !triage.isPending && <p className="muted">Not triaged yet.</p>}
      {result && (
        <>
          <KeyValue
            items={[
              ['Category', <Badge tone="info">{humanize(result.category)}</Badge>],
              ['Priority', <StatusBadge value={result.priority} />],
              ['Sentiment', humanize(result.sentiment)],
              [
                'Escalate to human',
                result.should_escalate ? (
                  <Badge tone="danger">yes</Badge>
                ) : (
                  <Badge tone="success">no</Badge>
                ),
              ],
              ['Reason', result.reason_summary],
              [
                'Trace',
                <Link to={`/runs/${result.run_id}`} className="mono">
                  {result.run_id}
                </Link>,
              ],
              ['When', formatDateTime(result.created_at)],
            ]}
          />
          <FeedbackWidget runId={result.run_id} label="Rate this triage" />
        </>
      )}
    </Card>
  );
}
