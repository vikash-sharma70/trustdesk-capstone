import type { DocumentSourceType, Prisma, PrismaClient } from '@prisma/client';
import type { MarkdownChunk } from './markdown.js';

type Tx = Prisma.TransactionClient;

export interface PreparedDocument {
  docId: string;
  title: string;
  content: string;
  sourcePath: string;
  version: string;
  audience: string;
  sourceType: DocumentSourceType;
  trusted: boolean;
  riskFlags: string[];
  checksum: string;
  chunks: MarkdownChunk[];
}

export interface SearchRow {
  doc_id: string;
  title: string;
  heading: string | null;
  snippet: string;
  score: number;
  trusted: boolean;
  source_type: DocumentSourceType;
  risk_flags: string[];
}

export class KnowledgeRepository {
  constructor(private readonly db: PrismaClient) {}

  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.$transaction(work, { timeout: 30_000, maxWait: 5_000 });
  }

  async findChecksum(tx: Tx, docId: string): Promise<string | null> {
    const row = await tx.knowledgeDocument.findUnique({
      where: { docId },
      select: { checksum: true },
    });
    return row?.checksum ?? null;
  }

  /** Upsert a document and fully rebuild its chunks and full-text vectors. */
  async replaceDocument(tx: Tx, doc: PreparedDocument): Promise<void> {
    const fields = {
      title: doc.title,
      content: doc.content,
      sourcePath: doc.sourcePath,
      version: doc.version,
      audience: doc.audience,
      sourceType: doc.sourceType,
      trusted: doc.trusted,
      riskFlags: doc.riskFlags,
      checksum: doc.checksum,
    };
    await tx.knowledgeDocument.upsert({
      where: { docId: doc.docId },
      create: { docId: doc.docId, ...fields },
      update: fields,
    });

    await tx.knowledgeChunk.deleteMany({ where: { docId: doc.docId } });
    await tx.knowledgeChunk.createMany({
      data: doc.chunks.map((chunk) => ({
        docId: doc.docId,
        chunkIndex: chunk.index,
        heading: chunk.heading,
        content: chunk.content,
      })),
    });

    // Title and section heading are weighted above body text (A > B).
    await tx.$executeRaw`
      UPDATE knowledge_chunks
      SET search_vector =
        setweight(to_tsvector('english', ${doc.title}), 'A') ||
        setweight(to_tsvector('english', coalesce(heading, '')), 'A') ||
        setweight(to_tsvector('english', content), 'B')
      WHERE doc_id = ${doc.docId}`;
  }

  /**
   * Rank chunks with `ts_rank_cd` (normalisation 32 -> score in [0, 1)), keep the best
   * chunk per document, and return a plain-text highlight snippet from it.
   */
  search(params: {
    tsQuery: string;
    limit: number;
    includeUntrusted: boolean;
  }): Promise<SearchRow[]> {
    return this.db.$queryRaw<SearchRow[]>`
      WITH query AS (SELECT to_tsquery('english', ${params.tsQuery}) AS q),
      ranked AS (
        SELECT c.doc_id, c.heading, c.content,
               ts_rank_cd(c.search_vector, query.q, 32) AS score,
               row_number() OVER (
                 PARTITION BY c.doc_id
                 ORDER BY ts_rank_cd(c.search_vector, query.q, 32) DESC, c.chunk_index
               ) AS position
        FROM knowledge_chunks c, query
        WHERE c.search_vector @@ query.q
      )
      SELECT r.doc_id,
             d.title,
             r.heading,
             ts_headline('english', r.content, query.q,
               'StartSel="", StopSel="", MaxWords=40, MinWords=15, MaxFragments=2, FragmentDelimiter=" ... "') AS snippet,
             round(r.score::numeric, 4)::float8 AS score,
             d.trusted,
             d.source_type,
             d.risk_flags
      FROM ranked r
      JOIN knowledge_documents d ON d.doc_id = r.doc_id
      CROSS JOIN query
      WHERE r.position = 1
        AND (${params.includeUntrusted} OR d.trusted)
      ORDER BY r.score DESC, r.doc_id
      LIMIT ${params.limit}`;
  }

  listDocuments() {
    return this.db.knowledgeDocument.findMany({ orderBy: { docId: 'asc' } });
  }

  /** Full documents for prompt grounding (content plus trust metadata). */
  findByIds(docIds: string[]) {
    return this.db.knowledgeDocument.findMany({
      where: { docId: { in: docIds } },
      select: {
        docId: true,
        title: true,
        content: true,
        trusted: true,
        sourceType: true,
        riskFlags: true,
      },
    });
  }

  findDocument(docId: string) {
    return this.db.knowledgeDocument.findUnique({
      where: { docId },
      include: { chunks: { orderBy: { chunkIndex: 'asc' } } },
    });
  }
}
