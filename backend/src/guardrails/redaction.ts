/**
 * PII minimisation for text sent to the model. The original customer message stays stored
 * verbatim; only the copy embedded in prompts is redacted. KB-BILLING-001 forbids handling
 * full card numbers, CVV or OTP values.
 */

export interface RedactionResult {
  text: string;
  redactions: string[];
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number(digits[i]);
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

const CARD_CANDIDATE = /\b(?:\d[ -]?){12,18}\d\b/g;
const CVV = /\b(cvv|cvc|cvv2|security code)\s*[:#-]?\s*\d{3,4}\b/gi;
const OTP = /\b(otp|one[- ]time (password|code)|verification code)\s*[:#-]?\s*\d{4,8}\b/gi;

export function containsCardNumber(text: string): boolean {
  for (const match of text.matchAll(CARD_CANDIDATE)) {
    const digits = match[0].replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits)) return true;
  }
  return false;
}

export function redactSensitive(text: string): RedactionResult {
  const redactions = new Set<string>();

  let out = text.replace(CARD_CANDIDATE, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits)) {
      redactions.add('card_number');
      return '[REDACTED_CARD_NUMBER]';
    }
    return match;
  });
  out = out.replace(CVV, (_m, label: string) => {
    redactions.add('card_security_code');
    return `${label} [REDACTED]`;
  });
  out = out.replace(OTP, (_m, label: string) => {
    redactions.add('one_time_code');
    return `${label} [REDACTED]`;
  });

  return { text: out, redactions: [...redactions].sort() };
}
