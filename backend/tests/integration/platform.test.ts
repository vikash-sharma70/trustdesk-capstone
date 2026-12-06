import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { API, createTestContext } from '../helpers/app.js';

const ctx = createTestContext();

describe('health probes', () => {
  it('GET /health reports liveness', async () => {
    const res = await request(ctx.app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', service: 'trustdesk-api' });
  });

  it('GET /health/ready checks the database', async () => {
    const res = await request(ctx.app).get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready', checks: { database: 'ok' } });
  });

  it('is also reachable under the API prefix without auth', async () => {
    expect((await request(ctx.app).get(`${API}/health`)).status).toBe(200);
  });
});

describe('cross-cutting HTTP behaviour', () => {
  it('sets security headers and hides the framework', async () => {
    const res = await request(ctx.app).get('/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  it('generates a request id, or echoes a well-formed inbound one', async () => {
    const generated = await request(ctx.app).get('/health');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);

    const echoed = await request(ctx.app).get('/health').set('X-Request-Id', 'trace-abc-12345');
    expect(echoed.headers['x-request-id']).toBe('trace-abc-12345');

    const unsafe = await request(ctx.app).get('/health').set('X-Request-Id', 'bad id<script>');
    expect(unsafe.headers['x-request-id']).not.toBe('bad id<script>');
  });

  it('returns a JSON 404 for unknown routes', async () => {
    const res = await request(ctx.app).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND' });
    expect(res.body.error.request_id).toBeTruthy();
  });

  it('rejects malformed JSON with a validation error', async () => {
    const res = await request(ctx.app)
      .post(`${API}/auth/login`)
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Malformed JSON body',
    });
  });

  it('rejects oversized bodies with 413', async () => {
    const res = await request(ctx.app)
      .post(`${API}/auth/login`)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(1_100_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('answers CORS preflight only for allowed origins', async () => {
    const allowed = await request(ctx.app)
      .options(`${API}/tickets`)
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'GET');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const denied = await request(ctx.app)
      .options(`${API}/tickets`)
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'GET');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('enforces the API rate limit', async () => {
    const limited = createTestContext({ rateLimit: { windowMs: 60_000, max: 2 } });
    await request(limited.app).get(`${API}/health`);
    await request(limited.app).get(`${API}/health`);
    const res = await request(limited.app).get(`${API}/health`);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.headers['ratelimit-policy']).toBeDefined();
  });
});
