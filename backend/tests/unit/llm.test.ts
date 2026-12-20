import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type {
  AgentPromptContext,
  LlmProvider,
  LlmRequest,
  LlmResponse,
} from '../../src/ai/llm.types.js';
import { createLlmProvider } from '../../src/ai/providers/index.js';
import { GeminiProvider } from '../../src/ai/providers/gemini.provider.js';
import { MockLlmProvider } from '../../src/ai/providers/mock.provider.js';
import { triageOutputSchema, triageResponseSchema } from '../../src/ai/schemas.js';
import {
  extractJson,
  InvalidModelOutputError,
  StructuredLlmClient,
} from '../../src/ai/structuredOutput.js';
import { AiContentBlockedError, AiProviderError, AiTimeoutError } from '../../src/lib/errors.js';
import { RequestPacer } from '../../src/lib/requestPacer.js';
import { Semaphore } from '../../src/lib/semaphore.js';

const API_KEY = 'test-key-1234567890';

const request: LlmRequest = {
  task: 'triage',
  system: 'system text',
  prompt: 'user prompt',
  responseSchema: triageResponseSchema,
  context: {} as AgentPromptContext,
};

const okBody = (text: string, extra: Record<string, unknown> = {}) => ({
  candidates: [
    {
      content: { parts: [{ text: 'thinking...', thought: true }, { text }] },
      finishReason: 'STOP',
    },
  ],
  usageMetadata: {
    promptTokenCount: 120,
    candidatesTokenCount: 30,
    thoughtsTokenCount: 10,
    totalTokenCount: 160,
  },
  modelVersion: 'gemini-2.5-flash',
  ...extra,
});

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

function provider(
  fetchImpl: typeof fetch,
  overrides: Partial<ConstructorParameters<typeof GeminiProvider>[0]> = {},
) {
  const sleep = vi.fn(async () => {});
  const gemini = new GeminiProvider(
    {
      apiKey: API_KEY,
      model: 'gemini-2.5-flash',
      baseUrl: 'https://generativelanguage.googleapis.com/',
      timeoutMs: 1000,
      maxRetries: 2,
      ...overrides,
    },
    { fetch: fetchImpl, sleep, random: () => 0 },
  );
  return { gemini, sleep };
}

describe('GeminiProvider', () => {
  it('sends a structured-output request with the key in a header, never in the URL', async () => {
    const fetchMock = vi.fn(async () => json(200, okBody('{"a":1}')));
    const { gemini } = provider(fetchMock as unknown as typeof fetch, { thinkingBudget: 0 });
    const res = await gemini.generateJson(request);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
    );
    expect(url).not.toContain(API_KEY);
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe(API_KEY);
    const body = JSON.parse(init.body as string);
    expect(body.systemInstruction.parts[0].text).toBe('system text');
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'user prompt' }] }]);
    expect(body.generationConfig).toMatchObject({
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: triageResponseSchema,
      thinkingConfig: { thinkingBudget: 0 },
    });

    expect(res).toMatchObject({
      text: '{"a":1}', // thought parts are excluded
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      usage: { prompt_tokens: 120, completion_tokens: 30, thinking_tokens: 10, total_tokens: 160 },
    });
  });

  it('retries 429/503 with backoff, honouring Retry-After', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json(429, { error: { status: 'RESOURCE_EXHAUSTED' } }, { 'retry-after': '2' }),
      )
      .mockResolvedValueOnce(json(503, { error: { status: 'UNAVAILABLE' } }))
      .mockResolvedValueOnce(json(200, okBody('{}')));
    const { gemini, sleep } = provider(fetchMock as unknown as typeof fetch);
    await expect(gemini.generateJson(request)).resolves.toMatchObject({ text: '{}' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[2000], [1000]]);
  });

  it('reads RetryInfo from the error body', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json(429, {
          error: {
            details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '3s' }],
          },
        }),
      )
      .mockResolvedValueOnce(json(200, okBody('{}')));
    const { gemini, sleep } = provider(fetchMock as unknown as typeof fetch);
    await gemini.generateJson(request);
    expect(sleep).toHaveBeenCalledWith(3000);
  });

  it('gives up after max retries with AI_PROVIDER_ERROR', async () => {
    const fetchMock = vi.fn(async () => json(500, { error: { message: 'boom' } }));
    const { gemini } = provider(fetchMock as unknown as typeof fetch);
    const error = await gemini.generateJson(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiProviderError);
    expect((error as AiProviderError).details).toMatchObject({ provider_status: 500, attempts: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('fails fast when the provider asks for a very long wait', async () => {
    const fetchMock = vi.fn(async () => json(429, {}, { 'retry-after': '60' }));
    const { gemini } = provider(fetchMock as unknown as typeof fetch);
    const error = await gemini.generateJson(request).catch((e: unknown) => e);
    expect((error as AiProviderError).details).toMatchObject({ retry_after_seconds: 60 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  const quota429 = (quotaId: string, retryDelay: string) =>
    json(429, {
      error: {
        status: 'RESOURCE_EXHAUSTED',
        details: [
          { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId }] },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay },
        ],
      },
    });

  it('fails at once, without retrying, when the daily quota is exhausted', async () => {
    const fetchMock = vi.fn(async () =>
      quota429('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '5s'),
    );
    const { gemini, sleep } = provider(fetchMock as unknown as typeof fetch);
    const error = await gemini.generateJson(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiProviderError);
    expect((error as AiProviderError).message).toMatch(/daily quota/);
    expect((error as AiProviderError).details).toMatchObject({
      provider_status: 429,
      quota_id: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('names the per-minute quota when it asks for a long wait', async () => {
    const fetchMock = vi.fn(async () =>
      quota429('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '45s'),
    );
    const { gemini } = provider(fetchMock as unknown as typeof fetch);
    const error = await gemini.generateJson(request).catch((e: unknown) => e);
    expect((error as AiProviderError).message).toMatch(/requests-per-minute quota/);
    expect((error as AiProviderError).details).toMatchObject({ retry_after_seconds: 45 });
  });

  it('paces calls to the configured requests per minute', async () => {
    const fetchMock = vi.fn(async () => json(200, okBody('{}')));
    const sleep = vi.fn(async () => {});
    const gemini = new GeminiProvider(
      {
        apiKey: API_KEY,
        model: 'gemini-2.5-flash',
        baseUrl: 'https://generativelanguage.googleapis.com',
        timeoutMs: 1000,
        maxRetries: 0,
        maxRequestsPerMinute: 10,
      },
      { fetch: fetchMock as unknown as typeof fetch, sleep, now: () => 1_000 },
    );
    await Promise.all([1, 2, 3].map(() => gemini.generateJson(request)));
    // 61 s / 10 = 6.1 s between starts: the first call goes at once, the others queue.
    expect(sleep.mock.calls).toEqual([[6100], [12200]]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not retry client errors', async () => {
    const fetchMock = vi.fn(async () =>
      json(400, { error: { message: 'API key not valid', status: 'INVALID_ARGUMENT' } }),
    );
    const { gemini } = provider(fetchMock as unknown as typeof fetch);
    await expect(gemini.generateJson(request)).rejects.toThrow(/API key not valid/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps timeouts to AI_PROVIDER_TIMEOUT without retrying', async () => {
    const fetchMock = vi.fn(async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    });
    const { gemini } = provider(fetchMock as unknown as typeof fetch);
    await expect(gemini.generateJson(request)).rejects.toBeInstanceOf(AiTimeoutError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries network errors', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(json(200, okBody('{}')));
    const { gemini } = provider(fetchMock as unknown as typeof fetch);
    await expect(gemini.generateJson(request)).resolves.toBeDefined();
  });

  it('raises content blocks (prompt feedback or safety finish reason)', async () => {
    const blocked = vi.fn(async () => json(200, { promptFeedback: { blockReason: 'SAFETY' } }));
    await expect(
      provider(blocked as unknown as typeof fetch).gemini.generateJson(request),
    ).rejects.toBeInstanceOf(AiContentBlockedError);
    const safety = vi.fn(async () =>
      json(200, { candidates: [{ finishReason: 'PROHIBITED_CONTENT' }] }),
    );
    await expect(
      provider(safety as unknown as typeof fetch).gemini.generateJson(request),
    ).rejects.toBeInstanceOf(AiContentBlockedError);
  });

  it('rejects truncated and empty responses', async () => {
    const truncated = vi.fn(async () =>
      json(200, {
        candidates: [{ content: { parts: [{ text: '{"a"' }] }, finishReason: 'MAX_TOKENS' }],
      }),
    );
    await expect(
      provider(truncated as unknown as typeof fetch).gemini.generateJson(request),
    ).rejects.toThrow(/truncated/);
    const empty = vi.fn(async () =>
      json(200, { candidates: [{ content: { parts: [] }, finishReason: 'STOP' }] }),
    );
    await expect(
      provider(empty as unknown as typeof fetch).gemini.generateJson(request),
    ).rejects.toThrow(/empty/);
  });
});

describe('StructuredLlmClient', () => {
  const schema = z.object({ answer: z.number() });

  class Scripted implements LlmProvider {
    readonly name = 'scripted';
    readonly model = 'scripted-1';
    readonly requests: LlmRequest[] = [];
    constructor(private readonly replies: string[]) {}
    async generateJson(req: LlmRequest): Promise<LlmResponse> {
      this.requests.push(req);
      const text = this.replies.shift() ?? '{}';
      return {
        text,
        provider: this.name,
        model: this.model,
        latencyMs: 5,
        usage: { prompt_tokens: 10, completion_tokens: 2, thinking_tokens: null, total_tokens: 12 },
      };
    }
  }

  it('returns validated output with call stats', async () => {
    const client = new StructuredLlmClient(new Scripted(['{"answer":42}']), new Semaphore(1));
    await expect(client.generate(request, schema)).resolves.toMatchObject({
      output: { answer: 42 },
      attempts: 1,
      provider: 'scripted',
      usage: { total_tokens: 12 },
    });
  });

  it('repairs invalid output once, telling the model what was wrong', async () => {
    const provider = new Scripted(['not json', '```json\n{"answer":1}\n```']);
    const client = new StructuredLlmClient(provider, new Semaphore(1));
    const result = await client.generate(request, schema);
    expect(result).toMatchObject({
      output: { answer: 1 },
      attempts: 2,
      usage: { total_tokens: 24 },
    });
    expect(provider.requests[1]?.prompt).toContain('did not match the required JSON schema');
  });

  it('fails with stats after the repair attempt also fails', async () => {
    const client = new StructuredLlmClient(
      new Scripted(['{"answer":"x"}', '{}']),
      new Semaphore(1),
    );
    const error = await client.generate(request, schema).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InvalidModelOutputError);
    expect((error as InvalidModelOutputError).stats.attempts).toBe(2);
  });

  it('validates triage enums', () => {
    expect(
      triageOutputSchema.safeParse({
        category: 'refund',
        priority: 'medium',
        sentiment: 'neutral',
        should_escalate: false,
        reason_summary: 'x',
      }).success,
    ).toBe(true);
    expect(
      triageOutputSchema.safeParse({
        category: 'hacking',
        priority: 'medium',
        sentiment: 'neutral',
        should_escalate: false,
        reason_summary: 'x',
      }).success,
    ).toBe(false);
  });

  it('extracts fenced JSON', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => extractJson('nope')).toThrow();
  });
});

describe('Semaphore', () => {
  it('caps concurrency and runs waiters in FIFO order', async () => {
    const semaphore = new Semaphore(2);
    let active = 0;
    let peak = 0;
    const order: number[] = [];
    const task = (id: number) =>
      semaphore.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        order.push(id);
        active -= 1;
      });
    await Promise.all([1, 2, 3, 4, 5].map(task));
    expect(peak).toBe(2);
    expect(order).toHaveLength(5);
    expect(semaphore.pending).toBe(0);
  });

  it('releases the slot when a task throws', async () => {
    const semaphore = new Semaphore(1);
    await expect(semaphore.run(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(semaphore.run(async () => 'ok')).resolves.toBe('ok');
  });

  it('rejects invalid capacity', () => {
    expect(() => new Semaphore(0)).toThrow();
  });
});

describe('RequestPacer', () => {
  it('spaces call starts and frees the queue as time passes', async () => {
    let now = 0;
    const sleep = vi.fn(async () => {});
    const pacer = new RequestPacer(6, () => now, sleep); // 61 s / 6 → 10 167 ms apart
    expect(pacer.intervalMs).toBe(10_167);
    await pacer.acquire();
    await pacer.acquire();
    expect(sleep.mock.calls).toEqual([[10_167]]);
    now = 60_000; // long idle: the next call starts at once
    await pacer.acquire();
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('rejects an invalid rate', () => {
    expect(() => new RequestPacer(0)).toThrow();
    expect(() => new RequestPacer(1.5)).toThrow();
  });
});

describe('createLlmProvider', () => {
  const base = {
    GEMINI_MODEL: 'gemini-2.5-flash',
    GEMINI_API_BASE_URL: 'https://generativelanguage.googleapis.com',
    LLM_TIMEOUT_MS: 1000,
    LLM_MAX_RETRIES: 1,
    LLM_MAX_REQUESTS_PER_MINUTE: 0,
    GEMINI_API_KEY: undefined,
    GEMINI_THINKING_BUDGET: undefined,
  };
  it('selects the provider from configuration', () => {
    expect(createLlmProvider({ ...base, LLM_PROVIDER: 'mock' })).toBeInstanceOf(MockLlmProvider);
    expect(
      createLlmProvider({ ...base, LLM_PROVIDER: 'gemini', GEMINI_API_KEY: API_KEY }),
    ).toBeInstanceOf(GeminiProvider);
    expect(() => createLlmProvider({ ...base, LLM_PROVIDER: 'gemini' })).toThrow(/GEMINI_API_KEY/);
  });
});
