import { Router } from 'express';
import { parseInput } from '../../lib/validation.js';
import { createTicketSchema, listTicketsQuery, ticketParams } from './tickets.schemas.js';
import type { TicketsService } from './tickets.service.js';

export function createTicketsRouter(service: TicketsService): Router {
  const router = Router();

  /** GET /tickets -> paginated ticket queue with optional filters. */
  router.get('/', async (req, res) => {
    const query = parseInput(listTicketsQuery, req.query);
    res.json(await service.listTickets(query));
  });

  /** POST /tickets -> store a new incoming ticket. */
  router.post('/', async (req, res) => {
    const input = parseInput(createTicketSchema, req.body);
    const ticket = await service.createTicket(input);
    res.status(201).location(`${req.baseUrl}/${ticket.ticket_id}`).json(ticket);
  });

  /** GET /tickets/:ticketId -> ticket with linked customer and order context. */
  router.get('/:ticketId', async (req, res) => {
    const { ticketId } = parseInput(ticketParams, req.params);
    res.json(await service.getTicket(ticketId));
  });

  return router;
}
