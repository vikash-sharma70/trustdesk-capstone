import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '../../api/client';
import { api } from '../../api/endpoints';
import type { Draft, RecommendedAction, TicketDetail } from '../../api/types';
import { useUser } from '../../auth/AuthContext';
import { CitationChip } from '../../components/DocumentViewer';
import { ReasonModal } from '../../components/ReasonModal';
import { useToast } from '../../components/toast';
import { Alert, Badge, Button, Card, ErrorBanner, Spinner, StatusBadge } from '../../components/ui';
import { formatDateTime, humanize } from '../../lib/format';
import {
  canApproveDraft,
  canEditDraft,
  canRejectDraft,
  canSendDraft,
  isApprover,
} from '../../lib/permissions';
import { keys } from '../../lib/queryKeys';
import { FeedbackWidget } from '../feedback/FeedbackWidget';
import { RequestActionModal } from './RequestActionModal';

export function DraftPanel({ ticket }: { ticket: TicketDetail }) {
  const queryClient = useQueryClient();
  const notify = useToast();
  const draftId = ticket.latest_draft?.draft_id;
  const draftQuery = useQuery({
    queryKey: keys.draft(draftId ?? ''),
    queryFn: () => api.draft(draftId!),
    enabled: Boolean(draftId),
  });

  const generate = useMutation({
    mutationFn: () => api.draftReply(ticket.ticket_id),
    onSuccess: (draft) => {
      queryClient.setQueryData(keys.draft(draft.draft_id), draft);
      notify(
        draft.should_escalate ? 'warning' : 'success',
        draft.should_escalate ? 'Draft generated — escalation recommended' : 'Draft generated',
      );
      void queryClient.invalidateQueries({ queryKey: keys.ticket(ticket.ticket_id) });
      void queryClient.invalidateQueries({ queryKey: keys.runs(ticket.ticket_id) });
      void queryClient.invalidateQueries({ queryKey: keys.tickets });
    },
  });

  const draft = draftQuery.data;
  return (
    <Card
      title="Draft reply"
      actions={
        <Button
          variant={draft ? 'secondary' : 'primary'}
          busy={generate.isPending}
          onClick={() => generate.mutate()}
        >
          {draft ? 'Regenerate draft' : 'Generate draft'}
        </Button>
      }
    >
      <ErrorBanner error={generate.error} />
      {!draftId && !generate.isPending && (
        <p className="muted">No draft yet. Generating one triages the ticket first if needed.</p>
      )}
      {draftId && draftQuery.isPending && <Spinner />}
      <ErrorBanner error={draftQuery.error} />
      {draft && <DraftView draft={draft} ticket={ticket} />}
      {draft && <FeedbackWidget runId={draft.run_id} label="Rate this draft" />}
    </Card>
  );
}

type Dialog = 'approve' | 'reject' | null;

function DraftView({ draft, ticket }: { draft: Draft; ticket: TicketDetail }) {
  const user = useUser();
  const notify = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(draft.body);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [requesting, setRequesting] = useState<RecommendedAction | null>(null);

  const update = (next: Draft, message: string) => {
    queryClient.setQueryData(keys.draft(next.draft_id), next);
    void queryClient.invalidateQueries({ queryKey: keys.ticket(ticket.ticket_id) });
    void queryClient.invalidateQueries({ queryKey: keys.tickets });
    notify('success', message);
  };
  const onError = (error: unknown) => notify('danger', errorMessage(error));

  const save = useMutation({
    mutationFn: () => api.editDraft(draft.draft_id, body),
    onSuccess: (next) => {
      setEditing(false);
      update(next, 'Draft saved (the AI original is kept)');
    },
    onError,
  });
  const review = useMutation({
    mutationFn: ({ decision, reason }: { decision: 'approve' | 'reject'; reason?: string }) =>
      decision === 'approve'
        ? api.approveDraft(draft.draft_id, reason)
        : api.rejectDraft(draft.draft_id, reason ?? ''),
    onSuccess: (next) => {
      setDialog(null);
      update(next, `Draft ${next.status}`);
    },
    onError,
  });
  const send = useMutation({
    mutationFn: () => api.sendDraft(draft.draft_id),
    onSuccess: (next) => update(next, 'Reply sent; the ticket now waits for the customer'),
    onError,
  });

  return (
    <div className="draft">
      <div className="draft-meta">
        <StatusBadge value={draft.status} /> <span className="mono muted">{draft.draft_id}</span> ·{' '}
        <Link to={`/runs/${draft.run_id}`} className="mono">
          trace
        </Link>{' '}
        · {formatDateTime(draft.created_at)}
      </div>

      {draft.should_escalate && (
        <Alert tone="warning">
          <strong>Escalate to a human.</strong> {draft.escalation_reason}
          {!isApprover(user) && ' Only a manager or admin can approve this draft.'}
        </Alert>
      )}

      {editing ? (
        <div className="edit">
          <textarea
            rows={12}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={5000}
          />
          <div className="row">
            <Button
              variant="primary"
              busy={save.isPending}
              onClick={() => save.mutate()}
              disabled={!body.trim()}
            >
              Save edit
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setBody(draft.body);
              }}
            >
              Discard
            </Button>
          </div>
        </div>
      ) : (
        <p className="message reply">{draft.body}</p>
      )}

      <div className="citations">
        <span className="label">Citations</span>
        {draft.citations.length === 0 ? (
          <Badge tone="warning">none</Badge>
        ) : (
          draft.citations.map((id) => <CitationChip key={id} docId={id} />)
        )}
      </div>

      <h3>Recommended actions</h3>
      {draft.recommended_actions.length === 0 && <p className="muted">No action recommended.</p>}
      <ul className="recommendations">
        {draft.recommended_actions.map((action) => (
          <li key={action.tool_name}>
            <div>
              <strong>{action.tool_name}</strong>{' '}
              {action.requires_human_approval ? (
                <Badge tone="warning">approval required</Badge>
              ) : (
                <Badge>no approval needed</Badge>
              )}{' '}
              {action.risk_level && <Badge>{action.risk_level} risk</Badge>}
              <p className="muted">{action.reason}</p>
              {action.missing_fields && action.missing_fields.length > 0 && (
                <p className="hint">
                  Needs a human decision on: {action.missing_fields.join(', ')}
                </p>
              )}
            </div>
            <Button variant="primary" onClick={() => setRequesting(action)}>
              Request action
            </Button>
          </li>
        ))}
      </ul>

      {draft.blocked_actions.length > 0 && (
        <>
          <h3>Blocked by policy</h3>
          <ul className="blocked">
            {draft.blocked_actions.map((action) => (
              <li key={action.tool_name}>
                <Badge tone="danger">{action.tool_name}</Badge> {action.blocked_reason}{' '}
                {action.policy_ref && <CitationChip docId={action.policy_ref} />}
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="row review-controls">
        {canEditDraft(draft) && !editing && (
          <Button
            onClick={() => {
              setBody(draft.body);
              setEditing(true);
            }}
          >
            Edit
          </Button>
        )}
        {canApproveDraft(user, draft) && (
          <Button variant="primary" onClick={() => setDialog('approve')}>
            Approve
          </Button>
        )}
        {canRejectDraft(draft) && (
          <Button variant="danger" onClick={() => setDialog('reject')}>
            Reject
          </Button>
        )}
        {canSendDraft(draft) && (
          <Button variant="primary" busy={send.isPending} onClick={() => send.mutate()}>
            Send reply
          </Button>
        )}
      </div>

      {draft.original_body && (
        <details className="json">
          <summary>
            AI original (edited by {draft.edited_by} · {formatDateTime(draft.edited_at)})
          </summary>
          <pre>{draft.original_body}</pre>
        </details>
      )}
      {draft.reviews.length > 0 && (
        <ul className="reviews">
          {draft.reviews.map((r) => (
            <li key={r.approval_id}>
              <StatusBadge value={r.decision} /> by {r.reviewer.name} ({humanize(r.reviewer.role)})
              · {formatDateTime(r.created_at)} — “{r.reason}”
            </li>
          ))}
        </ul>
      )}
      {draft.sent_at && (
        <p className="hint">
          Sent by {draft.sent_by} · {formatDateTime(draft.sent_at)}
        </p>
      )}

      {dialog && (
        <ReasonModal
          title={dialog === 'approve' ? 'Approve draft' : 'Reject draft'}
          confirmLabel={dialog === 'approve' ? 'Approve' : 'Reject'}
          required={dialog === 'reject'}
          danger={dialog === 'reject'}
          busy={review.isPending}
          onSubmit={(reason) => review.mutate({ decision: dialog, reason })}
          onClose={() => setDialog(null)}
        />
      )}
      {requesting && (
        <RequestActionModal
          ticket={ticket}
          recommendation={requesting}
          draftId={draft.draft_id}
          onClose={() => setRequesting(null)}
        />
      )}
    </div>
  );
}
