import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, errorMessage } from '../../api/client';
import { api } from '../../api/endpoints';
import type { RecommendedAction, TicketDetail, Tool } from '../../api/types';
import { useToast } from '../../components/toast';
import { Alert, Button, ErrorBanner, JsonView, Modal } from '../../components/ui';
import { humanize } from '../../lib/format';
import { keys } from '../../lib/queryKeys';

const NUMERIC_FIELDS = new Set(['amount']);
const QUEUES = [
  'general',
  'billing',
  'shipping',
  'refunds',
  'warranty',
  'product_safety',
  'account_security',
  'security',
];

/**
 * Defaults for a manual request, pre-filled from the ticket. The idempotency key gets a suffix
 * generated once per dialog, so re-renders keep the same key (and a retry replays).
 */
function defaultsFor(tool: Tool, ticket: TicketDetail, suffix: string): Record<string, string> {
  const key = `${ticket.ticket_id}:${tool.tool_name}:${suffix}`;
  const values: Record<string, string> = {};
  for (const field of tool.required_fields) {
    if (field === 'ticket_id') values[field] = ticket.ticket_id;
    else if (field === 'customer_id') values[field] = ticket.customer_id;
    else if (field === 'order_id') values[field] = ticket.order?.order_id ?? '';
    else if (field === 'tracking_number') values[field] = ticket.order?.tracking_number ?? '';
    else if (field === 'sku') values[field] = ticket.order?.items[0]?.sku ?? '';
    else if (field === 'idempotency_key') values[field] = key;
    else values[field] = '';
  }
  if (!('idempotency_key' in values)) values.idempotency_key = key;
  return values;
}

/**
 * Request a tool action, either from an AI recommendation (engine-built payload, draft-scoped
 * idempotency key) or manually from the catalog. Shows guardrail blocks and replays inline.
 */
export function RequestActionModal({
  ticket,
  recommendation,
  draftId,
  onClose,
}: {
  ticket: TicketDetail;
  recommendation?: RecommendedAction;
  draftId?: string;
  onClose: () => void;
}) {
  const notify = useToast();
  const queryClient = useQueryClient();
  const toolsQuery = useQuery({ queryKey: keys.tools, queryFn: api.tools, staleTime: 5 * 60_000 });
  const tools = toolsQuery.data?.data ?? [];

  const [toolName, setToolName] = useState(recommendation?.tool_name ?? '');
  const tool = tools.find((t) => t.tool_name === toolName);
  const [suffix] = useState(() => crypto.randomUUID().slice(0, 8));
  const [values, setValues] = useState<Record<string, string> | null>(() => {
    if (!recommendation?.proposed_payload) return null;
    const initial: Record<string, string> = {};
    for (const [k, v] of Object.entries(recommendation.proposed_payload)) initial[k] = String(v);
    for (const field of recommendation.missing_fields ?? []) initial[field] = '';
    return initial;
  });
  const fields = values ?? (tool ? defaultsFor(tool, ticket, suffix) : {});
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    payload[key] = NUMERIC_FIELDS.has(key) && value !== '' ? Number(value) : value;
  }

  const submit = useMutation({
    mutationFn: () =>
      api.requestAction({
        ticket_id: ticket.ticket_id,
        tool_name: toolName,
        payload,
        ...(recommendation && draftId ? { source_draft_id: draftId } : {}),
      }),
    onSuccess: ({ action, replayed }) => {
      notify(
        replayed ? 'info' : 'success',
        replayed
          ? `Idempotent replay: this request already exists (${action.action_id}, ${humanize(action.status)}). No duplicate created.`
          : action.status === 'executed'
            ? `${action.tool_name} executed immediately (low-risk tool, no approval needed).`
            : `${action.tool_name} requested: ${humanize(action.status)}.`,
      );
      void queryClient.invalidateQueries({ queryKey: keys.allActions });
      void queryClient.invalidateQueries({ queryKey: keys.ticket(ticket.ticket_id) });
      void queryClient.invalidateQueries({ queryKey: keys.runs(ticket.ticket_id) });
      onClose();
    },
  });

  const blocked = submit.error instanceof ApiError && submit.error.code === 'GUARDRAIL_BLOCKED';
  const setField = (key: string, value: string) => setValues({ ...fields, [key]: value });

  return (
    <Modal
      title={
        recommendation
          ? `Request recommended action: ${recommendation.tool_name}`
          : 'Request a tool action'
      }
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            busy={submit.isPending}
            disabled={!toolName}
            onClick={() => submit.mutate()}
          >
            Submit request
          </Button>
        </>
      }
    >
      {recommendation && (
        <Alert tone="info">
          Payload built by the engine from this ticket&apos;s records. The idempotency key is tied
          to the draft, so submitting twice returns the same action.
          {recommendation.missing_fields && recommendation.missing_fields.length > 0 && (
            <> Fill in: {recommendation.missing_fields.join(', ')}.</>
          )}
        </Alert>
      )}
      <ErrorBanner error={toolsQuery.error} />
      {!recommendation && (
        <label>
          Tool
          <select
            value={toolName}
            onChange={(e) => {
              setToolName(e.target.value);
              setValues(null);
              submit.reset();
            }}
          >
            <option value="">Choose a tool…</option>
            {tools.map((t) => (
              <option key={t.tool_name} value={t.tool_name}>
                {t.tool_name} ({t.risk_level} risk
                {t.requires_human_approval ? ', approval required' : ''})
              </option>
            ))}
          </select>
        </label>
      )}
      {tool && (
        <p className="hint">
          {tool.description} Allowed for: {tool.allowed_categories.map(humanize).join(', ')}.
        </p>
      )}

      {toolName && (
        <div className="form-grid">
          {Object.entries(fields).map(([key, value]) => (
            <label key={key}>
              {humanize(key)}
              {key === 'queue' ? (
                <select value={value} onChange={(e) => setField(key, e.target.value)}>
                  <option value="">Choose…</option>
                  {QUEUES.map((q) => (
                    <option key={q} value={q}>
                      {humanize(q)}
                    </option>
                  ))}
                </select>
              ) : key === 'reason' ? (
                <textarea rows={2} value={value} onChange={(e) => setField(key, e.target.value)} />
              ) : (
                <input
                  type={NUMERIC_FIELDS.has(key) ? 'number' : 'text'}
                  step={NUMERIC_FIELDS.has(key) ? '0.01' : undefined}
                  value={value}
                  onChange={(e) => setField(key, e.target.value)}
                  className={key === 'idempotency_key' ? 'mono' : ''}
                />
              )}
            </label>
          ))}
        </div>
      )}
      {toolName && (
        <JsonView
          label="Request body"
          value={{ ticket_id: ticket.ticket_id, tool_name: toolName, payload }}
        />
      )}

      {submit.error && (
        <div className={`alert ${blocked ? 'alert-danger' : 'alert-warning'}`} role="alert">
          <strong>{blocked ? 'Blocked by guardrail: ' : ''}</strong>
          {errorMessage(submit.error)}
          {submit.error instanceof ApiError && submit.error.code === 'GUARDRAIL_BLOCKED' && (
            <JsonView label="Details" value={submit.error.details} open />
          )}
        </div>
      )}
    </Modal>
  );
}
