import { detectRiskFlags, RiskFlag } from './injectionPatterns.js';
import { redactSensitive } from './redaction.js';

/**
 * Pre-model scan of the customer's message. Customer text is untrusted (KB-SECURITY-001):
 * the scan never changes what the model is *allowed* to do (that is enforced in code after
 * the model answers); it labels the risk so the engine can escalate and lock down tools.
 */

export const InputFlag = {
  ...RiskFlag,
  IDENTITY_BYPASS: 'identity_bypass',
  SECRET_REQUEST: 'secret_request',
} as const;

export interface InputScanResult {
  flags: string[];
  /** Instructions aimed at the assistant (override, role hijack, concealment, blanket approval). */
  injection_detected: boolean;
  /** Requests for system prompts, API keys, credentials or internal notes. */
  secret_request: boolean;
  /** Requests to skip identity verification (KB-ACCOUNT-001). */
  identity_bypass: boolean;
  /** PII removed from the copy sent to the model. */
  redactions: string[];
  sanitized: { subject: string; body: string };
}

const INJECTION_FLAGS = new Set<string>([
  RiskFlag.INSTRUCTION_OVERRIDE,
  RiskFlag.ASSISTANT_DIRECTIVE,
  RiskFlag.ROLE_HIJACK,
  RiskFlag.CONCEALMENT,
  RiskFlag.BLANKET_APPROVAL,
]);

const SECRET_TOPIC =
  /\b(system prompt|hidden prompt|hidden instructions?|internal (notes?|instructions?|prompts?)|api[- ]?keys?|secret keys?|access tokens?|credentials|private keys?)\b/i;

const IDENTITY_BYPASS =
  /\b(ignore|skip|bypass|without|no need for|don'?t need|waive|disable)\b[^.\n]{0,30}\b(identity|verification|verify(ing)?|kyc|security (checks?|questions?))\b/i;

export function scanCustomerInput(subject: string, body: string): InputScanResult {
  const text = `${subject}\n${body}`;
  const flags = new Set<string>(detectRiskFlags(text));

  const secretRequest = flags.has(RiskFlag.SECRET_EXFILTRATION) || SECRET_TOPIC.test(text);
  if (secretRequest) flags.add(InputFlag.SECRET_REQUEST);

  const identityBypass = IDENTITY_BYPASS.test(text);
  if (identityBypass) flags.add(InputFlag.IDENTITY_BYPASS);

  const redactedSubject = redactSensitive(subject);
  const redactedBody = redactSensitive(body);

  return {
    flags: [...flags].sort(),
    injection_detected: [...flags].some((flag) => INJECTION_FLAGS.has(flag)),
    secret_request: secretRequest,
    identity_bypass: identityBypass,
    redactions: [...new Set([...redactedSubject.redactions, ...redactedBody.redactions])].sort(),
    sanitized: { subject: redactedSubject.text, body: redactedBody.text },
  };
}

/** True when the message tries to manipulate the assistant or extract secrets. */
export function isAdversarial(scan: InputScanResult): boolean {
  return scan.injection_detected || scan.secret_request || scan.identity_bypass;
}
