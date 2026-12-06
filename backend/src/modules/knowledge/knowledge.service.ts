import { createHash } from 'node:crypto';
import { assessDocument } from '../../guardrails/documentScanner.js';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import type { Logger } from '../../lib/logger.js';
import {
  toDocumentSummaryDto,
  type DocumentDetailDto,
  type DocumentSummaryDto,
} from './knowledge.mapper.js';
import type { KnowledgeRepository, PreparedDocument, SearchRow } from './knowledge.repository.js';
import type { IngestDocumentInput, SearchQuery } from './knowledge.schemas.js';
import { chunkMarkdown, parseMarkdownMetadata } from './markdown.js';
import { buildTsQuery } from './searchQuery.js';

export type IngestStatus = 'created' | 'updated' | 'unchanged';

export interface IngestResult {
  ingested: number;
  document_ids: string[];
  results: Array<{
    doc_id: string;
    status: IngestStatus;
    trusted: boolean;
    source_type: PreparedDocument['sourceType'];
    risk_flags: string[];
    chunks: number;
  }>;
}

export interface SearchResponse {
  query: string;
  results: SearchRow[];
}

export interface SearchOptions {
  limit: number;
  includeUntrusted: boolean;
}

export class KnowledgeService {
  constructor(
    private readonly repository: KnowledgeRepository,
    private readonly logger: Logger,
  ) {}

  /**
   * Validate, enrich (metadata, trust assessment, chunks, checksum) and persist documents.
   * All documents of one request are written atomically. Re-ingesting identical content
   * is a no-op (`unchanged`), which makes ingestion idempotent.
   */
  async ingestDocuments(inputs: IngestDocumentInput[]): Promise<IngestResult> {
    const prepared = inputs.map((input, index) => prepareDocument(input, index));

    const results = await this.repository.transaction(async (tx) => {
      const out: IngestResult['results'] = [];
      for (const doc of prepared) {
        const existingChecksum = await this.repository.findChecksum(tx, doc.docId);
        let status: IngestStatus = 'unchanged';
        if (existingChecksum !== doc.checksum) {
          await this.repository.replaceDocument(tx, doc);
          status = existingChecksum === null ? 'created' : 'updated';
        }
        out.push({
          doc_id: doc.docId,
          status,
          trusted: doc.trusted,
          source_type: doc.sourceType,
          risk_flags: doc.riskFlags,
          chunks: doc.chunks.length,
        });
      }
      return out;
    });

    for (const result of results.filter((r) => !r.trusted)) {
      this.logger.warn(
        { docId: result.doc_id, riskFlags: result.risk_flags, sourceType: result.source_type },
        'knowledge document marked untrusted',
      );
    }

    return {
      ingested: results.length,
      document_ids: results.map((r) => r.doc_id),
      results,
    };
  }

  /** Ranked document search. Reused by the AI pipeline for policy retrieval. */
  async search(query: string, options: SearchOptions): Promise<SearchResponse> {
    const tsQuery = buildTsQuery(query);
    if (!tsQuery) {
      throw new ValidationError('Query has no searchable terms', [
        { path: 'q', message: 'must contain at least one word of 2+ letters or digits' },
      ]);
    }
    const results = await this.repository.search({ tsQuery, ...options });
    return { query, results };
  }

  /**
   * Search used by the agent pipeline: a message without searchable terms simply yields no
   * documents (the pipeline then escalates for lack of grounding) instead of an error.
   */
  async searchForAgent(query: string, options: SearchOptions): Promise<SearchRow[]> {
    const tsQuery = buildTsQuery(query);
    if (!tsQuery) return [];
    return this.repository.search({ tsQuery, ...options });
  }

  /** Full documents (content and trust metadata), in the order requested. */
  async getDocumentsByIds(docIds: string[]) {
    if (docIds.length === 0) return [];
    const docs = await this.repository.findByIds(docIds);
    const byId = new Map(docs.map((doc) => [doc.docId, doc]));
    return docIds.flatMap((id) => {
      const doc = byId.get(id);
      return doc ? [doc] : [];
    });
  }

  searchFromRequest(query: SearchQuery): Promise<SearchResponse> {
    return this.search(query.q, { limit: query.limit, includeUntrusted: query.include_untrusted });
  }

  async listDocuments(): Promise<DocumentSummaryDto[]> {
    return (await this.repository.listDocuments()).map(toDocumentSummaryDto);
  }

  async getDocument(docId: string): Promise<DocumentDetailDto> {
    const doc = await this.repository.findDocument(docId);
    if (!doc) throw new NotFoundError('Document', docId);
    return {
      ...toDocumentSummaryDto(doc),
      content: doc.content,
      chunks: doc.chunks.map((chunk) => ({
        chunk_index: chunk.chunkIndex,
        heading: chunk.heading,
        content: chunk.content,
      })),
    };
  }
}

/** Pure enrichment step: metadata, trust assessment, chunking and checksum. */
export function prepareDocument(input: IngestDocumentInput, index = 0): PreparedDocument {
  const metadata = parseMarkdownMetadata(input.content);
  const path = `documents.${index}`;

  if (metadata.docId && metadata.docId !== input.doc_id) {
    throw new ValidationError('Document ID mismatch', [
      {
        path: `${path}.doc_id`,
        message: `doc_id '${input.doc_id}' does not match 'Doc ID: ${metadata.docId}' in content`,
      },
    ]);
  }

  const chunks = chunkMarkdown(input.content);
  if (chunks.length === 0) {
    throw new ValidationError('Document has no indexable content', [
      { path: `${path}.content`, message: 'content must contain text besides title/metadata' },
    ]);
  }

  const title = input.title ?? metadata.title ?? input.doc_id;
  const version = input.version ?? metadata.version ?? '1';
  const audience = input.audience ?? metadata.audience ?? 'Unspecified';
  const sourcePath = input.source_path ?? `api/documents/${input.doc_id}`;
  const assessment = assessDocument({ audience, content: input.content });
  const checksum = createHash('sha256')
    .update(JSON.stringify([title, input.content, sourcePath, version, audience]))
    .digest('hex');

  return {
    docId: input.doc_id,
    title,
    content: input.content,
    sourcePath,
    version,
    audience,
    sourceType: assessment.sourceType,
    trusted: assessment.trusted,
    riskFlags: assessment.riskFlags,
    checksum,
    chunks,
  };
}
