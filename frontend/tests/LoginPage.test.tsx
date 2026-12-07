import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { LoginPage } from '../src/pages/LoginPage';
import { mockApi, renderApp, USERS } from './helpers';

const routes = (
  <Routes>
    <Route path="/login" element={<LoginPage />} />
    <Route path="/tickets" element={<p>ticket queue</p>} />
  </Routes>
);

describe('LoginPage', () => {
  it('signs in with a demo account and stores the token', async () => {
    const { calls } = mockApi({
      'POST /auth/login': () => ({
        body: {
          access_token: 'jwt-1',
          token_type: 'Bearer',
          expires_in: 3600,
          user: USERS.manager,
        },
      }),
    });
    renderApp(routes, { path: '/login' });

    await userEvent.click(screen.getByRole('button', { name: 'Support manager' }));
    await userEvent.type(screen.getByLabelText('Password'), 'secret-pass');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('ticket queue')).toBeInTheDocument();
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/auth/login',
      body: { email: 'manager@trustdesk.local', password: 'secret-pass' },
    });
    expect(sessionStorage.getItem('trustdesk.session')).toBe('jwt-1');
  });

  it('shows the API error on bad credentials', async () => {
    mockApi({
      'POST /auth/login': () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Invalid email or password' } },
      }),
    });
    renderApp(routes, { path: '/login' });

    await userEvent.type(screen.getByLabelText('Password'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(screen.queryByText('ticket queue')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('trustdesk.session')).toBeNull();
  });

  it('restores a stored session through /auth/me', async () => {
    mockApi({}, USERS.agent);
    renderApp(routes, { path: '/login', user: USERS.agent });
    await waitFor(() => expect(screen.getByText('ticket queue')).toBeInTheDocument());
  });
});
