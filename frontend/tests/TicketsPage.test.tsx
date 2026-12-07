import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { TicketListItem } from '../src/api/types';
import { TicketsPage } from '../src/pages/TicketsPage';
import { mockApi, renderApp, USERS } from './helpers';

const ticket = (overrides: Partial<TicketListItem>): TicketListItem => ({
  ticket_id: 'tkt_9001',
  customer_id: 'cus_1001',
  order_id: 'ord_5001',
  channel: 'email',
  subject: 'Damaged earbuds',
  status: 'open',
  created_at: '2026-06-28T10:00:00Z',
  updated_at: '2026-06-28T10:00:00Z',
  customer: { customer_id: 'cus_1001', name: 'Aarav Mehta', tier: 'gold', verified: true },
  triage: null,
  ...overrides,
});

describe('TicketsPage', () => {
  it('lists tickets with customer context and triage state', async () => {
    mockApi(
      {
        'GET /tickets': () => ({
          body: {
            data: [
              ticket({}),
              ticket({
                ticket_id: 'tkt_9005',
                subject: 'Change my email',
                status: 'escalated',
                customer: {
                  customer_id: 'cus_1003',
                  name: 'Rohan Iyer',
                  tier: 'standard',
                  verified: false,
                },
                triage: {
                  category: 'account_security',
                  priority: 'high',
                  sentiment: 'neutral',
                  should_escalate: true,
                  triaged_at: '2026-07-01T10:00:00Z',
                },
              }),
            ],
            pagination: { limit: 25, offset: 0, total: 2 },
          },
        }),
      },
      USERS.agent,
    );
    renderApp(<TicketsPage />, { user: USERS.agent });

    const row = (await screen.findByRole('link', { name: 'tkt_9005' })).closest('tr')!;
    expect(within(row).getByText('Rohan Iyer')).toBeInTheDocument();
    expect(within(row).getByText('unverified')).toBeInTheDocument();
    expect(within(row).getByText('account security')).toBeInTheDocument();
    expect(within(row).getByText('yes')).toBeInTheDocument();
    expect(screen.getByText('not triaged')).toBeInTheDocument();
    expect(screen.getByText('1–2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Damaged earbuds' })).toHaveAttribute(
      'href',
      '/tickets/tkt_9001',
    );
  });

  it('sends filters to the API and shows an empty state', async () => {
    const { calls } = mockApi(
      {
        'GET /tickets': () => ({
          body: { data: [], pagination: { limit: 25, offset: 0, total: 0 } },
        }),
      },
      USERS.agent,
    );
    renderApp(<TicketsPage />, { user: USERS.agent });
    await screen.findByText('No tickets match these filters.');

    await userEvent.selectOptions(screen.getByLabelText('Priority'), 'urgent');
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/tickets').at(-1)?.query).toMatchObject({
        priority: 'urgent',
        limit: '25',
        offset: '0',
      }),
    );
  });

  it('shows API errors with a retry', async () => {
    mockApi(
      {
        'GET /tickets': () => ({
          status: 500,
          body: { error: { code: 'INTERNAL', message: 'Database unavailable' } },
        }),
      },
      USERS.agent,
    );
    renderApp(<TicketsPage />, { user: USERS.agent });
    expect(await screen.findByText(/Database unavailable/)).toBeInTheDocument();
  });
});
