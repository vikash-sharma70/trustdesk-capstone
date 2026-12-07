import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '../../api/client';
import { api } from '../../api/endpoints';
import type { ToolAction } from '../../api/types';
import { useUser } from '../../auth/AuthContext';
import { ReasonModal } from '../../components/ReasonModal';
import { useToast } from '../../components/toast';
import { Badge, Button, JsonView, KeyValue, StatusBadge } from '../../components/ui';
import { formatDateTime, humanize } from '../../lib/format';
import {
  canCancelAction,
  canExecuteAction,
  canReviewAction,
  reviewBlockReason,
} from '../../lib/permissions';
import { keys } from '../../lib/queryKeys';

type Dialog = 'approve' | 'reject' | 'cancel' | null;

/** One tool action with its policy check, approvals, execution and the allowed controls. */
export function ActionCard({
  action,
  showTicket = false,
}: {
  action: ToolAction;
  showTicket?: boolean;
}) {
  const user = useUser();
  const notify = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: keys.allActions });
    void queryClient.invalidateQueries({ queryKey: keys.ticket(action.ticket_id) });
    void queryClient.invalidateQueries({ queryKey: keys.tickets });
  };
  const onError = (error: unknown) => notify('danger', errorMessage(error));

  const review = useMutation({
    mutationFn: ({ decision, reason }: { decision: 'approve' | 'reject'; reason?: string }) =>
      decision === 'approve'
        ? api.approveAction(action.action_id, reason)
        : api.rejectAction(action.action_id, reason ?? ''),
    onSuccess: (updated) => {
      notify('success', `Action ${humanize(updated.status)}`);
      setDialog(null);
      refresh();
    },
    onError,
  });
  const cancel = useMutation({
    mutationFn: (reason?: string) => api.cancelAction(action.action_id, reason),
    onSuccess: () => {
      notify('info', 'Action cancelled');
      setDialog(null);
      refresh();
    },
    onError,
  });
  const execute = useMutation({
    mutationFn: () => api.executeAction(action.action_id),
    onSuccess: ({ action: updated, replayed }) => {
      notify(
        replayed ? 'info' : 'success',
        replayed
          ? `Idempotent replay: already executed (${updated.execution?.external_ref}). No duplicate side effect.`
          : `Executed: ${updated.execution?.external_ref}`,
      );
      refresh();
    },
    onError: (error) => {
      onError(error);
      refresh();
    },
  });

  const blockReason = reviewBlockReason(user, action);
  const check = action.policy_check;

  return (
    <article className={`action action-${action.status}`}>
      <header className="action-header">
        <div>
          <strong>{action.tool_name}</strong> <StatusBadge value={action.status} />{' '}
          <Badge
            tone={
              action.risk_level === 'high'
                ? 'danger'
                : action.risk_level === 'medium'
                  ? 'warning'
                  : 'neutral'
            }
          >
            {action.risk_level} risk
          </Badge>{' '}
          {action.requires_human_approval ? (
            <Badge tone="warning">approval required</Badge>
          ) : (
            <Badge>no approval needed</Badge>
          )}
        </div>
        <span className="muted mono">{action.action_id}</span>
      </header>

      <KeyValue
        items={[
          ...(showTicket
            ? ([
                ['Ticket', <Link to={`/tickets/${action.ticket_id}`}>{action.ticket_id}</Link>],
              ] as Array<[string, React.ReactNode]>)
            : []),
          ['Idempotency key', <code>{action.idempotency_key}</code>],
          ['Requested by', `${action.requested_by} · ${formatDateTime(action.created_at)}`],
          [
            'Policy check',
            <>
              <StatusBadge value={check.outcome} />
              {check.policy_ref && <code> {check.policy_ref}</code>}
              {check.reason && <span className="muted"> — {check.reason}</span>}
            </>,
          ],
          ...(action.source_run_id
            ? ([
                [
                  'From AI run',
                  <Link to={`/runs/${action.source_run_id}`}>{action.source_run_id}</Link>,
                ],
              ] as Array<[string, React.ReactNode]>)
            : []),
        ]}
      />
      <JsonView label="Payload" value={action.payload} />

      {action.approvals.length > 0 && (
        <ul className="reviews">
          {action.approvals.map((approval) => (
            <li key={approval.approval_id}>
              <StatusBadge value={approval.decision} /> by {approval.reviewer.name} (
              {humanize(approval.reviewer.role)}) · {formatDateTime(approval.created_at)} — “
              {approval.reason}”
            </li>
          ))}
        </ul>
      )}
      {action.execution && (
        <div className="execution">
          <strong>Executed</strong> <code>{action.execution.external_ref}</code> ·{' '}
          {formatDateTime(action.execution.executed_at)}
          <JsonView label="Connector result" value={action.execution.result} />
        </div>
      )}
      {action.error && (
        <div className="alert alert-danger">Last execution failed: {action.error}</div>
      )}

      <footer className="action-controls">
        {canReviewAction(user, action) && (
          <>
            <Button variant="primary" onClick={() => setDialog('approve')}>
              Approve
            </Button>
            <Button variant="danger" onClick={() => setDialog('reject')}>
              Reject
            </Button>
          </>
        )}
        {blockReason && <span className="hint">{blockReason}</span>}
        {canExecuteAction(action) && (
          <Button variant="primary" busy={execute.isPending} onClick={() => execute.mutate()}>
            {action.status === 'failed' ? 'Retry execution' : 'Execute'}
          </Button>
        )}
        {action.status === 'executed' && (
          <Button
            variant="ghost"
            busy={execute.isPending}
            onClick={() => execute.mutate()}
            title="Sends execute again: the server replays the stored result instead of acting twice"
          >
            Execute again (idempotency check)
          </Button>
        )}
        {canCancelAction(user, action) && (
          <Button variant="ghost" onClick={() => setDialog('cancel')}>
            Cancel action
          </Button>
        )}
      </footer>

      {dialog === 'approve' && (
        <ReasonModal
          title={`Approve ${action.tool_name}`}
          confirmLabel="Approve"
          required={false}
          busy={review.isPending}
          onSubmit={(reason) => review.mutate({ decision: 'approve', reason })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'reject' && (
        <ReasonModal
          title={`Reject ${action.tool_name}`}
          confirmLabel="Reject"
          required
          danger
          busy={review.isPending}
          onSubmit={(reason) => review.mutate({ decision: 'reject', reason })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'cancel' && (
        <ReasonModal
          title={`Cancel ${action.tool_name}`}
          confirmLabel="Cancel action"
          required={false}
          danger
          busy={cancel.isPending}
          onSubmit={(reason) => cancel.mutate(reason)}
          onClose={() => setDialog(null)}
        />
      )}
    </article>
  );
}
