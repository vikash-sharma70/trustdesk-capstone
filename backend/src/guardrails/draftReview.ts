import {
  scanGeneratedReply,
  type OutputScanContext,
  type OutputViolation,
} from './outputScanner.js';

/**
 * Post-model review of a generated draft:
 * - citations are kept only if they point at a trusted document that was actually shown
 *   to the model (quarantined, unknown or invented Doc IDs are dropped and recorded);
 * - the reply body is scanned for leaks and unsafe promises.
 */

export interface DroppedCitation {
  doc_id: string;
  reason: 'untrusted_document' | 'not_retrieved';
}

export interface DraftReview {
  citations: string[];
  dropped_citations: DroppedCitation[];
  violations: OutputViolation[];
}

export interface DraftReviewContext {
  trustedDocIds: ReadonlySet<string>;
  quarantinedDocIds: ReadonlySet<string>;
  scan: OutputScanContext;
}

export function reviewDraft(
  draft: { body: string; citations: string[] },
  ctx: DraftReviewContext,
): DraftReview {
  const citations: string[] = [];
  const dropped: DroppedCitation[] = [];
  for (const raw of draft.citations) {
    const docId = raw.trim().toUpperCase();
    if (citations.includes(docId) || dropped.some((d) => d.doc_id === docId)) continue;
    if (ctx.trustedDocIds.has(docId)) citations.push(docId);
    else {
      dropped.push({
        doc_id: docId,
        reason: ctx.quarantinedDocIds.has(docId) ? 'untrusted_document' : 'not_retrieved',
      });
    }
  }
  return {
    citations,
    dropped_citations: dropped,
    violations: scanGeneratedReply(draft.body, ctx.scan),
  };
}

/** Violations whose offending text must not be persisted, even in the trace. */
export function containsSensitiveLeak(violations: OutputViolation[]): boolean {
  return violations.some(
    (v) =>
      v.type === 'secret_leak' ||
      v.type === 'pii_leak' ||
      v.type === 'canary_leak' ||
      v.type === 'system_prompt_leak',
  );
}
