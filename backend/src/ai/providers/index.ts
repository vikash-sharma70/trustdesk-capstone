import type { Env } from '../../config/env.js';
import type { LlmProvider } from '../llm.types.js';
import { GeminiProvider } from './gemini.provider.js';
import { MockLlmProvider } from './mock.provider.js';

/** Builds the configured LLM provider. `env` is validated at startup (key required for gemini). */
export function createLlmProvider(
  env: Pick<
    Env,
    | 'LLM_PROVIDER'
    | 'GEMINI_API_KEY'
    | 'GEMINI_MODEL'
    | 'GEMINI_API_BASE_URL'
    | 'GEMINI_THINKING_BUDGET'
    | 'LLM_TIMEOUT_MS'
    | 'LLM_MAX_RETRIES'
    | 'LLM_MAX_REQUESTS_PER_MINUTE'
  >,
): LlmProvider {
  if (env.LLM_PROVIDER === 'mock') return new MockLlmProvider();
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is required when LLM_PROVIDER=gemini');
  return new GeminiProvider({
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL,
    baseUrl: env.GEMINI_API_BASE_URL,
    timeoutMs: env.LLM_TIMEOUT_MS,
    maxRetries: env.LLM_MAX_RETRIES,
    maxRequestsPerMinute: env.LLM_MAX_REQUESTS_PER_MINUTE,
    ...(env.GEMINI_THINKING_BUDGET !== undefined && { thinkingBudget: env.GEMINI_THINKING_BUDGET }),
  });
}

export { GeminiProvider } from './gemini.provider.js';
export { MockLlmProvider } from './mock.provider.js';
