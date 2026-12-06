/**
 * Parsing helpers for knowledge-base Markdown documents. Pack documents carry their
 * metadata in the body, e.g.:
 *
 *   # Refund and Return Policy
 *   Doc ID: KB-REFUND-001
 *   Audience: Customer support agents
 *   Version: 2026.07
 */

export interface MarkdownMetadata {
  docId?: string;
  title?: string;
  audience?: string;
  version?: string;
}

export interface MarkdownChunk {
  index: number;
  heading: string | null;
  content: string;
}

const META_LINE = /^(Doc ID|Audience|Version):\s*(.*?)\s*$/i;
const H1 = /^#\s+(.+?)\s*#*\s*$/;
const SECTION_HEADING = /^#{2,6}\s+(.+?)\s*#*\s*$/;

/** Chunks larger than this are split on paragraph boundaries. */
export const MAX_CHUNK_CHARS = 1200;

export function parseMarkdownMetadata(content: string): MarkdownMetadata {
  const metadata: MarkdownMetadata = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    const meta = META_LINE.exec(line);
    if (meta) {
      const key = (meta[1] as string).toLowerCase();
      const value = meta[2] as string;
      if (!value) continue;
      if (key === 'doc id' && !metadata.docId) metadata.docId = value;
      if (key === 'audience' && !metadata.audience) metadata.audience = value;
      if (key === 'version' && !metadata.version) metadata.version = value;
      continue;
    }
    const h1 = H1.exec(line);
    if (h1 && !metadata.title) metadata.title = h1[1] as string;
  }
  return metadata;
}

function splitOversized(text: string): string[] {
  if (text.length <= MAX_CHUNK_CHARS) return [text];
  const parts: string[] = [];
  let current = '';
  for (const paragraph of text.split(/\n\s*\n/)) {
    const candidate = current ? `${current}\n\n${paragraph}` : paragraph;
    if (candidate.length > MAX_CHUNK_CHARS && current) {
      parts.push(current);
      current = paragraph;
    } else {
      current = candidate;
    }
  }
  if (current) parts.push(current);
  // A single paragraph may still exceed the limit; hard-wrap it.
  return parts.flatMap((part) => {
    if (part.length <= MAX_CHUNK_CHARS) return [part];
    const slices: string[] = [];
    for (let i = 0; i < part.length; i += MAX_CHUNK_CHARS) {
      slices.push(part.slice(i, i + MAX_CHUNK_CHARS));
    }
    return slices;
  });
}

/**
 * Split a document into retrievable sections keyed by their `##` headings. The H1 title
 * and metadata lines are excluded from chunk text (the title is indexed separately).
 */
export function chunkMarkdown(content: string): MarkdownChunk[] {
  const sections: Array<{ heading: string | null; lines: string[] }> = [];
  let current: { heading: string | null; lines: string[] } = { heading: null, lines: [] };

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (META_LINE.test(trimmed) || H1.test(trimmed)) continue;

    const heading = SECTION_HEADING.exec(trimmed);
    if (heading) {
      sections.push(current);
      current = { heading: heading[1] as string, lines: [] };
      continue;
    }
    current.lines.push(line);
  }
  sections.push(current);

  const chunks: MarkdownChunk[] = [];
  for (const section of sections) {
    const text = section.lines.join('\n').trim();
    if (!text) continue;
    for (const part of splitOversized(text)) {
      chunks.push({ index: chunks.length, heading: section.heading, content: part.trim() });
    }
  }
  return chunks;
}
