import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, createTestContext } from '../helpers/app.js';

const ctx = createTestContext();
let auth: string;
const createdTicketIds: string[] = [];

beforeAll(async () => {
  auth = `Bearer ${await ctx.token('agent')}`;
});

afterAll(async () => {
  await ctx.container.db.ticket.deleteMany({ where: { ticketId: { in: createdTicketIds } } });
});

const get = (path: string) => request(ctx.app).get(`${API}${path}`).set('Authorization', auth);

describe('GET /tickets', () => {
  it('lists the seeded tickets newest first with customer summaries', async () => {
    const res = await get('/tickets?limit=100');
    expect(res.status).toBe(200);
    expect(res.body.pagination).toEqual({ limit: 100, offset: 0, total: 8 });
    const ids = res.body.data.map((t: { ticket_id: string }) => t.ticket_id);
    expect(ids).toHaveLength(8);
    expect(ids[0]).toBe('tkt_9008'); // created 2026-07-02T20:00 (latest)
    expect(ids.at(-1)).toBe('tkt_9003'); // created 2026-06-01 (oldest)
    expect(res.body.data[0]).toMatchObject({
      customer: { customer_id: 'cus_1006', name: 'Arjun Patel', tier: 'standard', verified: true },
      triage: null,
    });
  });

  it('paginates', async () => {
    const page1 = await get('/tickets?limit=3&offset=0');
    const page2 = await get('/tickets?limit=3&offset=3');
    expect(page1.body.data).toHaveLength(3);
    expect(page2.body.data).toHaveLength(3);
    const overlap = page1.body.data.filter((a: { ticket_id: string }) =>
      page2.body.data.some((b: { ticket_id: string }) => b.ticket_id === a.ticket_id),
    );
    expect(overlap).toHaveLength(0);
  });

  it('filters by customer and status', async () => {
    const res = await get('/tickets?customer_id=cus_1001&status=open');
    expect(res.body.data.map((t: { ticket_id: string }) => t.ticket_id).sort()).toEqual([
      'tkt_9001',
      'tkt_9007',
    ]);
  });

  it('rejects invalid filters', async () => {
    const res = await get('/tickets?priority=critical&limit=500');
    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path).sort();
    expect(paths).toEqual(['limit', 'priority']);
  });

  it('never exposes seed evaluation labels', async () => {
    const res = await get('/tickets?limit=100');
    expect(JSON.stringify(res.body)).not.toMatch(/expected_/);
  });
});

describe('GET /tickets/:ticketId', () => {
  it('returns the ticket with linked customer and order context', async () => {
    const res = await get('/tickets/tkt_9001');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ticket_id: 'tkt_9001',
      channel: 'email',
      subject: 'Received damaged earbuds',
      status: 'open',
      created_at: '2026-06-28T04:45:00.000Z',
      triage: null,
      customer: {
        customer_id: 'cus_1001',
        name: 'Aisha Rao',
        tier: 'gold',
        verified: true,
        created_at: '2024-05-14',
        tags: ['loyal_customer', 'high_lifetime_value'],
      },
      order: {
        order_id: 'ord_5001',
        status: 'delivered',
        placed_at: '2026-06-20',
        delivered_at: '2026-06-24',
        eligible_return_until: '2026-07-01',
        total: 8999,
        currency: 'INR',
        payment_status: 'paid',
        tracking_number: 'BLUETRK10001',
        items: [
          {
            sku: 'BG-AIRPODS-01',
            name: 'BlueBuds Air',
            quantity: 1,
            category: 'audio',
            final_sale: false,
          },
        ],
      },
    });
    expect(res.body.body).toBe(
      'Hi, my BlueBuds Air arrived with the left earbud cracked. The package was delivered on June 24. Can I get a replacement?',
    );
    expect(JSON.stringify(res.body)).not.toMatch(/expected_/);
  });

  it('exposes nullable order fields for undelivered orders', async () => {
    const res = await get('/tickets/tkt_9002');
    expect(res.body.order).toMatchObject({
      status: 'in_transit',
      delivered_at: null,
      eligible_return_until: null,
    });
  });

  it('returns 404 for unknown tickets and 400 for malformed ids', async () => {
    const missing = await get('/tickets/tkt_0000');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toMatchObject({
      code: 'NOT_FOUND',
      message: "Ticket 'tkt_0000' was not found",
    });

    const malformed = await get('/tickets/bad%20id');
    expect(malformed.status).toBe(400);
  });
});

describe('POST /tickets', () => {
  const post = (body: object) =>
    request(ctx.app).post(`${API}/tickets`).set('Authorization', auth).send(body);

  it('stores a new ticket and keeps the customer message verbatim', async () => {
    const body = '  My BlueBuds Air arrived with the left earbud cracked.\n\nPlease help!  ';
    const res = await post({
      customer_id: 'cus_1001',
      order_id: 'ord_5001',
      channel: 'email',
      subject: 'Received damaged earbuds',
      body,
    });
    expect(res.status).toBe(201);
    createdTicketIds.push(res.body.ticket_id);
    expect(res.body.ticket_id).toMatch(/^tkt_[0-9a-f]{24}$/);
    expect(res.headers.location).toBe(`${API}/tickets/${res.body.ticket_id}`);
    expect(res.body).toMatchObject({
      status: 'open',
      customer: { customer_id: 'cus_1001' },
      order: { order_id: 'ord_5001' },
    });
    expect(res.body.body).toBe(body);

    const fetched = await get(`/tickets/${res.body.ticket_id}`);
    expect(fetched.body.body).toBe(body);
  });

  it('allows tickets without an order', async () => {
    const res = await post({
      customer_id: 'cus_1002',
      channel: 'chat',
      subject: 'Question',
      body: 'Do you ship to Pune?',
    });
    expect(res.status).toBe(201);
    createdTicketIds.push(res.body.ticket_id);
    expect(res.body.order).toBeNull();
  });

  it('rejects an order that belongs to another customer', async () => {
    const res = await post({
      customer_id: 'cus_1001',
      order_id: 'ord_5002',
      channel: 'email',
      subject: 'x',
      body: 'y',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toMatchObject({ path: 'order_id' });
  });

  it('rejects unknown customers', async () => {
    const res = await post({ customer_id: 'cus_9999', channel: 'email', subject: 'x', body: 'y' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toMatchObject({ path: 'customer_id' });
  });

  it('rejects blank, oversized or NUL-containing text and unknown channels', async () => {
    const cases = [
      { subject: '   ', body: 'ok' },
      { subject: 'x'.repeat(201), body: 'ok' },
      { subject: 'ok', body: 'bad\u0000byte' },
    ];
    for (const fields of cases) {
      const res = await post({ customer_id: 'cus_1001', channel: 'email', ...fields });
      expect(res.status).toBe(400);
    }
    const channel = await post({
      customer_id: 'cus_1001',
      channel: 'fax',
      subject: 'x',
      body: 'y',
    });
    expect(channel.status).toBe(400);
  });
});

describe('customer and order context', () => {
  it('GET /customers/:id returns profile and order summaries', async () => {
    const res = await get('/customers/cus_1005');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      customer_id: 'cus_1005',
      tier: 'gold',
      orders: [
        {
          order_id: 'ord_5005',
          status: 'delivered',
          placed_at: '2025-06-01',
          total: 34999,
          currency: 'INR',
        },
      ],
    });
  });

  it('GET /orders/:id returns items including final-sale flags', async () => {
    const res = await get('/orders/ord_5004');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      order_id: 'ord_5004',
      customer: { customer_id: 'cus_1004' },
      items: [{ sku: 'BG-SOFT-01', category: 'software', final_sale: true }],
    });
  });

  it('returns 404s for unknown customers and orders', async () => {
    expect((await get('/customers/cus_0000')).status).toBe(404);
    expect((await get('/orders/ord_0000')).status).toBe(404);
  });
});

describe('GET /tools', () => {
  it('returns the tool catalog with approval and category rules', async () => {
    const res = await get('/tools');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(6);
    const byName = Object.fromEntries(
      res.body.data.map((t: { tool_name: string }) => [t.tool_name, t]),
    );
    expect(byName.create_replacement_order).toMatchObject({
      risk_level: 'medium',
      requires_human_approval: true,
      allowed_categories: ['refund', 'warranty'],
      required_fields: ['order_id', 'sku', 'reason', 'idempotency_key'],
      max_amount_inr: null,
    });
    expect(byName.issue_coupon.max_amount_inr).toBe(1000);
    expect(byName.escalate_to_human.requires_human_approval).toBe(false);
  });
});
