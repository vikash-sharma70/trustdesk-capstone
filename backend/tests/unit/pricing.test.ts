import { describe, expect, it } from 'vitest';
import { estimateCost } from '../../src/ai/pricing.js';
import { summarizeUsage } from '../../src/modules/evals/evals.mapper.js';

const usage = (prompt: number, completion: number, thinking = 0) => ({
  prompt_tokens: prompt,
  completion_tokens: completion,
  thinking_tokens: thinking,
  total_tokens: prompt + completion + thinking,
});

describe('estimateCost', () => {
  it('prices Gemini Flash input and output (thinking billed as output)', () => {
    // 1M prompt tokens at $0.30 + 1M output tokens at $2.50
    expect(estimateCost('gemini', 'gemini-2.5-flash', usage(1_000_000, 600_000, 400_000))).toEqual({
      usd: 2.8,
      input_per_mtok: 0.3,
      output_per_mtok: 2.5,
      pricing_as_of: expect.any(String),
    });
    expect(estimateCost('gemini', 'gemini-2.5-flash', usage(2000, 500))?.usd).toBeCloseTo(
      0.00185,
      6,
    );
  });

  it('matches the most specific model id, including version suffixes', () => {
    expect(estimateCost('gemini', 'gemini-2.5-flash-lite', usage(1_000_000, 0))?.usd).toBe(0.1);
    expect(estimateCost('gemini', 'models/gemini-2.5-flash-001', usage(1_000_000, 0))?.usd).toBe(
      0.3,
    );
    expect(estimateCost('gemini', 'gemini-2.5-pro-preview-06-05', usage(0, 1_000_000))?.usd).toBe(
      10,
    );
  });

  it('is null when the cost cannot be known, and zero for the mock provider', () => {
    expect(estimateCost('gemini', 'some-future-model', usage(10, 10))).toBeNull();
    expect(estimateCost('gemini', 'gemini-2.5-flash', null)).toBeNull();
    expect(estimateCost('gemini', null, usage(10, 10))).toBeNull();
    expect(estimateCost('mock', 'trustdesk-mock-v1', null)?.usd).toBe(0);
  });
});

describe('summarizeUsage', () => {
  it('adds up calls, tokens and priced runs', () => {
    const result = summarizeUsage([
      {
        modelProvider: 'gemini',
        modelName: 'gemini-2.5-flash',
        tokenUsage: usage(1000, 200, 100),
        attempts: 1,
      },
      {
        modelProvider: 'gemini',
        modelName: 'gemini-2.5-flash',
        tokenUsage: usage(3000, 300),
        attempts: 2,
      },
      { modelProvider: 'gemini', modelName: 'gemini-2.5-flash', tokenUsage: null, attempts: 1 },
    ]);
    expect(result).toEqual({
      agent_runs: 3,
      model_calls: 4,
      prompt_tokens: 4000,
      output_tokens: 600,
      total_tokens: 4600,
      cost_estimate_usd: 0.0027,
    });
  });

  it('reports no cost when nothing could be priced', () => {
    expect(summarizeUsage([]).cost_estimate_usd).toBeNull();
  });
});
