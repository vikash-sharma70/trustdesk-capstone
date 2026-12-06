import { Router } from 'express';
import type { RequestHandler } from 'express';
import { parseInput } from '../../lib/validation.js';
import { documentParams, ingestRequestSchema, searchQuerySchema } from './knowledge.schemas.js';
import type { KnowledgeService } from './knowledge.service.js';

export function createKnowledgeRouter(
  service: KnowledgeService,
  deps: { requireAdmin: RequestHandler },
): Router {
  const router = Router();

  /** POST /documents/ingest -> store, assess and index documents (admin only). */
  router.post('/ingest', deps.requireAdmin, async (req, res) => {
    const { documents } = parseInput(ingestRequestSchema, req.body);
    res.status(201).json(await service.ingestDocuments(documents));
  });

  /** GET /documents/search?q=...&limit=5&include_untrusted=true -> ranked documents. */
  router.get('/search', async (req, res) => {
    const query = parseInput(searchQuerySchema, req.query);
    res.json(await service.searchFromRequest(query));
  });

  /** GET /documents -> document catalogue with trust metadata. */
  router.get('/', async (_req, res) => {
    res.json({ data: await service.listDocuments() });
  });

  /** GET /documents/:docId -> full document with chunks (citation viewer). */
  router.get('/:docId', async (req, res) => {
    const { docId } = parseInput(documentParams, req.params);
    res.json(await service.getDocument(docId));
  });

  return router;
}
