import { describe, expect, it, vi } from 'vitest';
import { ApiError, errorMessage, request, session } from '../src/api/client';
import { mockApi } from './helpers';

describe('API client', () => {
  it('sends the bearer token and JSON body', async () => {
    const { calls } = mockApi({
      'POST /tickets/tkt_1/triage': () => ({ status: 201, body: { ok: true } }),
    });
    session.set('abc');
    const res = await request<{ ok: boolean }>('/tickets/tkt_1/triage', {
      method: 'POST',
      body: {},
    });
    expect(res).toMatchObject({ status: 201, data: { ok: true } });
    expect(calls[0]).toMatchObject({ method: 'POST', auth: 'Bearer abc', body: {} });
    expect(sessionStorage.getItem('trustdesk.session')).toBe('abc');
  });

  it('turns error responses into ApiError with field details', async () => {
    mockApi({
      'POST /tool-actions': () => ({
        status: 400,
        body: {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Request validation failed',
            details: [{ path: 'payload.idempotency_key', message: 'is required' }],
            request_id: 'req-1',
          },
        },
      }),
    });
    const error = await request('/tool-actions', { method: 'POST', body: {} }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', requestId: 'req-1' });
    expect(errorMessage(error)).toBe(
      'Request validation failed (payload.idempotency_key: is required)',
    );
  });

  it('logs out when the API rejects the token', async () => {
    mockApi({
      'GET /tickets': () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'expired' } },
      }),
    });
    const onUnauthorized = vi.fn();
    session.set('expired');
    session.onUnauthorized(onUnauthorized);
    await expect(request('/tickets')).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledOnce();
    session.onUnauthorized(null);
  });

  it('reports network failures clearly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(request('/tickets')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
});
