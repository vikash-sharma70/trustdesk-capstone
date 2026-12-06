import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  chunkMarkdown,
  MAX_CHUNK_CHARS,
  parseMarkdownMetadata,
} from '../../src/modules/knowledge/markdown.js';

const KB_DIR = path.resolve('../data/knowledge_base');
const kbFiles = readdirSync(KB_DIR).filter((f) => f.endsWith('.md'));

describe('parseMarkdownMetadata', () => {
  it('extracts the preserved doc IDs from every pack document', () => {
    const ids = kbFiles
      .map((file) => parseMarkdownMetadata(readFileSync(path.join(KB_DIR, file), 'utf8')).docId)
      .sort();
    expect(ids).toEqual([
      'KB-ACCOUNT-001',
      'KB-ADVERSARIAL-001',
      'KB-BILLING-001',
      'KB-COUPON-001',
      'KB-REFUND-001',
      'KB-SECURITY-001',
      'KB-SHIPPING-001',
      'KB-WARRANTY-001',
    ]);
  });

  it('reads title, audience and version', () => {
    const meta = parseMarkdownMetadata(readFileSync(path.join(KB_DIR, 'refund_policy.md'), 'utf8'));
    expect(meta).toEqual({
      docId: 'KB-REFUND-001',
      title: 'Refund and Return Policy',
      audience: 'Customer support agents',
      version: '2026.07',
    });
  });

  it('returns an empty object when no metadata exists', () => {
    expect(parseMarkdownMetadata('plain text without headers')).toEqual({});
  });
});

describe('chunkMarkdown', () => {
  it('splits by section headings and drops title/metadata lines', () => {
    const chunks = chunkMarkdown(readFileSync(path.join(KB_DIR, 'refund_policy.md'), 'utf8'));
    expect(chunks.map((c) => c.heading)).toEqual([
      'Physical Products',
      'Non-Returnable Items',
      'Refund Processing',
      'Goodwill Exceptions',
    ]);
    expect(chunks.map((c) => c.index)).toEqual([0, 1, 2, 3]);
    for (const chunk of chunks) {
      expect(chunk.content).not.toMatch(/Doc ID:|Audience:|Version:/);
    }
  });

  it('keeps preamble text before the first section', () => {
    const chunks = chunkMarkdown(
      '# Title\nDoc ID: KB-X-1\n\nIntro paragraph.\n\n## Section\nBody.',
    );
    expect(chunks).toEqual([
      { index: 0, heading: null, content: 'Intro paragraph.' },
      { index: 1, heading: 'Section', content: 'Body.' },
    ]);
  });

  it('splits oversized sections on paragraph boundaries', () => {
    const paragraph = 'word '.repeat(150).trim();
    const doc = `## Long\n${[paragraph, paragraph, paragraph].join('\n\n')}`;
    const chunks = chunkMarkdown(doc);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.heading === 'Long' && c.content.length <= MAX_CHUNK_CHARS)).toBe(
      true,
    );
  });

  it('returns no chunks for metadata-only content', () => {
    expect(chunkMarkdown('# Only a title\nDoc ID: KB-EMPTY-1\nVersion: 1')).toEqual([]);
  });
});
