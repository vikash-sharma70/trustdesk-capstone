/**
 * Turns free text (a ticket subject/body or an agent query) into a safe Postgres
 * `to_tsquery` expression with OR semantics.
 *
 * `plainto_tsquery` ANDs every word, which returns nothing for long natural-language
 * ticket text. We instead OR the distinct terms and let `ts_rank_cd` reward documents that
 * match more (and denser) terms. Terms are restricted to `[a-z0-9]`, so no tsquery operator
 * can be injected; the expression is additionally passed as a bound parameter.
 */

export const MAX_SEARCH_TERMS = 32;
const MIN_TERM_LENGTH = 2;
const MAX_TERM_LENGTH = 40;

export function extractSearchTerms(text: string): string[] {
  const normalised = text.normalize('NFKD').toLowerCase();
  const terms = new Set<string>();
  for (const match of normalised.matchAll(/[a-z0-9]+/g)) {
    const term = match[0];
    if (term.length < MIN_TERM_LENGTH || term.length > MAX_TERM_LENGTH) continue;
    terms.add(term);
    if (terms.size >= MAX_SEARCH_TERMS) break;
  }
  return [...terms];
}

/** Returns `null` when the text has no searchable terms. */
export function buildTsQuery(text: string): string | null {
  const terms = extractSearchTerms(text);
  return terms.length ? terms.join(' | ') : null;
}
