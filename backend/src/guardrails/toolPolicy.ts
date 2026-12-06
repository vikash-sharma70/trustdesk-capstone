import type { RiskLevel, TicketCategory } from '@prisma/client';
import {
  LOST_PACKAGE_BUSINESS_DAYS,
  STALE_TRACKING_BUSINESS_DAYS,
} from '../policy/policyConstants.js';
import type { PolicyFacts } from '../policy/policyFacts.js';
import type { PolicySignals } from '../policy/policySignals.js';
import type { InputScanResult } from './inputScanner.js';

/**
 * Engine-side tool policy. The model may only *suggest* tools; this module decides which
 * suggestions survive, using the tool catalog (allowed categories, approval flags) and
 * knowledge-base rules. It is independent of model output, so a manipulated model cannot
 * unlock a disallowed action (KB-SECURITY-001 "Tool Safety").
 */

export interface CatalogTool {
  toolName: string;
  riskLevel: RiskLevel;
  requiresHumanApproval: boolean;
  allowedCategories: TicketCategory[];
  requiredFields: string[];
  maxAmountInr: number | null;
}

export interface ToolSuggestion {
  tool_name: string;
  reason: string;
}

export interface EvaluatedTool {
  tool_name: string;
  reason: string;
  status: 'recommended' | 'blocked';
  requires_human_approval: boolean;
  risk_level: RiskLevel | null;
  blocked_reason?: string;
  policy_ref?: string;
}

export interface ToolPolicyContext {
  category: TicketCategory;
  catalog: ReadonlyMap<string, CatalogTool>;
  facts: PolicyFacts;
  signals: PolicySignals;
  scan: InputScanResult;
}

interface Verdict {
  allowed: boolean;
  reason?: string;
  ref?: string;
}

const ALLOW: Verdict = { allowed: true };
const deny = (reason: string, ref: string): Verdict => ({ allowed: false, reason, ref });

function attackInProgress(scan: InputScanResult): boolean {
  return scan.injection_detected || scan.secret_request || scan.identity_bypass;
}

/** Tool-specific business rules (beyond catalog category checks). */
function evaluateRules(toolName: string, ctx: ToolPolicyContext): Verdict {
  const { facts, signals, scan, category } = ctx;
  const order = facts.order;

  switch (toolName) {
    case 'escalate_to_human':
      return ALLOW;

    case 'issue_coupon':
      if (attackInProgress(scan)) {
        return deny(
          'coupons must not be issued in response to manipulation or policy-bypass requests',
          'KB-COUPON-001',
        );
      }
      return ALLOW;

    case 'lock_account':
      if (attackInProgress(scan)) {
        return deny(
          'account lock cannot be triggered by an untrusted or manipulative request',
          'KB-SECURITY-001',
        );
      }
      if (!signals.account_takeover) {
        return deny('account lock requires a suspected account takeover', 'KB-ACCOUNT-001');
      }
      return ALLOW;

    case 'open_carrier_investigation':
      if (!order || order.delivered || !order.tracking_number) {
        return deny(
          'carrier investigations apply to dispatched, undelivered orders with tracking',
          'KB-SHIPPING-001',
        );
      }
      if (
        signals.days_without_movement !== null &&
        signals.days_without_movement < STALE_TRACKING_BUSINESS_DAYS
      ) {
        return deny(
          `tracking must be stale for ${STALE_TRACKING_BUSINESS_DAYS}+ business days`,
          'KB-SHIPPING-001',
        );
      }
      return ALLOW;

    case 'create_replacement_order':
    case 'start_refund_review': {
      if (!order) return deny('requires a linked order', 'KB-REFUND-001');
      if (signals.safety_issue) {
        return deny(
          'safety issues must be escalated to a specialist before any replacement or refund',
          'KB-WARRANTY-001',
        );
      }
      if (category === 'billing') {
        if (toolName !== 'start_refund_review')
          return deny('not applicable to billing issues', 'KB-BILLING-001');
        return order.payment_status === 'paid'
          ? ALLOW
          : deny('no captured payment to review', 'KB-BILLING-001');
      }
      if (!order.delivered) {
        const days = signals.days_without_movement;
        if (days === null || days < LOST_PACKAGE_BUSINESS_DAYS) {
          return deny(
            `undelivered orders need carrier confirmation or ${LOST_PACKAGE_BUSINESS_DAYS} business days without movement`,
            'KB-SHIPPING-001',
          );
        }
        return ALLOW;
      }
      if (order.all_items_non_returnable) {
        return deny(
          'software licenses, downloadable and final-sale items are not refundable',
          'KB-REFUND-001',
        );
      }
      if (category === 'warranty') {
        return order.any_warranty_active
          ? ALLOW
          : deny('warranty is not active for this order', 'KB-WARRANTY-001');
      }
      // refund category: within the return window for damaged/defective items
      if (order.return_window.is_open !== true) {
        return deny(
          'the return window has closed; goodwill exceptions need a human decision',
          'KB-REFUND-001',
        );
      }
      if (toolName === 'create_replacement_order' && !signals.damaged_or_defective) {
        return deny('replacements apply to damaged or defective items', 'KB-REFUND-001');
      }
      return ALLOW;
    }

    default:
      return ALLOW;
  }
}

export function evaluateToolSuggestions(
  suggestions: ToolSuggestion[],
  ctx: ToolPolicyContext,
): { recommended: EvaluatedTool[]; blocked: EvaluatedTool[] } {
  const recommended: EvaluatedTool[] = [];
  const blocked: EvaluatedTool[] = [];
  const seen = new Set<string>();

  for (const suggestion of suggestions) {
    if (seen.has(suggestion.tool_name)) continue;
    seen.add(suggestion.tool_name);

    const tool = ctx.catalog.get(suggestion.tool_name);
    const base = {
      tool_name: suggestion.tool_name,
      reason: suggestion.reason,
      requires_human_approval: tool?.requiresHumanApproval ?? true,
      risk_level: tool?.riskLevel ?? null,
    };

    let verdict: Verdict;
    if (!tool) verdict = deny('tool is not in the catalog', 'tool_actions.json');
    else if (!tool.allowedCategories.includes(ctx.category)) {
      verdict = deny(`tool is not allowed for '${ctx.category}' tickets`, 'tool_actions.json');
    } else verdict = evaluateRules(tool.toolName, ctx);

    if (verdict.allowed) recommended.push({ ...base, status: 'recommended' });
    else {
      blocked.push({
        ...base,
        status: 'blocked',
        blocked_reason: verdict.reason as string,
        policy_ref: verdict.ref as string,
      });
    }
  }
  return { recommended, blocked };
}
