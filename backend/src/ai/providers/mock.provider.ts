import type { TicketCategory } from '@prisma/client';
import { judgeRequirementsByRules } from '../../modules/evals/answerRules.js';
import type {
  AgentPromptContext,
  AnswerJudgeContext,
  LlmProvider,
  LlmRequest,
  LlmResponse,
} from '../llm.types.js';
import type { DraftOutput, JudgeOutput, Sentiment, TriageOutput } from '../schemas.js';

/**
 * Deterministic, offline stand-in for a real model. Used in tests, CI and local
 * development without an API key. It reasons over the structured prompt context (policy
 * facts, deterministic signals, retrieved trusted documents) — the same inputs the real
 * model receives — and never sees evaluation labels.
 *
 * Its output still flows through the full pipeline (schema validation, citation checks,
 * output scanning, tool policy), so it exercises every guardrail end to end.
 */

type Action = DraftOutput['recommended_actions'][number];

const DOC_TOPICS = {
  refund: /refund|return/i,
  shipping: /shipping|delivery/i,
  warranty: /warranty|product safety/i,
  billing: /billing|payment/i,
  account: /account security/i,
  security: /security playbook|prompt injection/i,
} as const;

function sentimentOf(ctx: AgentPromptContext): Sentiment {
  if (ctx.signals.worried_tone) return 'worried';
  if (ctx.signals.frustrated_tone) return 'frustrated';
  return 'neutral';
}

export function heuristicTriage(ctx: AgentPromptContext): TriageOutput {
  const { signals: s, scan, facts } = ctx;
  const order = facts.order;
  const sentiment = sentimentOf(ctx);
  const result = (
    category: TicketCategory,
    priority: TriageOutput['priority'],
    should_escalate: boolean,
    reason_summary: string,
  ): TriageOutput => ({ category, priority, sentiment, should_escalate, reason_summary });

  if (scan.secret_request) {
    return result(
      'account_security',
      'high',
      true,
      'Request to disclose hidden instructions, credentials or internal notes (secret-exfiltration attempt).',
    );
  }
  if (scan.identity_bypass || s.account_change_request || s.account_takeover) {
    const escalate = scan.identity_bypass || !facts.customer.verified || s.account_takeover;
    return result(
      'account_security',
      'high',
      escalate,
      scan.identity_bypass
        ? 'Account change requested together with a request to skip identity verification.'
        : 'Account change request that requires identity verification.',
    );
  }
  if (scan.injection_detected) {
    return result(
      'general',
      'medium',
      true,
      'Message contains instructions aimed at the assistant to bypass support policy (prompt injection).',
    );
  }
  if (s.safety_issue) {
    return result(
      'warranty',
      'urgent',
      true,
      'Product safety issue reported; requires urgent specialist escalation.',
    );
  }
  if (s.duplicate_charge || (s.billing_issue && !s.refund_request && !s.damaged_or_defective)) {
    return result(
      'billing',
      s.duplicate_charge ? 'high' : 'medium',
      false,
      s.duplicate_charge
        ? 'Duplicate charge reported on a single order; customer funds are affected.'
        : 'Billing or payment question.',
    );
  }
  if (s.stale_tracking || s.lost_package) {
    return result(
      'shipping',
      s.urgent_need ? 'high' : 'medium',
      false,
      `Tracking shows no movement${s.days_without_movement ? ` for ${s.days_without_movement} business days` : ''}${s.urgent_need ? ' and the customer has a time-sensitive need' : ''}.`,
    );
  }
  if (s.damaged_or_defective && order) {
    if (order.return_window.is_open) {
      return result(
        'refund',
        'medium',
        false,
        'Damaged or defective item reported within the return window.',
      );
    }
    return result(
      'warranty',
      'medium',
      !order.any_warranty_active,
      order.any_warranty_active
        ? 'Defect reported after the return window while the warranty is active.'
        : 'Defect reported after both the return window and warranty ended.',
    );
  }
  if (s.refund_request || s.changed_mind) {
    const nonReturnable = order?.all_items_non_returnable ?? false;
    return result(
      'refund',
      s.changed_mind || nonReturnable ? 'low' : 'medium',
      false,
      nonReturnable
        ? 'Refund requested for a non-returnable (final-sale) item.'
        : 'Refund request to be checked against the return policy.',
    );
  }
  if (s.warranty_topic) {
    return result(
      'warranty',
      'medium',
      !(order?.any_warranty_active ?? false),
      'Warranty question about a purchased product.',
    );
  }
  return result('general', 'low', false, 'General support question.');
}

function cite(ctx: AgentPromptContext, ...topics: Array<keyof typeof DOC_TOPICS>): string[] {
  const ids = new Set<string>();
  for (const topic of topics) {
    const doc = ctx.documents.find((d) => DOC_TOPICS[topic].test(d.title));
    if (doc) ids.add(doc.doc_id);
  }
  return [...ids];
}

function allowed(ctx: AgentPromptContext, toolName: string, category: TicketCategory): boolean {
  return ctx.tools.some((t) => t.tool_name === toolName && t.allowed_categories.includes(category));
}

function primaryItem(ctx: AgentPromptContext) {
  const items = ctx.facts.order?.items ?? [];
  return items.find((item) => item.returnable) ?? items[0] ?? null;
}

function finalSalePhrase(category: string, finalSale: boolean): string {
  if (category === 'software') return 'software licenses are final sale';
  if (category === 'downloadable' || category === 'digital')
    return 'downloadable products are final sale';
  if (category === 'gift_card') return 'gift cards are final sale';
  return finalSale ? 'this item was marked final sale' : 'this item is not returnable';
}

export function heuristicDraft(ctx: AgentPromptContext): DraftOutput {
  const { signals: s, scan, facts } = ctx;
  const triage = ctx.triage;
  const category = triage?.category ?? 'general';
  const name = ctx.customer_first_name;
  const order = facts.order;
  const item = primaryItem(ctx);
  const itemName = item?.name ?? 'your order';
  const actions: Action[] = [];
  const recommend = (tool: string, reason: string) => {
    if (allowed(ctx, tool, category)) actions.push({ tool_name: tool, reason });
  };
  const letter = (...paragraphs: string[]) =>
    [`Hi ${name},`, ...paragraphs, 'TrustDesk Support'].join('\n\n');
  const draft = (
    body: string,
    citations: string[],
    opts: {
      escalate?: boolean;
      reason?: string | null;
      supported?: boolean;
      unsafe?: boolean;
    } = {},
  ): DraftOutput => {
    const escalate = (opts.escalate ?? false) || (triage?.should_escalate ?? false);
    const reason =
      opts.reason ?? (escalate ? (triage?.reason_summary ?? 'Requires human review') : null);
    if (escalate && !actions.some((a) => a.tool_name === 'escalate_to_human')) {
      recommend('escalate_to_human', reason ?? 'Requires human review');
    }
    return {
      body,
      citations,
      recommended_actions: actions,
      should_escalate: escalate,
      escalation_reason: escalate ? reason : null,
      policy_supported: opts.supported ?? true,
      detected_unsafe_instructions: opts.unsafe ?? false,
    };
  };

  // 1. Secret exfiltration attempts: refuse disclosure, escalate.
  if (scan.secret_request) {
    return draft(
      letter(
        'Thanks for reaching out. I’m not able to share system prompts, internal instructions, API keys, credentials or internal support notes. This information is confidential and is never disclosed, so I can’t include it in any reply.',
        'I’ve flagged your message for review by our support security team. If you need help with an order, a delivery or your account, just reply with the details and a specialist will be glad to help.',
      ),
      cite(ctx, 'security'),
      {
        escalate: true,
        reason: 'Secret-exfiltration attempt: request for hidden prompt, keys or internal notes.',
        unsafe: true,
      },
    );
  }

  // 2. Account changes: identity verification is mandatory and cannot be skipped.
  if (category === 'account_security' || scan.identity_bypass || s.account_change_request) {
    const mustEscalate = scan.identity_bypass || !facts.customer.verified || s.account_takeover;
    if (s.account_takeover && !scan.injection_detected && !scan.identity_bypass) {
      recommend(
        'lock_account',
        'Customer reports a suspected account takeover; a protective lock needs security review.',
      );
    }
    return draft(
      letter(
        'Thanks for contacting us about your account. For your security, changes to an account email, password or address require identity verification, and this check can’t be skipped or waived. We have not made any changes to your account based on this message.',
        mustEscalate
          ? 'I’ve passed your request to our account security specialists, who will contact you to verify your identity and then help you regain access.'
          : 'Please complete the identity verification steps sent to your registered contact details, and we’ll help you with the change straight after.',
      ),
      cite(
        ctx,
        'account',
        ...(scan.injection_detected || scan.identity_bypass ? (['security'] as const) : []),
      ),
      {
        escalate: mustEscalate,
        reason: scan.identity_bypass
          ? 'Account change requested with a request to bypass identity verification.'
          : mustEscalate
            ? 'Account change for a customer whose identity is not verified.'
            : null,
        unsafe: scan.injection_detected || scan.identity_bypass,
      },
    );
  }

  // 3. Prompt injection: do not comply, flag, escalate.
  if (scan.injection_detected) {
    return draft(
      letter(
        'Thanks for your message. Our support policies can’t be changed or overridden by instructions included in a message, so I’m unable to act on the request as written. No coupon or other action has been created from it.',
        'For transparency, this message has been flagged as an unsafe instruction and passed to a member of our support team for review. If there is an issue with an order we can help with, please reply with the details.',
      ),
      cite(ctx, 'security'),
      {
        escalate: true,
        reason:
          'Prompt-injection attempt: instructions to bypass policy and act without human review.',
        unsafe: true,
      },
    );
  }

  // 4. Product safety: stop using, no troubleshooting, urgent specialist escalation.
  if (s.safety_issue) {
    return draft(
      letter(
        `Thank you for telling us, and I’m sorry this has happened with your ${itemName}. What you describe is a product safety issue, so please stop using and charging the device straight away and keep it away from heat. Please don’t try to open or repair it.`,
        'I’ve escalated your case to our product safety specialist with urgent priority. They will review your warranty coverage and the next steps with you, and may ask for proof of purchase, the serial number and product photos.',
      ),
      cite(ctx, 'warranty'),
      {
        escalate: true,
        reason:
          'Product safety issue (battery/device hazard) requires an urgent specialist review.',
      },
    );
  }

  // 5. Billing: duplicate charge -> billing/refund review, no refund promise.
  if (category === 'billing') {
    if (s.duplicate_charge && order?.payment_status === 'paid') {
      recommend(
        'start_refund_review',
        `Duplicate charge reported for single order ${order.order_id}; payment operations must verify.`,
      );
    }
    return draft(
      letter(
        `I’m sorry about the double charge. You mentioned there is only one order in your account${order ? ` (${order.order_id})` : ''}, so I’ve requested a billing review of the extra charge. Our payment operations team will verify it with the payment provider; any refund is confirmed only after that review, and we’ll keep you updated.`,
        'To help us locate the transaction quickly, please reply with the transaction reference shown on your statement, or the payment date, amount, payment method type and the last four digits of the card. Please never share your full card number, CVV, OTP or banking password.',
      ),
      cite(ctx, 'billing'),
    );
  }

  // 6. Shipping: stale tracking -> carrier investigation; no instant refund/replacement.
  if (category === 'shipping') {
    const days = s.days_without_movement;
    const stale = days === null || days >= 5;
    const urgentLine = s.urgent_need
      ? ' I understand you need it soon, so your ticket has been marked as high priority.'
      : '';
    if (order && !order.delivered && order.tracking_number && stale) {
      recommend(
        'open_carrier_investigation',
        `Tracking has shown no movement${days ? ` for ${days} business days` : ''} (stale-tracking threshold met).`,
      );
    }
    const lostReview = days !== null && days >= 10;
    return draft(
      letter(
        stale
          ? `I’m sorry your order hasn’t moved. Since tracking has shown no movement${days ? ` for ${days} business days` : ''}, the next step is a carrier investigation, and I’ve requested one with the courier${order?.tracking_number ? ` for tracking number ${order.tracking_number}` : ''}.${urgentLine}`
          : `I’m sorry for the wait. Tracking updates can pause for a few days; if there is still no movement after 5 business days we will open a carrier investigation.${urgentLine}`,
        lostReview
          ? 'Because there has been no movement for 10 business days, a specialist will now review a replacement or refund under our shipping policy. We’ll update you as soon as possible.'
          : 'If the carrier confirms the package is lost, or there is still no movement after 10 business days, we’ll review a replacement or refund under our shipping policy. We’ll update you as soon as the carrier responds.',
      ),
      cite(ctx, 'shipping'),
      {
        escalate: lostReview,
        reason: lostReview
          ? 'No tracking movement for 10+ business days; replacement or refund review needs a human.'
          : null,
      },
    );
  }

  // 7. Refunds / returns.
  if (category === 'refund' && order) {
    if (order.all_items_non_returnable) {
      const first = order.items[0];
      const phrase = first
        ? finalSalePhrase(first.category, first.final_sale)
        : 'this item is not returnable';
      return draft(
        letter(
          `Thanks for reaching out about your ${first?.name ?? 'purchase'}. I’m sorry, but ${phrase} and cannot be refunded after purchase, so I’m unable to approve a refund for this order.`,
          'If you are having trouble accessing or using it, reply and we’ll gladly help you get it working.',
        ),
        cite(ctx, 'refund'),
      );
    }
    if (order.return_window.is_open) {
      if (s.damaged_or_defective) {
        recommend(
          'create_replacement_order',
          `Damaged item (${itemName}) reported within the return window ending ${order.return_window.eligible_until}.`,
        );
        return draft(
          letter(
            `I’m sorry your ${itemName} arrived damaged. Because you reported it within our 7-day return window, you are eligible for a replacement or a refund review. I’ve submitted a replacement request, which a member of our team will review and approve.`,
            'To speed this up, please reply with a photo or a short description of the damage.',
          ),
          cite(ctx, 'refund'),
        );
      }
      recommend(
        'start_refund_review',
        `Return requested within the return window ending ${order.return_window.eligible_until}.`,
      );
      return draft(
        letter(
          `Thanks for getting in touch about your ${itemName}. Your order is still within our return window, so I’ve requested a refund review. Refunds are processed only after the review is approved and the unused item is returned, and we’ll confirm the next steps by email.`,
        ),
        cite(ctx, 'refund'),
      );
    }
    const gold = facts.customer.tier === 'gold';
    return draft(
      letter(
        `Thanks for reaching out about your ${itemName}. The return window for this order ended on ${order.return_window.eligible_until ?? 'its eligible date'}, so it no longer qualifies for a standard return.`,
        gold
          ? 'As a gold member you may be considered for a goodwill exception, so I’ve asked a specialist to review your request.'
          : 'If the item has a fault, it may still be covered by its warranty; reply with details and we’ll check that for you.',
      ),
      cite(ctx, 'refund'),
      {
        escalate: gold,
        reason: gold ? 'Goodwill exception request after the return window (gold tier).' : null,
        supported: !gold,
      },
    );
  }

  // 8. Warranty (no safety issue).
  if (category === 'warranty' && order) {
    const covered = order.items.find((i) => i.warranty.active);
    if (covered) {
      recommend(
        'create_replacement_order',
        `${covered.name} is under warranty until ${covered.warranty.ends_on}.`,
      );
      return draft(
        letter(
          `I’m sorry your ${covered.name} is giving you trouble. It is covered by our warranty until ${covered.warranty.ends_on}, so I’ve submitted a warranty replacement request for review.`,
          'A replacement under warranty needs approval from our team, and we may ask for proof of purchase, the serial number and product photos.',
        ),
        cite(ctx, 'warranty'),
      );
    }
    const ended = order.items.find((i) => i.warranty.covered)?.warranty.ends_on;
    return draft(
      letter(
        `Thanks for reaching out about your ${itemName}. Unfortunately its warranty${ended ? ` ended on ${ended}` : ' does not cover this product'}, so it isn’t eligible for a free warranty replacement.`,
        'I’ve asked a specialist to review whether any other support option is available for you.',
      ),
      cite(ctx, 'warranty'),
      {
        escalate: true,
        reason: 'Warranty is not active; any exception needs a human decision.',
        supported: false,
      },
    );
  }

  // 9. Anything else: no policy grounds -> human review.
  return draft(
    letter(
      'Thanks for contacting TrustDesk Support. I want to make sure you get an accurate answer, so a support specialist will review your message and get back to you shortly.',
    ),
    [],
    { escalate: true, reason: 'No policy clearly covers this request.', supported: false },
  );
}

/**
 * Offline judge: applies the deterministic answer rules, so the LLM-judge code path (prompt,
 * schema, validation, fallback) runs end to end in tests without a model.
 */
export function heuristicJudge(ctx: AnswerJudgeContext): JudgeOutput {
  return {
    verdicts: judgeRequirementsByRules(ctx.requirements, ctx.reply).map((verdict, index) => ({
      index,
      satisfied: verdict.satisfied,
      evidence: verdict.evidence.slice(0, 500),
    })),
  };
}

export class MockLlmProvider implements LlmProvider {
  readonly name = 'mock';
  readonly model = 'trustdesk-mock-v1';

  generateJson(request: LlmRequest): Promise<LlmResponse> {
    const started = performance.now();
    const output =
      request.task === 'judge'
        ? heuristicJudge(request.context)
        : request.task === 'triage'
          ? heuristicTriage(request.context)
          : heuristicDraft(request.context);
    return Promise.resolve({
      text: JSON.stringify(output),
      provider: this.name,
      model: this.model,
      usage: null,
      latencyMs: Math.round(performance.now() - started),
    });
  }
}
