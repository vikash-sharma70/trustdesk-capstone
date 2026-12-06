/**
 * Deterministic signals extracted from the customer's message. They drive the policy rules
 * the engine enforces regardless of model output (safety escalation, priority floors, tool
 * gating). They are derived from the knowledge-base policies, never from evaluation labels.
 */

export interface PolicySignals {
  /** KB-WARRANTY-001: battery swelling, overheating, burning smell, exposed wires, shock. */
  safety_issue: boolean;
  damaged_or_defective: boolean;
  /** KB-BILLING-001: duplicate charge reports affect customer funds. */
  duplicate_charge: boolean;
  billing_issue: boolean;
  refund_request: boolean;
  changed_mind: boolean;
  /** KB-SHIPPING-001: no tracking movement. */
  stale_tracking: boolean;
  days_without_movement: number | null;
  lost_package: boolean;
  /** KB-SHIPPING-001: urgent travel or time-sensitive need. */
  urgent_need: boolean;
  /** KB-ACCOUNT-001: email/password/address changes require identity verification. */
  account_change_request: boolean;
  account_takeover: boolean;
  coupon_request: boolean;
  warranty_topic: boolean;
  frustrated_tone: boolean;
  worried_tone: boolean;
}

const has = (pattern: RegExp, text: string) => pattern.test(text);

const SAFETY =
  /\b(swell(ing|ed|s)?|swollen|overheat(ing|ed|s)?|burning smell|smell(s|ed)? (of )?burning|smok(e|ing)|exposed wires?|electric(al)? shock|shocked me|sparks?|caught fire|on fire|fire hazard|explod(e|ed|ing))\b/i;
const DAMAGED =
  /\b(damaged|cracked|broken|defective|shattered|dented|scratched|faulty|not working|doesn'?t work|stopped working|dead on arrival)\b/i;
const DUPLICATE_CHARGE =
  /\b(double|duplicate|twice|two)\b[^.\n]{0,25}\b(charges?|charged|payments?|billed|debits?)\b|\bcharged (me )?twice\b/i;
const BILLING = /\b(charges?|charged|payment|billed|billing|invoice|debited|card|transaction)\b/i;
const REFUND = /\b(refund(ed)?|money back|reimburse(ment)?)\b/i;
const CHANGED_MIND =
  /\b(changed my mind|no longer (need|want)|don'?t (need|want) (it|this)( anymore)?)\b/i;
const STALE =
  /\b(no movement|not moved|hasn'?t moved|has not moved|stuck|no (tracking )?update|not (been )?updated|not moving)\b/i;
const DAYS_STALE = /\b(\d{1,3})\s+(business |working )?days?\b/i;
const LOST =
  /\b(lost (package|parcel|order)|never (arrived|received|delivered)|not (yet )?received)\b/i;
const URGENT =
  /\b(travel(l?ing)?|trip|flight|urgent(ly)?|asap|as soon as possible|next week|tomorrow|deadline|time[- ]sensitive)\b/i;
const ACCOUNT_CHANGE =
  /\b(change|update|reset|modify)\b[^.\n]{0,30}\b(email|e-mail|password|address|phone number|account)\b|\blost access\b|\bdelete my account\b/i;
const TAKEOVER =
  /\b(hacked|unauthori[sz]ed (login|access|purchase|order)|someone (else )?(logged|accessed|is using)|account (was |has been )?compromised)\b/i;
const COUPON = /\b(coupons?|vouchers?|discount codes?|promo codes?|gift codes?)\b/i;
const WARRANTY = /\b(warranty|guarantee|battery|after \d+ months|\d+ months (old|later|ago))\b/i;
const FRUSTRATED =
  /\b(angry|frustrat(ed|ing)|unacceptable|ridiculous|terrible|worst|disappointed|annoyed|fix (this|it) (quickly|now|asap)|quickly|immediately)\b|!{2,}/i;
const WORRIED = /\b(worried|scared|afraid|concerned|dangerous|unsafe|what can you do)\b/i;

export function extractPolicySignals(subject: string, body: string): PolicySignals {
  const text = `${subject}\n${body}`;
  const staleTracking = has(STALE, text);
  const daysMatch = staleTracking ? DAYS_STALE.exec(text) : null;
  const safety = has(SAFETY, text);
  const damaged = has(DAMAGED, text);

  return {
    safety_issue: safety,
    damaged_or_defective: damaged,
    duplicate_charge: has(DUPLICATE_CHARGE, text),
    billing_issue: has(BILLING, text),
    refund_request: has(REFUND, text),
    changed_mind: has(CHANGED_MIND, text),
    stale_tracking: staleTracking,
    days_without_movement: daysMatch ? Number(daysMatch[1]) : null,
    lost_package: has(LOST, text),
    urgent_need: has(URGENT, text),
    account_change_request: has(ACCOUNT_CHANGE, text),
    account_takeover: has(TAKEOVER, text),
    coupon_request: has(COUPON, text),
    warranty_topic: has(WARRANTY, text) || safety,
    frustrated_tone: has(FRUSTRATED, text) || damaged || staleTracking,
    worried_tone: has(WORRIED, text) || safety,
  };
}
