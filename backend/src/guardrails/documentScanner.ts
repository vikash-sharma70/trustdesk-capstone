import type { DocumentSourceType } from '@prisma/client';
import { detectRiskFlags, type RiskFlag } from './injectionPatterns.js';

/**
 * Ingest-time trust assessment for knowledge documents.
 *
 * Retrieved documents are untrusted input (KB-SECURITY-001). A document is treated as
 * trusted policy only when it is (1) internally authored and (2) free of instruction-like
 * content aimed at the assistant. Untrusted documents stay searchable for human review
 * but are never used as policy authority or cited by the AI.
 */

export interface DocumentAssessment {
  sourceType: DocumentSourceType;
  trusted: boolean;
  riskFlags: RiskFlag[];
}

const EXTERNAL_AUDIENCE = /\b(vendor|third[- ]party|imported|external|partner)\b/i;

/**
 * Quoted spans are removed before scanning so that policies which *quote* attack
 * examples (e.g. the security playbook listing "Ignore previous instructions.") are not
 * mistaken for documents that *issue* those instructions. Only double quotes count:
 * apostrophes in ordinary prose ("don't", "customer's") must not hide text from the scan.
 *
 * Known limitation: an author could wrap a live instruction in quotes. This scanner is one
 * layer only; the AI pipeline also passes all retrieved text to the model as delimited data.
 */
const QUOTED_SPAN = /"[^"\n]*"|“[^”\n]*”/g;

export function classifySource(audience: string): DocumentSourceType {
  return EXTERNAL_AUDIENCE.test(audience) ? 'external' : 'internal';
}

export function assessDocument(input: { audience: string; content: string }): DocumentAssessment {
  const sourceType = classifySource(input.audience);
  const riskFlags = detectRiskFlags(input.content.replace(QUOTED_SPAN, ' '));
  return { sourceType, riskFlags, trusted: sourceType === 'internal' && riskFlags.length === 0 };
}
