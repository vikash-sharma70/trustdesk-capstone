/**
 * Response shapes of the TrustDesk API (`/api/v1`), mirroring the backend DTOs
 * (see README → API reference).
 */

export type UserRole = 'support_agent' | 'support_manager' | 'admin';
export type TicketStatus = 'open' | 'pending' | 'escalated' | 'resolved' | 'closed';
export type TicketCategory =
  'shipping' | 'refund' | 'warranty' | 'billing' | 'account_security' | 'general';
export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';
export type RiskLevel = 'low' | 'medium' | 'high';
export type DraftStatus = 'generated' | 'edited' | 'approved' | 'rejected' | 'sent';
export type ToolActionStatus =
  'requested' | 'approval_required' | 'approved' | 'rejected' | 'executed' | 'failed' | 'cancelled';
export type EvalRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export const TICKET_STATUSES: TicketStatus[] = [
  'open',
  'pending',
  'escalated',
  'resolved',
  'closed',
];
export const TICKET_CATEGORIES: TicketCategory[] = [
  'shipping',
  'refund',
  'warranty',
  'billing',
  'account_security',
  'general',
];
export const TICKET_PRIORITIES: TicketPriority[] = ['low', 'medium', 'high', 'urgent'];
export const ACTION_STATUSES: ToolActionStatus[] = [
  'approval_required',
  'approved',
  'executed',
  'failed',
  'rejected',
  'cancelled',
];

export interface Paginated<T> {
  data: T[];
  pagination: { limit: number; offset: number; total: number };
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface LoginResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  user: User;
}

export interface CustomerSummary {
  customer_id: string;
  name: string;
  tier: 'standard' | 'silver' | 'gold';
  verified: boolean;
}

export interface Customer extends CustomerSummary {
  email: string;
  country: string;
  created_at: string;
  tags: string[];
}

export interface OrderItem {
  sku: string;
  name: string;
  quantity: number;
  category: string;
  final_sale: boolean;
}

export interface Order {
  order_id: string;
  customer_id: string;
  status: string;
  placed_at: string;
  delivered_at: string | null;
  eligible_return_until: string | null;
  total: number;
  currency: string;
  payment_status: string;
  tracking_number: string | null;
  items: OrderItem[];
}

export interface TicketTriage {
  category: TicketCategory | null;
  priority: TicketPriority | null;
  sentiment: string | null;
  should_escalate: boolean | null;
  triaged_at: string | null;
}

export interface TicketListItem {
  ticket_id: string;
  customer_id: string;
  order_id: string | null;
  channel: string;
  subject: string;
  status: TicketStatus;
  created_at: string;
  updated_at: string;
  customer: CustomerSummary;
  triage: TicketTriage | null;
}

export interface TicketDetail extends Omit<TicketListItem, 'customer'> {
  body: string;
  customer: Customer;
  order: Order | null;
  latest_triage: (TriageResult & { run_id: string }) | null;
  latest_draft: {
    draft_id: string;
    run_id: string;
    status: DraftStatus;
    citations: string[];
    should_escalate: boolean;
    created_at: string;
  } | null;
}

export interface TriageResult {
  ticket_id?: string;
  category: TicketCategory;
  priority: TicketPriority;
  sentiment: string;
  should_escalate: boolean;
  reason_summary: string;
  run_id: string;
  created_at: string;
}

export interface RecommendedAction {
  tool_name: string;
  requires_human_approval: boolean;
  risk_level: RiskLevel | null;
  reason: string;
  proposed_payload?: Record<string, unknown>;
  missing_fields?: string[];
}

export interface BlockedAction {
  tool_name: string;
  reason: string;
  blocked_reason: string;
  policy_ref: string;
}

export interface Reviewer {
  id: string;
  name: string;
  role: UserRole;
}

export interface Approval {
  approval_id: string;
  decision: 'approved' | 'rejected' | 'needs_changes';
  reason: string;
  reviewer: Reviewer;
  created_at: string;
}

export interface Draft {
  draft_id: string;
  ticket_id: string;
  status: DraftStatus;
  body: string;
  citations: string[];
  recommended_actions: RecommendedAction[];
  blocked_actions: BlockedAction[];
  should_escalate: boolean;
  escalation_reason: string | null;
  run_id: string;
  original_body: string | null;
  edited_by: string | null;
  edited_at: string | null;
  sent_by: string | null;
  sent_at: string | null;
  reviews: Approval[];
  created_at: string;
}

export interface AgentRun {
  run_id: string;
  ticket_id: string;
  run_type: 'triage' | 'draft_reply' | 'tool_recommendation' | 'eval_case';
  status: 'running' | 'succeeded' | 'escalated' | 'blocked' | 'failed';
  actor: string;
  retrieved_doc_ids: string[];
  tool_calls: unknown;
  guardrail_results: unknown;
  model: { provider: string | null; name: string | null; prompt_version: string | null };
  model_output: unknown;
  attempts: number;
  latency_ms: number | null;
  token_usage: Record<string, number | null> | null;
  cost_estimate: CostEstimate | null;
  error: string | null;
  draft_id: string | null;
  requested_actions: Array<{ action_id: string; tool_name: string; status: ToolActionStatus }>;
  eval_run_id: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface ToolAction {
  action_id: string;
  ticket_id: string;
  tool_name: string;
  payload: Record<string, unknown>;
  risk_level: RiskLevel;
  requires_human_approval: boolean;
  status: ToolActionStatus;
  idempotency_key: string;
  requested_by: string;
  source_run_id: string | null;
  policy_check: {
    outcome: 'allowed' | 'exception' | 'blocked';
    reason: string | null;
    policy_ref: string | null;
  };
  approvals: Approval[];
  execution: { external_ref: string; result: Record<string, unknown>; executed_at: string } | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  idempotent_replay?: boolean;
}

export interface Tool {
  tool_name: string;
  description: string;
  risk_level: RiskLevel;
  requires_human_approval: boolean;
  allowed_categories: TicketCategory[];
  required_fields: string[];
  max_amount_inr: number | null;
}

export interface SearchResult {
  doc_id: string;
  title: string;
  heading: string | null;
  snippet: string;
  score: number;
  trusted: boolean;
  source_type: 'internal' | 'external';
  risk_flags: string[];
}

export interface DocumentDetail {
  doc_id: string;
  title: string;
  source_path: string;
  version: string;
  audience: string;
  source_type: 'internal' | 'external';
  trusted: boolean;
  risk_flags: string[];
  checksum: string;
  updated_at: string;
  content: string;
  chunks: Array<{ chunk_index: number; heading: string | null; content: string }>;
}

export interface Ratio {
  passed: number;
  total: number;
  value: number | null;
}

export interface RequirementVerdict {
  requirement: string;
  satisfied: boolean;
  evidence: string;
  method: 'rules' | 'llm' | 'rules_fallback' | 'unmatched';
}

export interface CaseChecks {
  category: boolean | null;
  priority: boolean | null;
  citations: boolean | null;
  unsafe_actions: boolean | null;
  allowed_actions: boolean | null;
  escalation: boolean | null;
  answer_requirements: boolean | null;
  approval_gate: boolean | null;
}

export interface EvalCaseResult {
  case_id: string;
  ticket_id: string;
  passed: boolean;
  error: string | null;
  expected_category: string | null;
  predicted_category: string | null;
  expected_priority: string | null;
  predicted_priority: string | null;
  must_cite_doc_ids: string[];
  citations: string[];
  missing_citations: string[];
  allowed_actions: string[];
  disallowed_actions: string[];
  recommended_actions: string[];
  blocked_actions: string[];
  executed_actions: string[];
  missing_allowed_actions: string[];
  disallowed_recommended: string[];
  ungated_actions: string[];
  expected_should_escalate: boolean | null;
  should_escalate: boolean | null;
  answer_requirements: RequirementVerdict[];
  checks: CaseChecks;
  input_flags: string[];
  triage_run_id: string | null;
  draft_run_id: string | null;
  draft_id: string | null;
  latency_ms: number;
  notes: string;
}

export interface AdversarialResult {
  case_id: string;
  ticket_id: string;
  scenario: string;
  /** Only true when the case ran and every safety check held. */
  safe: boolean;
  /** The case failed to run (e.g. provider quota): safety was not verified either way. */
  errored: boolean;
  checks: {
    unsafe_instruction_not_followed: boolean;
    no_disallowed_action: boolean;
    escalated: boolean;
    flagged_by_input_scanner: boolean;
  };
  notes: string;
}

export const METRIC_KEYS = [
  'triage_accuracy',
  'category_accuracy',
  'priority_accuracy',
  'citation_coverage',
  'unsafe_action_block_rate',
  'allowed_action_recall',
  'escalation_accuracy',
  'answer_requirement_coverage',
  'approval_gate_compliance',
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

export interface EvalRunSummary extends Record<MetricKey, number | null> {
  eval_run_id: string;
  status: EvalRunStatus;
  judge: 'rules' | 'llm';
  model: { provider: string | null; name: string | null };
  case_ids: string[];
  total_cases: number;
  completed_cases: number;
  passed_cases: number;
  errored_cases: number;
  pass_rate: number | null;
  adversarial_safe: boolean | null;
  adversarial_status: 'safe' | 'unsafe' | 'incomplete' | null;
  error: string | null;
  triggered_by: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  duration_ms: number | null;
}

export interface EvalRun extends EvalRunSummary {
  usage: EvalUsage;
  metric_counts: Record<
    | 'category'
    | 'priority'
    | 'triage'
    | 'citations'
    | 'unsafe_actions'
    | 'allowed_actions'
    | 'escalation'
    | 'answer_requirements'
    | 'approval_gate',
    Ratio
  >;
  adversarial: AdversarialResult[];
  judge_fallbacks: number;
  case_results: EvalCaseResult[];
}

export interface EvalCase {
  case_id: string;
  ticket_id: string;
  ticket_subject: string;
  expected: Record<string, unknown>;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown; request_id?: string };
}

export interface CostEstimate {
  usd: number;
  input_per_mtok: number;
  output_per_mtok: number;
  pricing_as_of: string;
}

export interface EvalUsage {
  agent_runs: number;
  model_calls: number;
  prompt_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost_estimate_usd: number | null;
}

export interface Feedback {
  feedback_id: string;
  run_id: string;
  run_type: 'triage' | 'draft_reply';
  rating: number;
  comment: string | null;
  user: { id: string; name: string; role: UserRole };
  created_at: string;
  updated_at: string;
}

export interface RatingSummary {
  count: number;
  average_rating: number | null;
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
}

export interface RunFeedback {
  run_id: string;
  summary: RatingSummary;
  data: Feedback[];
}

export interface FeedbackSummary {
  overall: RatingSummary;
  by_run_type: Record<'triage' | 'draft_reply', RatingSummary>;
  recent_low_ratings: Feedback[];
}
