import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Feedback, RunFeedback } from '../src/api/types';
import { FeedbackWidget } from '../src/features/feedback/FeedbackWidget';
import { mockApi, renderApp, USERS } from './helpers';

const empty: RunFeedback = {
  run_id: 'run_1',
  summary: { count: 0, average_rating: null, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
  data: [],
};

const saved = (rating: number, comment: string | null): Feedback => ({
  feedback_id: 'fb_1',
  run_id: 'run_1',
  run_type: 'draft_reply',
  rating,
  comment,
  user: { id: USERS.agent.id, name: USERS.agent.name, role: 'support_agent' },
  created_at: '2026-12-19T10:00:00Z',
  updated_at: '2026-12-19T10:00:00Z',
});

describe('FeedbackWidget', () => {
  it('saves a star rating with a comment', async () => {
    let stored = empty;
    const { calls } = mockApi(
      {
        'GET /agent-runs/run_1/feedback': () => ({ body: stored }),
        'PUT /agent-runs/run_1/feedback': (_url, init) => {
          const body = JSON.parse(String(init.body)) as { rating: number; comment: string };
          const fb = saved(body.rating, body.comment);
          stored = {
            run_id: 'run_1',
            summary: {
              count: 1,
              average_rating: body.rating,
              distribution: { 1: 0, 2: 1, 3: 0, 4: 0, 5: 0 },
            },
            data: [fb],
          };
          return { body: fb };
        },
      },
      USERS.agent,
    );
    renderApp(<FeedbackWidget runId="run_1" label="Rate this draft" />, { user: USERS.agent });

    await userEvent.click(await screen.findByRole('radio', { name: /2 stars/ }));
    expect(screen.getByText('Needs major changes')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Feedback comment'), 'Missed the final-sale rule');
    await userEvent.click(screen.getByRole('button', { name: 'Save rating' }));

    expect(await screen.findByText('Thanks — feedback saved')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      rating: 2,
      comment: 'Missed the final-sale rule',
    });
    await waitFor(() =>
      expect(screen.getByText('Average 2.0 / 5 from 1 rating')).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Update rating' })).toBeDisabled();
  });

  it('starts from the current user’s saved rating', async () => {
    mockApi(
      {
        'GET /agent-runs/run_1/feedback': () => ({
          body: {
            ...empty,
            data: [saved(4, 'Good')],
            summary: { ...empty.summary, count: 1, average_rating: 4 },
          },
        }),
      },
      USERS.agent,
    );
    renderApp(<FeedbackWidget runId="run_1" label="Rate this triage" />, { user: USERS.agent });
    expect(await screen.findByRole('radio', { name: /4 stars/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByLabelText('Feedback comment')).toHaveValue('Good');
  });

  it('shows API errors', async () => {
    mockApi(
      {
        'GET /agent-runs/run_1/feedback': () => ({ body: empty }),
        'PUT /agent-runs/run_1/feedback': () => ({
          status: 409,
          body: { error: { code: 'CONFLICT', message: 'The run has not finished yet' } },
        }),
      },
      USERS.agent,
    );
    renderApp(<FeedbackWidget runId="run_1" label="Rate this draft" />, { user: USERS.agent });
    await userEvent.click(await screen.findByRole('radio', { name: /5 stars/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save rating' }));
    expect(await screen.findByText('The run has not finished yet')).toBeInTheDocument();
  });
});
