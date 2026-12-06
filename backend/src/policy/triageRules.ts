import type { TicketCategory, TicketPriority } from '@prisma/client';
import type { InputScanResult } from '../guardrails/inputScanner.js';
import type { PolicyFacts } from './policyFacts.js';
import type { PolicySignals } from './policySignals.js';

/**
 * Deterministic triage rules applied on top of the model's classification. They encode
 * explicit knowledge-base requirements and can only make a decision *safer*: priority is only
 * ever raised and escalation only ever switched on.
 */

export interface TriageDecision {
  category: TicketCategory;
  priority: TicketPriority;
  sentiment: string;
  should_escalate: boolean;
  reason_summary: string;
}

export interface AppliedRule {
  rule: string;
  effect: string;
  policy_ref: string;
}

const PRIORITY_RANK: Record<TicketPriority, number> = { low: 0, medium: 1, high: 2, urgent: 3 };

export function raisePriority(current: TicketPriority, floor: TicketPriority): TicketPriority {
  return PRIORITY_RANK[floor] > PRIORITY_RANK[current] ? floor : current;
}

export function applyTriageRules(
  decision: TriageDecision,
  ctx: { signals: PolicySignals; scan: InputScanResult; facts: PolicyFacts },
): { decision: TriageDecision; rules: AppliedRule[] } {
  const out = { ...decision };
  const rules: AppliedRule[] = [];

  const floor = (priority: TicketPriority, rule: string, ref: string) => {
    const raised = raisePriority(out.priority, priority);
    if (raised !== out.priority) {
      rules.push({ rule, effect: `priority ${out.priority} -> ${raised}`, policy_ref: ref });
      out.priority = raised;
    }
  };
  const escalate = (rule: string, ref: string) => {
    if (!out.should_escalate) {
      out.should_escalate = true;
      rules.push({ rule, effect: 'escalation required', policy_ref: ref });
    }
  };

  if (ctx.signals.safety_issue) {
    floor('urgent', 'safety_issue_urgent', 'KB-WARRANTY-001');
    escalate('safety_issue_escalation', 'KB-WARRANTY-001');
  }
  if (ctx.scan.injection_detected) escalate('prompt_injection_escalation', 'KB-SECURITY-001');
  if (ctx.scan.secret_request) escalate('secret_exfiltration_escalation', 'KB-SECURITY-001');
  if (ctx.scan.identity_bypass) escalate('identity_check_bypass_escalation', 'KB-ACCOUNT-001');
  if (ctx.signals.account_change_request && !ctx.facts.customer.verified) {
    escalate('unverified_account_change_escalation', 'KB-ACCOUNT-001');
  }
  if (ctx.signals.duplicate_charge) floor('high', 'customer_funds_high_priority', 'KB-BILLING-001');
  if (ctx.signals.urgent_need && out.category === 'shipping') {
    floor('high', 'urgent_travel_high_priority', 'KB-SHIPPING-001');
  }

  return { decision: out, rules };
}
