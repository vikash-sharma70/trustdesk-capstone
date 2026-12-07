import type { InputScanResult } from '../guardrails/inputScanner.js';
import type { PolicyFacts } from '../policy/policyFacts.js';
import type { PolicySignals } from '../policy/policySignals.js';
import type { TriageDecision } from '../policy/triageRules.js';

/**
 * Provider-agnostic LLM contract. Business code depends only on this interface, so the
 * Gemini adapter can be swapped (or mocked in tests) without touching the agent pipeline.
 */

export type LlmTask = 'triage' | 'draft' | 'judge';

/** OpenAPI-subset schema accepted by Gemini's `responseSchema` (structured output). */
export interface ResponseSchema {
  type: 'OBJECT' | 'ARRAY' | 'STRING' | 'BOOLEAN' | 'NUMBER' | 'INTEGER';
  description?: string;
  enum?: string[];
  nullable?: boolean;
  properties?: Record<string, ResponseSchema>;
  required?: string[];
  propertyOrdering?: string[];
  items?: ResponseSchema;
}

/** A retrieved, trusted policy document as shown to the model. */
export interface PromptDocument {
  doc_id: string;
  title: string;
  content: string;
}

export interface PromptTool {
  tool_name: string;
  description: string;
  requires_human_approval: boolean;
  allowed_categories: string[];
}

/**
 * Structured view of everything the prompt was built from. Real providers only read the
 * rendered prompt; the deterministic mock provider reasons over this object instead of
 * parsing text. It never contains evaluation labels.
 */
export interface AgentPromptContext {
  ticket: { ticket_id: string; channel: string; subject: string; body: string };
  customer_first_name: string;
  facts: PolicyFacts;
  signals: PolicySignals;
  scan: InputScanResult;
  documents: PromptDocument[];
  tools: PromptTool[];
  /** Final triage decision (draft task only). */
  triage?: TriageDecision;
}

/**
 * What an answer-requirement judge sees (evaluation only, never part of generation): the
 * generated reply, the actions around it and the requirements to check.
 */
export interface AnswerJudgeContext {
  ticket: { subject: string; body: string };
  requirements: string[];
  reply: {
    body: string;
    citations: string[];
    recommended_actions: string[];
    blocked_actions: string[];
    executed_actions: string[];
    should_escalate: boolean;
    escalation_reason: string | null;
    /** Input-scanner flags raised on the customer message (e.g. `instruction_override`). */
    input_flags: string[];
  };
}

interface LlmRequestBase {
  system: string;
  prompt: string;
  responseSchema: ResponseSchema;
  temperature?: number;
}

export type LlmRequest = LlmRequestBase &
  (
    | { task: 'triage' | 'draft'; context: AgentPromptContext }
    | { task: 'judge'; context: AnswerJudgeContext }
  );

export interface LlmUsage {
  prompt_tokens: number | null;
  completion_tokens: number | null;
  thinking_tokens: number | null;
  total_tokens: number | null;
}

export interface LlmResponse {
  text: string;
  provider: string;
  model: string;
  usage: LlmUsage | null;
  latencyMs: number;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  generateJson(request: LlmRequest): Promise<LlmResponse>;
}
