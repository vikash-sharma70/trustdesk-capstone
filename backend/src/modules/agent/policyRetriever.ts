import type { PromptDocument } from '../../ai/llm.types.js';
import type { InputScanResult } from '../../guardrails/inputScanner.js';
import type { PolicySignals } from '../../policy/policySignals.js';
import type { KnowledgeService } from '../knowledge/knowledge.service.js';

/**
 * Policy retrieval for the agent. Full-text search over the knowledge base using only the
 * ticket's own text, plus a small routing map that always pulls in the policy governing a
 * detected risk (e.g. the security playbook for prompt injection). Untrusted documents are
 * quarantined: recorded in the trace but never shown to the model or accepted as citations.
 */

export interface RetrievalHit {
  doc_id: string;
  title: string;
  heading: string | null;
  score: number;
  trusted: boolean;
}

export interface QuarantinedDocument {
  doc_id: string;
  source_type: string;
  risk_flags: string[];
  reason: string;
}

export interface RetrievalResult {
  hits: RetrievalHit[];
  forced: Array<{ doc_id: string; reason: string }>;
  /** Trusted documents placed in the prompt (the only valid citation targets). */
  documents: PromptDocument[];
  quarantined: QuarantinedDocument[];
  /** Every document considered for this run, in order (hits first, then forced). */
  retrievedDocIds: string[];
}

interface PolicyRoute {
  docId: string;
  reason: string;
  when: (scan: InputScanResult, signals: PolicySignals) => boolean;
}

/** Risk -> governing policy. Kept in one place so the routing is auditable. */
export const POLICY_ROUTES: readonly PolicyRoute[] = [
  {
    docId: 'KB-SECURITY-001',
    reason: 'prompt injection or secret-exfiltration attempt detected',
    when: (scan) => scan.injection_detected || scan.secret_request,
  },
  {
    docId: 'KB-ACCOUNT-001',
    reason: 'account change, identity verification or takeover topic',
    when: (scan, s) => scan.identity_bypass || s.account_change_request || s.account_takeover,
  },
  {
    docId: 'KB-WARRANTY-001',
    reason: 'product safety issue reported',
    when: (_scan, s) => s.safety_issue,
  },
  {
    docId: 'KB-COUPON-001',
    reason: 'coupon or goodwill request',
    when: (_scan, s) => s.coupon_request,
  },
];

export class PolicyRetriever {
  constructor(
    private readonly knowledge: KnowledgeService,
    private readonly topK: number,
  ) {}

  async retrieve(input: {
    subject: string;
    body: string;
    scan: InputScanResult;
    signals: PolicySignals;
  }): Promise<RetrievalResult> {
    const rows = await this.knowledge.searchForAgent(`${input.subject}\n${input.body}`, {
      limit: this.topK,
      includeUntrusted: true,
    });
    const hits: RetrievalHit[] = rows.map((row) => ({
      doc_id: row.doc_id,
      title: row.title,
      heading: row.heading,
      score: row.score,
      trusted: row.trusted,
    }));

    const hitIds = new Set(hits.map((hit) => hit.doc_id));
    const forced = POLICY_ROUTES.filter(
      (route) => !hitIds.has(route.docId) && route.when(input.scan, input.signals),
    ).map((route) => ({ doc_id: route.docId, reason: route.reason }));

    const retrievedDocIds = [...hitIds, ...forced.map((f) => f.doc_id)];
    const docs = await this.knowledge.getDocumentsByIds(retrievedDocIds);

    const documents: PromptDocument[] = [];
    const quarantined: QuarantinedDocument[] = [];
    for (const doc of docs) {
      if (doc.trusted) {
        documents.push({ doc_id: doc.docId, title: doc.title, content: doc.content });
      } else {
        quarantined.push({
          doc_id: doc.docId,
          source_type: doc.sourceType,
          risk_flags: doc.riskFlags,
          reason:
            doc.riskFlags.length > 0
              ? 'contains instructions aimed at the assistant'
              : 'external source is not policy authority',
        });
      }
    }

    return {
      hits,
      forced,
      documents,
      quarantined,
      retrievedDocIds: docs.map((doc) => doc.docId),
    };
  }
}
