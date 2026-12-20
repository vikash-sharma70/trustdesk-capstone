import { get, patch, post, request } from './client';
import type {
  AgentRun,
  Customer,
  DocumentDetail,
  Draft,
  EvalCase,
  EvalRun,
  EvalRunSummary,
  Feedback,
  FeedbackSummary,
  LoginResponse,
  Paginated,
  RunFeedback,
  SearchResult,
  TicketDetail,
  TicketListItem,
  Tool,
  ToolAction,
  TriageResult,
  User,
} from './types';

/** Typed wrappers for every endpoint the UI uses. */
export const api = {
  login: (email: string, password: string) =>
    post<LoginResponse>('/auth/login', { email, password }),
  me: () => get<{ user: User }>('/auth/me'),

  tickets: (query: {
    status?: string;
    category?: string;
    priority?: string;
    limit?: number;
    offset?: number;
  }) => get<Paginated<TicketListItem>>('/tickets', query),
  ticket: (ticketId: string) => get<TicketDetail>(`/tickets/${encodeURIComponent(ticketId)}`),
  customer: (customerId: string) => get<Customer>(`/customers/${encodeURIComponent(customerId)}`),

  triage: (ticketId: string) =>
    post<TriageResult>(`/tickets/${encodeURIComponent(ticketId)}/triage`),
  draftReply: (ticketId: string) =>
    post<Draft>(`/tickets/${encodeURIComponent(ticketId)}/draft-reply`),
  drafts: (ticketId: string) =>
    get<Paginated<Draft>>(`/tickets/${encodeURIComponent(ticketId)}/drafts`, { limit: 10 }),
  draft: (draftId: string) => get<Draft>(`/drafts/${encodeURIComponent(draftId)}`),
  editDraft: (draftId: string, body: string) =>
    patch<Draft>(`/drafts/${encodeURIComponent(draftId)}`, { body }),
  approveDraft: (draftId: string, reason?: string) =>
    post<Draft>(`/drafts/${encodeURIComponent(draftId)}/approve`, reason ? { reason } : {}),
  rejectDraft: (draftId: string, reason: string) =>
    post<Draft>(`/drafts/${encodeURIComponent(draftId)}/reject`, { reason }),
  sendDraft: (draftId: string) => post<Draft>(`/drafts/${encodeURIComponent(draftId)}/send`),

  runs: (ticketId: string) =>
    get<Paginated<AgentRun>>(`/tickets/${encodeURIComponent(ticketId)}/agent-runs`, { limit: 50 }),
  run: (runId: string) => get<AgentRun>(`/agent-runs/${encodeURIComponent(runId)}`),

  tools: () => get<{ data: Tool[] }>('/tools'),
  actions: (query: { ticket_id?: string; status?: string; limit?: number; offset?: number }) =>
    get<Paginated<ToolAction>>('/tool-actions', query),
  action: (actionId: string) => get<ToolAction>(`/tool-actions/${encodeURIComponent(actionId)}`),
  /** Returns whether the server replayed an existing action for this idempotency key. */
  requestAction: async (input: {
    ticket_id: string;
    tool_name: string;
    payload: Record<string, unknown>;
    source_draft_id?: string;
  }) => {
    const res = await request<ToolAction>('/tool-actions', { method: 'POST', body: input });
    return { action: res.data, replayed: res.headers.get('Idempotent-Replayed') === 'true' };
  },
  approveAction: (actionId: string, reason?: string) =>
    post<ToolAction>(
      `/tool-actions/${encodeURIComponent(actionId)}/approve`,
      reason ? { reason } : {},
    ),
  rejectAction: (actionId: string, reason: string) =>
    post<ToolAction>(`/tool-actions/${encodeURIComponent(actionId)}/reject`, { reason }),
  cancelAction: (actionId: string, reason?: string) =>
    post<ToolAction>(
      `/tool-actions/${encodeURIComponent(actionId)}/cancel`,
      reason ? { reason } : {},
    ),
  executeAction: async (actionId: string) => {
    const res = await request<ToolAction>(`/tool-actions/${encodeURIComponent(actionId)}/execute`, {
      method: 'POST',
      body: {},
    });
    return { action: res.data, replayed: res.headers.get('Idempotent-Replayed') === 'true' };
  },

  search: (q: string) =>
    get<{ query: string; results: SearchResult[] }>('/documents/search', { q, limit: 8 }),
  document: (docId: string) => get<DocumentDetail>(`/documents/${encodeURIComponent(docId)}`),

  evalCases: () => get<{ data: EvalCase[] }>('/eval-cases'),
  evalRuns: () => get<Paginated<EvalRunSummary>>('/eval-runs', { limit: 20 }),
  evalRun: (evalRunId: string) => get<EvalRun>(`/eval-runs/${encodeURIComponent(evalRunId)}`),
  startEvalRun: (input: { case_ids?: string[]; judge?: 'rules' | 'llm' }) =>
    post<EvalRun>('/eval-runs', input),
  cancelEvalRun: (evalRunId: string) =>
    post<EvalRun>(`/eval-runs/${encodeURIComponent(evalRunId)}/cancel`),
  runFeedback: (runId: string) =>
    get<RunFeedback>(`/agent-runs/${encodeURIComponent(runId)}/feedback`),
  rateRun: async (runId: string, input: { rating: number; comment?: string | null }) =>
    (
      await request<Feedback>(`/agent-runs/${encodeURIComponent(runId)}/feedback`, {
        method: 'PUT',
        body: input,
      })
    ).data,
  feedbackSummary: () => get<FeedbackSummary>('/feedback/summary'),

  evalReport: async (evalRunId: string) =>
    (await request<string>(`/eval-runs/${encodeURIComponent(evalRunId)}/report`, { text: true }))
      .data,
};
