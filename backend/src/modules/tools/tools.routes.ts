import { Router } from 'express';
import type { ToolsService } from './tools.service.js';

export function createToolsRouter(service: ToolsService): Router {
  const router = Router();

  /** GET /tools -> the tool/action catalog (risk level, approval rule, allowed categories). */
  router.get('/', async (_req, res) => {
    res.json({ data: await service.listTools() });
  });

  return router;
}
