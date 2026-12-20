import type { LlmUsage } from './llm.types.js';

/**
 * Cost estimate for one run, from token usage and the model's paid-tier list price.
 * The free tier is billed at 0; the estimate shows what the same traffic would cost on a
 * paid key. Prices are USD per 1M tokens (text, prompts under 200k tokens); thinking
 * tokens are billed as output.
 */
export const PRICING_AS_OF = '2025-06';

const PRICES: Record<string, { input: number; output: number }> = {
  'gemini-2.5-pro': { input: 1.25, output: 10 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4 },
  'gemini-2.0-flash': { input: 0.1, output: 0.4 },
  'gemini-2.0-flash-lite': { input: 0.075, output: 0.3 },
};

export interface CostEstimate {
  usd: number;
  input_per_mtok: number;
  output_per_mtok: number;
  pricing_as_of: string;
}

/** Longest known model id that prefixes `model` (handles `-001` / `-preview-…` suffixes). */
function priceOf(model: string) {
  const id = model.replace(/^models\//, '').toLowerCase();
  const match = Object.keys(PRICES)
    .filter((known) => id === known || id.startsWith(`${known}-`))
    .sort((a, b) => b.length - a.length)[0];
  return match ? PRICES[match] : undefined;
}

function isUsage(value: unknown): value is LlmUsage {
  return typeof value === 'object' && value !== null && 'prompt_tokens' in value;
}

/**
 * `null` when the cost cannot be known (no usage reported, or an unpriced model). The mock
 * provider costs nothing.
 */
export function estimateCost(
  provider: string | null,
  model: string | null,
  usage: unknown,
): CostEstimate | null {
  if (provider === 'mock') {
    return { usd: 0, input_per_mtok: 0, output_per_mtok: 0, pricing_as_of: PRICING_AS_OF };
  }
  if (!model || !isUsage(usage)) return null;
  const price = priceOf(model);
  if (!price) return null;
  const input = usage.prompt_tokens ?? 0;
  const output = (usage.completion_tokens ?? 0) + (usage.thinking_tokens ?? 0);
  const usd = (input * price.input + output * price.output) / 1_000_000;
  return {
    usd: Math.round(usd * 1_000_000) / 1_000_000,
    input_per_mtok: price.input,
    output_per_mtok: price.output,
    pricing_as_of: PRICING_AS_OF,
  };
}
