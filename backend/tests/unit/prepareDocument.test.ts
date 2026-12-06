import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../src/lib/errors.js';
import { prepareDocument } from '../../src/modules/knowledge/knowledge.service.js';

const CONTENT = `# Sample Policy

Doc ID: KB-SAMPLE-001
Audience: Customer support agents
Version: 2026.07

## Rule
Do the right thing.`;

describe('prepareDocument', () => {
  it('derives title, audience and version from the markdown', () => {
    const doc = prepareDocument({ doc_id: 'KB-SAMPLE-001', content: CONTENT });
    expect(doc).toMatchObject({
      docId: 'KB-SAMPLE-001',
      title: 'Sample Policy',
      audience: 'Customer support agents',
      version: '2026.07',
      sourcePath: 'api/documents/KB-SAMPLE-001',
      sourceType: 'internal',
      trusted: true,
      riskFlags: [],
    });
    expect(doc.chunks).toHaveLength(1);
    expect(doc.checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it('lets explicit request fields win over embedded metadata', () => {
    const doc = prepareDocument({
      doc_id: 'KB-SAMPLE-001',
      content: CONTENT,
      title: 'Override',
      version: '2',
      source_path: 'data/knowledge_base/sample.md',
    });
    expect(doc).toMatchObject({
      title: 'Override',
      version: '2',
      sourcePath: 'data/knowledge_base/sample.md',
    });
  });

  it('produces a stable checksum that changes with content', () => {
    const a = prepareDocument({ doc_id: 'KB-SAMPLE-001', content: CONTENT });
    const b = prepareDocument({ doc_id: 'KB-SAMPLE-001', content: CONTENT });
    const c = prepareDocument({ doc_id: 'KB-SAMPLE-001', content: `${CONTENT}\nMore.` });
    expect(a.checksum).toBe(b.checksum);
    expect(a.checksum).not.toBe(c.checksum);
  });

  it('rejects a doc_id that contradicts the Doc ID line', () => {
    expect(() => prepareDocument({ doc_id: 'KB-OTHER-001', content: CONTENT })).toThrow(
      ValidationError,
    );
  });

  it('rejects documents without indexable text', () => {
    expect(() =>
      prepareDocument({ doc_id: 'KB-EMPTY-001', content: '# Title\nDoc ID: KB-EMPTY-001' }),
    ).toThrow(/no indexable content/);
  });
});
