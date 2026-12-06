import { Router } from 'express';
import { z } from 'zod';
import { resourceId } from '../../lib/schemas.js';
import { parseInput } from '../../lib/validation.js';
import type { OrdersService } from './orders.service.js';

const params = z.object({ orderId: resourceId });

export function createOrdersRouter(service: OrdersService): Router {
  const router = Router();

  /** GET /orders/:orderId -> order with line items and customer summary. */
  router.get('/:orderId', async (req, res) => {
    const { orderId } = parseInput(params, req.params);
    res.json(await service.getOrder(orderId));
  });

  return router;
}
