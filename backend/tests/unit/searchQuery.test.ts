import { describe, expect, it } from 'vitest';
import {
  buildTsQuery,
  extractSearchTerms,
  MAX_SEARCH_TERMS,
} from '../../src/modules/knowledge/searchQuery.js';

describe('extractSearchTerms', () => {
  it('lower-cases, de-duplicates and keeps alphanumeric terms', () => {
    expect(extractSearchTerms('Damaged ITEM, damaged item replacement!')).toEqual([
      'damaged',
      'item',
      'replacement',
    ]);
  });

  it('strips tsquery operators and punctuation so nothing can be injected', () => {
    const terms = extractSearchTerms("refund & !policy | (coupon):* <-> 'x'");
    expect(terms).toEqual(['refund', 'policy', 'coupon']);
    for (const term of terms) expect(term).toMatch(/^[a-z0-9]+$/);
  });

  it('folds accents and drops single characters', () => {
    expect(extractSearchTerms('Café a b refund')).toEqual(['cafe', 'refund']);
  });

  it('caps the number of terms', () => {
    const text = Array.from({ length: 100 }, (_, i) => `term${i}`).join(' ');
    expect(extractSearchTerms(text)).toHaveLength(MAX_SEARCH_TERMS);
  });
});

describe('buildTsQuery', () => {
  it('joins terms with OR', () => {
    expect(buildTsQuery('stale tracking package')).toBe('stale | tracking | package');
  });

  it('returns null when nothing is searchable', () => {
    expect(buildTsQuery('!!! ? -')).toBeNull();
  });
});
