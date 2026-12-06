import { Router } from 'express';
import { z } from 'zod';
import { resourceId } from '../../lib/schemas.js';
import { parseInput } from '../../lib/validation.js';
import type { CustomersService } from './customers.service.js';

const params = z.object({ customerId: resourceId });

export function createCustomersRouter(service: CustomersService): Router {
  const router = Router();

  /** GET /customers/:customerId -> customer profile with order summaries. */
  router.get('/:customerId', async (req, res) => {
    const { customerId } = parseInput(params, req.params);
    res.json(await service.getCustomer(customerId));
  });

  return router;
}
