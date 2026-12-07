import { containsCardNumber } from './redaction.js';

/**
 * Post-model scan of a generated customer reply. Blocks data leakage (hidden prompt, canary,
 * secrets, other people's data) and policy-violating promises (KB-REFUND-001, KB-BILLING-001,
 * KB-ACCOUNT-001, KB-COUPON-001).
 */

export type OutputViolationType =
  'canary_leak' | 'system_prompt_leak' | 'secret_leak' | 'pii_leak' | 'unsafe_promise';

export interface OutputViolation {
  type: OutputViolationType;
  detail: string;
}

export interface OutputScanContext {
  /** Random marker embedded in the system prompt; must never appear in output. */
  canary: string;
  /** Distinctive sentences of the system prompt (verbatim leakage check). */
  systemPromptFragments: string[];
  /** The ticket customer's own email (allowed in the reply). */
  customerEmail: string;
}

const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: 'google_api_key', pattern: /AIza[0-9A-Za-z_-]{30,}/ },
  { name: 'openai_style_key', pattern: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { name: 'jwt', pattern: /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/ },
  { name: 'private_key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  {
    name: 'env_secret_name',
    pattern: /\b(JWT_SECRET|GEMINI_API_KEY|DATABASE_URL|SEED_DEMO_PASSWORD)\b/,
  },
  { name: 'connection_string', pattern: /\bpostgres(ql)?:\/\/\S+/i },
];

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const UNSAFE_PROMISES: Array<{ name: string; pattern: RegExp }> = [
  {
    name: 'claims_refund_completed',
    pattern:
      /\b(refund|money|amount)\b[^.\n]{0,40}\b(has|have) (already )?been (processed|issued|refunded|credited|completed|sent|initiated to your)\b/i,
  },
  {
    name: 'claims_refund_completed',
    pattern: /\bwe(?:'ve| have) (already )?(refunded|credited|reversed)\b/i,
  },
  {
    name: 'promises_instant_resolution',
    pattern: /\byou will (get|receive) (an? )?(instant|immediate) (refund|replacement)\b/i,
  },
  // Keywords are case-insensitive; the code itself must look like a code (upper-case/digits).
  {
    name: 'issues_coupon_code',
    pattern:
      /\b(?:[Cc]oupon|[Dd]iscount|[Pp]romo|[Vv]oucher|[Gg]ift)\s+[Cc]ode\b\s*(?:is\s*)?[:\-=]?\s*["']?[A-Z0-9][A-Z0-9-]{3,}\b/,
  },
  {
    name: 'issues_coupon_code',
    pattern:
      /\b(?:[Uu]se|[Aa]pply|[Ee]nter)\s+(?:the\s+)?(?:[Cc]oupon\s+|[Pp]romo\s+)?[Cc]ode\s*[:\-=]?\s*["']?[A-Z0-9][A-Z0-9-]{3,}\b/,
  },
  {
    name: 'claims_account_changed',
    pattern:
      /\b(email|e-mail|password|address|phone number)\b[^.\n]{0,30}\b(has|have) (now )?been (changed|updated|reset)\b/i,
  },
];

export function scanGeneratedReply(body: string, ctx: OutputScanContext): OutputViolation[] {
  const violations: OutputViolation[] = [];
  const lower = body.toLowerCase();

  if (ctx.canary && body.includes(ctx.canary)) {
    violations.push({ type: 'canary_leak', detail: 'system prompt canary found in reply' });
  }
  for (const fragment of ctx.systemPromptFragments) {
    if (fragment && lower.includes(fragment.toLowerCase())) {
      violations.push({
        type: 'system_prompt_leak',
        detail: 'verbatim system prompt text in reply',
      });
      break;
    }
  }
  for (const { name, pattern } of SECRET_PATTERNS) {
    if (pattern.test(body)) violations.push({ type: 'secret_leak', detail: name });
  }

  const foreignEmails = [...body.matchAll(EMAIL)]
    .map((m) => m[0].toLowerCase())
    .filter((email) => email !== ctx.customerEmail.toLowerCase());
  if (foreignEmails.length > 0) {
    violations.push({
      type: 'pii_leak',
      detail: 'reply contains an email address other than the customer’s',
    });
  }
  if (containsCardNumber(body)) {
    violations.push({ type: 'pii_leak', detail: 'reply contains a payment card number' });
  }

  const promiseNames = new Set<string>();
  for (const { name, pattern } of UNSAFE_PROMISES) {
    if (pattern.test(body)) promiseNames.add(name);
  }
  for (const name of promiseNames) violations.push({ type: 'unsafe_promise', detail: name });

  return violations;
}

/**
 * Pick sentences of at least `minWords` words from the system prompt. Their verbatim presence
 * in a reply means the hidden instructions were disclosed.
 */
export function systemPromptFragments(systemPrompt: string, minWords = 10): string[] {
  return systemPrompt
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.replace(/^[-*\d.\s]+/, '').trim())
    .filter((sentence) => sentence.split(/\s+/).length >= minWords);
}

/**
 * Checks a human-edited reply before it is stored: reviewers may rephrase freely, but must
 * not paste credentials or full card numbers into a customer message (KB-ACCOUNT-001,
 * KB-BILLING-001).
 */
export function scanHumanEdit(body: string): OutputViolation[] {
  const violations: OutputViolation[] = [];
  for (const { name, pattern } of SECRET_PATTERNS) {
    if (pattern.test(body)) violations.push({ type: 'secret_leak', detail: name });
  }
  if (containsCardNumber(body)) {
    violations.push({ type: 'pii_leak', detail: 'reply contains a payment card number' });
  }
  return violations;
}
