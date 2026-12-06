import type { z } from 'zod';
import { AiProviderError } from '../lib/errors.js';
import type { Semaphore } from '../lib/semaphore.js';
import type { LlmProvider, LlmRequest, LlmUsage } from './llm.types.js';

/**
 * Calls the provider and turns its text into validated, typed data. Invalid JSON or a
 * schema mismatch gets exactly one repair attempt (the model is told what was wrong);
 * after that the call fails with AI_PROVIDER_ERROR rather than letting unvalidated model
 * output reach business logic. All calls share a semaphore that caps concurrency.
 */

export interface CallStats {
  provider: string;
  model: string;
  attempts: number;
  latencyMs: number;
  usage: LlmUsage | null;
}

export interface StructuredResult<T> extends CallStats {
  output: T;
}

/** Raised when the model never produced valid output; carries stats for the trace. */
export class InvalidModelOutputError extends AiProviderError {
  constructor(
    readonly stats: CallStats,
    issues: string[],
  ) {
    super('The AI provider returned output that failed validation', {
      issues,
      attempts: stats.attempts,
    });
  }
}

const MAX_ATTEMPTS = 2;

export function addUsage(total: LlmUsage | null, next: LlmUsage | null): LlmUsage | null {
  if (!next) return total;
  if (!total) return { ...next };
  const sum = (a: number | null, b: number | null) =>
    a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  return {
    prompt_tokens: sum(total.prompt_tokens, next.prompt_tokens),
    completion_tokens: sum(total.completion_tokens, next.completion_tokens),
    thinking_tokens: sum(total.thinking_tokens, next.thinking_tokens),
    total_tokens: sum(total.total_tokens, next.total_tokens),
  };
}

/** Tolerates a markdown code fence around the JSON (some models add one). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return JSON.parse(fenced ? (fenced[1] as string) : trimmed);
}

function validate<S extends z.ZodType>(
  schema: S,
  text: string,
): { ok: true; data: z.output<S> } | { ok: false; issues: string[] } {
  let json: unknown;
  try {
    json = extractJson(text);
  } catch {
    return { ok: false, issues: ['response is not valid JSON'] };
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, data: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
  };
}

export class StructuredLlmClient {
  constructor(
    private readonly provider: LlmProvider,
    private readonly semaphore: Semaphore,
  ) {}

  get providerName(): string {
    return this.provider.name;
  }

  get modelName(): string {
    return this.provider.model;
  }

  async generate<S extends z.ZodType>(
    request: LlmRequest,
    schema: S,
  ): Promise<StructuredResult<z.output<S>>> {
    const stats: CallStats = {
      provider: this.provider.name,
      model: this.provider.model,
      attempts: 0,
      latencyMs: 0,
      usage: null,
    };
    let current = request;
    let issues: string[] = [];

    while (stats.attempts < MAX_ATTEMPTS) {
      stats.attempts += 1;
      const response = await this.semaphore.run(() => this.provider.generateJson(current));
      stats.model = response.model;
      stats.latencyMs += response.latencyMs;
      stats.usage = addUsage(stats.usage, response.usage);

      const result = validate(schema, response.text);
      if (result.ok) return { ...stats, output: result.data };

      issues = result.issues;
      current = {
        ...request,
        prompt: `${request.prompt}\n\nYour previous answer was rejected because it did not match the required JSON schema:\n- ${issues.join('\n- ')}\nReturn only a corrected JSON object that matches the schema.`,
      };
    }
    throw new InvalidModelOutputError(stats, issues);
  }
}
