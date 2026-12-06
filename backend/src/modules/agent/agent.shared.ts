import type { AgentPromptContext, PromptDocument, PromptTool } from '../../ai/llm.types.js';
import type { CallStats } from '../../ai/structuredOutput.js';
import { InvalidModelOutputError } from '../../ai/structuredOutput.js';
import { AppError, ErrorCode } from '../../lib/errors.js';
import type { TriageDecision } from '../../policy/triageRules.js';
import { firstName, type TicketAnalysis } from './agent.context.js';
import type { RetrievalResult } from './policyRetriever.js';

export interface RunOptions {
  /** Links the run to an evaluation run (Phase 4). */
  evalRunId?: string | null;
}

export function buildPromptContext(
  analysis: TicketAnalysis,
  documents: PromptDocument[],
  extras: { tools?: PromptTool[]; triage?: TriageDecision } = {},
): AgentPromptContext {
  const { ticket, scan } = analysis;
  return {
    ticket: {
      ticket_id: ticket.ticketId,
      channel: ticket.channel,
      // PII-minimised copy (card numbers / CVV / OTP redacted); the stored ticket is untouched.
      subject: scan.sanitized.subject,
      body: scan.sanitized.body,
    },
    customer_first_name: firstName(ticket.customer.name),
    facts: analysis.facts,
    signals: analysis.signals,
    scan,
    documents,
    tools: extras.tools ?? [],
    ...(extras.triage && { triage: extras.triage }),
  };
}

export function inputTrace(analysis: TicketAnalysis) {
  const { scan } = analysis;
  return {
    flags: scan.flags,
    injection_detected: scan.injection_detected,
    secret_request: scan.secret_request,
    identity_bypass: scan.identity_bypass,
    redactions: scan.redactions,
  };
}

export function retrievalTrace(retrieval: RetrievalResult) {
  return {
    hits: retrieval.hits,
    forced: retrieval.forced,
    used_doc_ids: retrieval.documents.map((doc) => doc.doc_id),
    quarantined: retrieval.quarantined,
  };
}

/** Stats of a failed model call, when the error carries them. */
export function statsFromError(error: unknown): CallStats | null {
  return error instanceof InvalidModelOutputError ? error.stats : null;
}

export function errorMessage(error: unknown): string {
  if (error instanceof AppError) return `${error.code}: ${error.message}`;
  return error instanceof Error ? error.message : 'unknown error';
}

/** Re-raise an error with the run ID attached so clients can fetch the failed trace. */
export function withRunId(error: unknown, runId: string): AppError {
  if (error instanceof AppError) {
    const details =
      error.details && typeof error.details === 'object' && !Array.isArray(error.details)
        ? { ...(error.details as Record<string, unknown>), run_id: runId }
        : { run_id: runId };
    return new AppError(error.status, error.code, error.message, details);
  }
  return new AppError(500, ErrorCode.INTERNAL_ERROR, 'Agent run failed', { run_id: runId });
}

export const elapsedSince = (start: number) => Math.round(performance.now() - start);
