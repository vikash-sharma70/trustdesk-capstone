import type { KnowledgeDocument } from '@prisma/client';
import { toIso } from '../../lib/serialize.js';

export interface DocumentSummaryDto {
  doc_id: string;
  title: string;
  source_path: string;
  version: string;
  audience: string;
  source_type: KnowledgeDocument['sourceType'];
  trusted: boolean;
  risk_flags: string[];
  checksum: string;
  updated_at: string;
}

export interface DocumentDetailDto extends DocumentSummaryDto {
  content: string;
  chunks: Array<{ chunk_index: number; heading: string | null; content: string }>;
}

export function toDocumentSummaryDto(doc: KnowledgeDocument): DocumentSummaryDto {
  return {
    doc_id: doc.docId,
    title: doc.title,
    source_path: doc.sourcePath,
    version: doc.version,
    audience: doc.audience,
    source_type: doc.sourceType,
    trusted: doc.trusted,
    risk_flags: doc.riskFlags,
    checksum: doc.checksum,
    updated_at: toIso(doc.updatedAt),
  };
}
