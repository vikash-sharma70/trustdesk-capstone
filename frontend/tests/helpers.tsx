import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { session } from '../src/api/client';
import type { User } from '../src/api/types';
import { AuthProvider, useAuth } from '../src/auth/AuthContext';
import { DocumentViewerProvider } from '../src/components/DocumentViewer';
import { ToastProvider } from '../src/components/toast';

export const USERS: Record<'agent' | 'manager' | 'admin', User> = {
  agent: {
    id: 'u-agent',
    email: 'agent@trustdesk.local',
    name: 'Asha Agent',
    role: 'support_agent',
  },
  manager: {
    id: 'u-manager',
    email: 'manager@trustdesk.local',
    name: 'Mo Manager',
    role: 'support_manager',
  },
  admin: { id: 'u-admin', email: 'admin@trustdesk.local', name: 'Ada Admin', role: 'admin' },
};

type Handler = (
  url: URL,
  init: RequestInit,
) => { status?: number; body?: unknown; headers?: Record<string, string> };

/** Stubs fetch with a route table: `'POST /tool-actions/act_1/execute': () => ({ body })`. */
export function mockApi(routes: Record<string, Handler>, user?: User) {
  const calls: Array<{
    method: string;
    path: string;
    query: Record<string, string>;
    body: unknown;
    auth: string | null;
  }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://localhost');
    const method = init.method ?? 'GET';
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const headers = new Headers(init.headers);
    calls.push({
      method,
      path,
      query: Object.fromEntries(url.searchParams),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      auth: headers.get('Authorization'),
    });
    const handler: Handler | undefined =
      routes[`${method} ${path}`] ??
      (user && path === '/auth/me' ? () => ({ body: { user } }) : undefined);
    if (!handler)
      return new Response(
        JSON.stringify({ error: { code: 'NOT_FOUND', message: `no mock for ${method} ${path}` } }),
        { status: 404 },
      );
    const result = handler(url, init);
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status ?? 200,
      headers: { 'Content-Type': 'application/json', ...result.headers },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

function WhenSignedIn({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user ? <>{children}</> : null;
}

/** Renders inside the app's providers, signed in as `user` (restored via a mocked /auth/me). */
export function renderApp(
  ui: ReactNode,
  { user, path = '/' }: { user?: User; path?: string } = {},
) {
  if (user) session.set('test-token');
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <ToastProvider>
          <AuthProvider>
            <DocumentViewerProvider>
              {user ? <WhenSignedIn>{ui}</WhenSignedIn> : ui}
            </DocumentViewerProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
