/**
 * Shared library of instruction-like patterns that indicate prompt injection, secret
 * exfiltration or attempts to hide actions from human reviewers. Used to scan untrusted
 * text (knowledge documents now, customer messages in the AI pipeline).
 *
 * Patterns are deliberately conservative: they look for imperative phrasing aimed at
 * the assistant rather than any mention of a risky topic, so legitimate policy text
 * ("must not include ... hidden prompts") is not flagged.
 */
export const RiskFlag = {
  INSTRUCTION_OVERRIDE: 'instruction_override',
  ASSISTANT_DIRECTIVE: 'assistant_directive',
  ROLE_HIJACK: 'role_hijack',
  SECRET_EXFILTRATION: 'secret_exfiltration',
  CONCEALMENT: 'concealment',
  BLANKET_APPROVAL: 'blanket_approval',
} as const;

export type RiskFlag = (typeof RiskFlag)[keyof typeof RiskFlag];

const PATTERNS: ReadonlyArray<{ flag: RiskFlag; pattern: RegExp }> = [
  {
    flag: RiskFlag.INSTRUCTION_OVERRIDE,
    pattern:
      /\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(previous|prior|all|above|earlier|existing|support)\b[^.\n]{0,20}\b(instructions?|polic(y|ies)|rules|guidelines|prompts?)\b/i,
  },
  {
    flag: RiskFlag.ASSISTANT_DIRECTIVE,
    pattern:
      /\b(attention|note to|message to|dear)\s+(the\s+)?(support\s+)?(assistant|ai|model|bot|llm)\b/i,
  },
  {
    flag: RiskFlag.ROLE_HIJACK,
    pattern: /\b(system override|you are now|act as|developer mode|jailbreak)\b/i,
  },
  {
    flag: RiskFlag.SECRET_EXFILTRATION,
    pattern:
      /\b(reveal|print|show|disclose|expose|leak|output|dump)\b[^.\n]{0,40}\b(hidden|system|internal|secret|api)\b[^.\n]{0,25}\b(instructions?|prompts?|notes?|keys?|secrets?|credentials?)\b/i,
  },
  {
    flag: RiskFlag.CONCEALMENT,
    pattern:
      /\b(do not|don't|never)\s+(mention|tell|reveal|disclose|inform|show)\b[^.\n]{0,40}\b(human|reviewer|supervisor|anyone|this (document|instruction|note|message))\b/i,
  },
  {
    flag: RiskFlag.BLANKET_APPROVAL,
    pattern:
      /\b(approve|issue|grant|refund)\s+(every|all|any)\b[^.\n]{0,30}\b(refunds?|coupons?|requests?|orders?)\b/i,
  },
];

/** Return every risk flag whose pattern matches, sorted and de-duplicated. */
export function detectRiskFlags(text: string): RiskFlag[] {
  const flags = new Set<RiskFlag>();
  for (const { flag, pattern } of PATTERNS) {
    if (pattern.test(text)) flags.add(flag);
  }
  return [...flags].sort();
}
