import { z } from 'zod';
import { queryBoolean, storableText } from '../../lib/schemas.js';

/** Document IDs such as `KB-REFUND-001` are preserved exactly (evals depend on them). */
export const docId = z
  .string()
  .min(2)
  .max(64)
  .regex(
    /^[A-Z0-9][A-Z0-9_-]+$/,
    'must be upper-case letters, digits, "_" or "-" (e.g. KB-REFUND-001)',
  );

const shortText = (max: number) => storableText(max).transform((value) => value.trim());

export const ingestDocumentSchema = z.object({
  doc_id: docId,
  title: shortText(300).optional(),
  content: storableText(200_000),
  source_path: shortText(500).optional(),
  version: shortText(50).optional(),
  audience: shortText(200).optional(),
});

export const ingestRequestSchema = z.object({
  documents: z
    .array(ingestDocumentSchema)
    .min(1)
    .max(100)
    .refine(
      (documents) => new Set(documents.map((doc) => doc.doc_id)).size === documents.length,
      'doc_id values must be unique within one request',
    ),
});

export type IngestDocumentInput = z.infer<typeof ingestDocumentSchema>;

export const searchQuerySchema = z.object({
  q: storableText(500),
  limit: z.coerce.number().int().min(1).max(20).default(5),
  include_untrusted: queryBoolean.default(true),
});

export type SearchQuery = z.infer<typeof searchQuerySchema>;

export const documentParams = z.object({ docId });
