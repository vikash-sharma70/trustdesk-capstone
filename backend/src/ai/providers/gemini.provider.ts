import { setTimeout as delay } from 'node:timers/promises';
import { AiContentBlockedError, AiProviderError, AiTimeoutError } from '../../lib/errors.js';
import { RequestPacer } from '../../lib/requestPacer.js';
import type { LlmProvider, LlmRequest, LlmResponse, LlmUsage } from '../llm.types.js';

/**
 * Google Gemini adapter (REST `generateContent`, structured JSON output).
 *
 * - The API key travels only in the `x-goog-api-key` header (never in URLs or logs).
 * - Each attempt has a hard timeout; timeouts are surfaced as AiTimeoutError and are not
 *   retried (the caller's request budget is already spent).
 * - 429 / 5xx / network failures are retried with exponential backoff and jitter, honouring
 *   the provider's Retry-After hint up to a cap.
 * - An optional requests-per-minute pacer spaces calls (and retries) to stay under a
 *   provider quota such as the free tier, instead of bursting into 429s.
 * - An exhausted daily quota fails at once: retrying cannot succeed before it resets.
 * - Safety blocks are raised as AiContentBlockedError so the pipeline can fall back to a
 *   safe human escalation instead of failing.
 */

export interface GeminiConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  thinkingBudget?: number;
  maxOutputTokens?: number;
  /** Requests per minute to pace calls to (0 or unset: no pacing). */
  maxRequestsPerMinute?: number;
}

export interface GeminiDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const BLOCKED_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'IMAGE_SAFETY',
]);
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 8_000;
/** Longer provider-requested waits are not worth holding an HTTP request open for. */
const MAX_RETRY_AFTER_MS = 20_000;

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiResponseBody {
  candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
  modelVersion?: string;
}

interface GeminiErrorBody {
  error?: {
    code?: number;
    status?: string;
    message?: string;
    details?: Array<{
      '@type'?: string;
      retryDelay?: string;
      violations?: Array<{ quotaId?: string }>;
    }>;
  };
}

class RetryableError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number | null,
    readonly details: Record<string, unknown>,
  ) {
    super(message);
  }
}

function parseDurationMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const seconds = /^(\d+(?:\.\d+)?)s?$/.exec(value.trim());
  if (seconds) return Math.round(Number(seconds[1]) * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function retryAfterFrom(res: Response, body: GeminiErrorBody | null): number | null {
  const header = parseDurationMs(res.headers.get('retry-after'));
  if (header !== null) return header;
  const retryInfo = body?.error?.details?.find((d) => d['@type']?.endsWith('RetryInfo'));
  return parseDurationMs(retryInfo?.retryDelay);
}

/** The quota a 429 refers to (e.g. `GenerateRequestsPerDayPerProjectPerModel-FreeTier`). */
function quotaIdFrom(body: GeminiErrorBody | null): string | null {
  const failure = body?.error?.details?.find((d) => d['@type']?.endsWith('QuotaFailure'));
  return failure?.violations?.find((v) => v.quotaId)?.quotaId ?? null;
}

/** Provider error messages can echo request content; keep them short. */
function safeMessage(body: GeminiErrorBody | null, fallback: string): string {
  const message = body?.error?.message ?? fallback;
  return message.length > 300 ? `${message.slice(0, 300)}…` : message;
}

function toUsage(meta: GeminiResponseBody['usageMetadata']): LlmUsage | null {
  if (!meta) return null;
  return {
    prompt_tokens: meta.promptTokenCount ?? null,
    completion_tokens: meta.candidatesTokenCount ?? null,
    thinking_tokens: meta.thoughtsTokenCount ?? null,
    total_tokens: meta.totalTokenCount ?? null,
  };
}

export class GeminiProvider implements LlmProvider {
  readonly name = 'gemini';
  readonly model: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly pacer: RequestPacer | null;

  constructor(
    private readonly config: GeminiConfig,
    deps: GeminiDeps = {},
  ) {
    if (!config.apiKey) throw new Error('GeminiProvider requires an API key');
    this.model = config.model;
    this.fetchImpl = deps.fetch ?? fetch;
    this.sleep = deps.sleep ?? ((ms) => delay(ms));
    this.random = deps.random ?? Math.random;
    this.pacer = config.maxRequestsPerMinute
      ? new RequestPacer(config.maxRequestsPerMinute, deps.now ?? Date.now, this.sleep)
      : null;
  }

  async generateJson(request: LlmRequest): Promise<LlmResponse> {
    const started = performance.now();
    const url = `${this.config.baseUrl.replace(/\/+$/, '')}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const payload = JSON.stringify(this.buildBody(request));

    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.pacer?.acquire();
        const body = await this.attempt(url, payload);
        return this.toResponse(body, Math.round(performance.now() - started));
      } catch (error) {
        if (!(error instanceof RetryableError)) throw error;
        if (attempt >= this.config.maxRetries) {
          throw new AiProviderError('The AI provider is unavailable, please retry later', {
            ...error.details,
            attempts: attempt + 1,
          });
        }
        if (error.retryAfterMs !== null && error.retryAfterMs > MAX_RETRY_AFTER_MS) {
          const perMinute = /PerMinute/i.test(String(error.details.quota_id ?? ''));
          throw new AiProviderError(
            perMinute
              ? 'The AI provider is rate limiting requests (requests-per-minute quota), please retry later'
              : 'The AI provider is rate limiting requests, please retry later',
            {
              ...error.details,
              retry_after_seconds: Math.ceil(error.retryAfterMs / 1000),
            },
          );
        }
        await this.sleep(this.backoff(attempt, error.retryAfterMs));
      }
    }
  }

  private buildBody(request: LlmRequest): Record<string, unknown> {
    const generationConfig: Record<string, unknown> = {
      temperature: request.temperature ?? 0,
      responseMimeType: 'application/json',
      responseSchema: request.responseSchema,
      maxOutputTokens: this.config.maxOutputTokens ?? 8192,
    };
    if (this.config.thinkingBudget !== undefined) {
      generationConfig.thinkingConfig = { thinkingBudget: this.config.thinkingBudget };
    }
    return {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
      generationConfig,
    };
  }

  private async attempt(url: string, payload: string): Promise<GeminiResponseBody> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': this.config.apiKey },
        body: payload,
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new AiTimeoutError('The AI provider timed out', {
          timeout_ms: this.config.timeoutMs,
        });
      }
      throw new RetryableError('network error', null, { reason: 'network_error' });
    }

    if (res.ok) {
      try {
        return (await res.json()) as GeminiResponseBody;
      } catch {
        throw new AiProviderError('The AI provider returned an unreadable response');
      }
    }

    const errorBody = (await res.json().catch(() => null)) as GeminiErrorBody | null;
    const quotaId = quotaIdFrom(errorBody);
    const details = {
      provider_status: res.status,
      provider_code: errorBody?.error?.status ?? null,
      ...(quotaId && { quota_id: quotaId }),
    };
    if (res.status === 429 && quotaId && /PerDay/i.test(quotaId)) {
      throw new AiProviderError(
        'The AI provider daily quota is exhausted; it resets at midnight Pacific time',
        details,
      );
    }
    if (RETRYABLE_STATUS.has(res.status)) {
      throw new RetryableError(
        safeMessage(errorBody, res.statusText),
        retryAfterFrom(res, errorBody),
        details,
      );
    }
    throw new AiProviderError(
      `AI provider rejected the request: ${safeMessage(errorBody, res.statusText)}`,
      details,
    );
  }

  private toResponse(body: GeminiResponseBody, latencyMs: number): LlmResponse {
    const blockReason = body.promptFeedback?.blockReason;
    if (blockReason) throw new AiContentBlockedError(blockReason);

    const candidate = body.candidates?.[0];
    if (!candidate) throw new AiProviderError('The AI provider returned no candidates');

    const finishReason = candidate.finishReason ?? 'STOP';
    if (BLOCKED_FINISH_REASONS.has(finishReason)) throw new AiContentBlockedError(finishReason);
    if (finishReason === 'MAX_TOKENS') {
      throw new AiProviderError('The AI response was truncated', { finish_reason: finishReason });
    }

    const text = (candidate.content?.parts ?? [])
      .filter((part) => !part.thought && typeof part.text === 'string')
      .map((part) => part.text)
      .join('');
    if (!text.trim()) throw new AiProviderError('The AI provider returned an empty response');

    return {
      text,
      provider: this.name,
      model: body.modelVersion ?? this.model,
      usage: toUsage(body.usageMetadata),
      latencyMs,
    };
  }

  private backoff(attempt: number, retryAfterMs: number | null): number {
    if (retryAfterMs !== null) return retryAfterMs;
    const exponential = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt);
    return Math.round(exponential + this.random() * 250);
  }
}
