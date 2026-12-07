import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/endpoints';
import type { TicketDetail } from '../../api/types';
import { Badge, Card, JsonView, KeyValue, StatusBadge } from '../../components/ui';
import { formatDateTime, formatMoney, humanize } from '../../lib/format';
import { keys } from '../../lib/queryKeys';

/** Customer message, customer and order context, and the policy facts the agent computed. */
export function ContextPanel({ ticket }: { ticket: TicketDetail }) {
  const { customer, order } = ticket;
  const factsRunId = ticket.latest_draft?.run_id ?? ticket.latest_triage?.run_id;
  const run = useQuery({
    queryKey: keys.run(factsRunId ?? ''),
    queryFn: () => api.run(factsRunId!),
    enabled: Boolean(factsRunId),
  });
  const facts = (run.data?.guardrail_results as { policy_facts?: unknown } | undefined)
    ?.policy_facts;

  return (
    <>
      <Card title="Customer message">
        <KeyValue
          items={[
            ['Subject', ticket.subject],
            ['Channel', humanize(ticket.channel)],
            ['Created', formatDateTime(ticket.created_at)],
            ['Status', <StatusBadge value={ticket.status} />],
          ]}
        />
        <p className="message">{ticket.body}</p>
        <p className="hint">
          Customer text is untrusted input: it is fenced as data for the model and scanned for
          injection.
        </p>
      </Card>

      <Card title="Customer">
        <KeyValue
          items={[
            ['Name', customer.name],
            ['Email', customer.email],
            [
              'Tier',
              <Badge tone={customer.tier === 'gold' ? 'accent' : 'neutral'}>{customer.tier}</Badge>,
            ],
            [
              'Verified',
              customer.verified ? (
                <Badge tone="success">verified</Badge>
              ) : (
                <Badge tone="warning">not verified</Badge>
              ),
            ],
            ['Country', customer.country],
            ['Tags', customer.tags.join(', ') || '—'],
          ]}
        />
      </Card>

      <Card title="Order">
        {!order && <p className="muted">No order linked to this ticket.</p>}
        {order && (
          <>
            <KeyValue
              items={[
                ['Order', <code>{order.order_id}</code>],
                ['Status', humanize(order.status)],
                ['Payment', humanize(order.payment_status)],
                ['Placed', order.placed_at],
                ['Delivered', order.delivered_at ?? '—'],
                ['Return window until', order.eligible_return_until ?? '—'],
                ['Tracking', order.tracking_number ?? '—'],
                ['Total', formatMoney(order.total, order.currency)],
              ]}
            />
            <ul className="items">
              {order.items.map((item) => (
                <li key={item.sku}>
                  {item.quantity} × {item.name} <code>{item.sku}</code>{' '}
                  <span className="muted">{item.category}</span>{' '}
                  {item.final_sale && <Badge tone="warning">final sale</Badge>}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {facts !== undefined && (
        <Card title="Policy facts">
          <p className="hint">
            Computed in code from the order records, relative to the ticket&apos;s created_at (not
            today).
          </p>
          <JsonView label="Facts used by the latest AI run" value={facts} open />
        </Card>
      )}
    </>
  );
}
