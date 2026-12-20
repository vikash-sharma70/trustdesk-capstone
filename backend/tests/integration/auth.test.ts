import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { API, USERS, createTestContext } from '../helpers/app.js';
import { TEST_DEMO_PASSWORD } from '../setup/testEnv.js';

const ctx = createTestContext();

afterAll(async () => {
  await ctx.container.db.user.update({ where: { email: USERS.manager }, data: { isActive: true } });
});

describe('POST /auth/login', () => {
  it('issues a bearer token for valid credentials', async () => {
    const res = await request(ctx.app)
      .post(`${API}/auth/login`)
      .send({ email: 'Agent@TrustDesk.local', password: TEST_DEMO_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      token_type: 'Bearer',
      expires_in: 28_800,
      user: { email: USERS.agent, role: 'support_agent' },
    });
    expect(res.body.user.passwordHash).toBeUndefined();

    const claims = jwt.decode(res.body.access_token) as jwt.JwtPayload;
    expect(claims).toMatchObject({
      role: 'support_agent',
      iss: 'trustdesk-api',
      aud: 'trustdesk-clients',
    });
  });

  it('returns the same error for wrong password and unknown user', async () => {
    const wrongPassword = await request(ctx.app)
      .post(`${API}/auth/login`)
      .send({ email: USERS.agent, password: 'nope-nope-nope' });
    const unknownUser = await request(ctx.app)
      .post(`${API}/auth/login`)
      .send({ email: 'ghost@trustdesk.local', password: 'nope-nope-nope' });

    for (const res of [wrongPassword, unknownUser]) {
      expect(res.status).toBe(401);
      expect(res.body.error).toMatchObject({
        code: 'UNAUTHENTICATED',
        message: 'Invalid email or password',
      });
    }
  });

  it('validates the request body', async () => {
    const res = await request(ctx.app).post(`${API}/auth/login`).send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'email' })]),
    );
  });

  it('rate limits repeated login attempts', async () => {
    const limited = createTestContext({ loginRateLimit: { windowMs: 60_000, max: 2 } });
    const attempt = () =>
      request(limited.app)
        .post(`${API}/auth/login`)
        .send({ email: USERS.agent, password: 'bad-password' });
    await attempt();
    await attempt();
    const res = await attempt();
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('does not count successful logins against the limit', async () => {
    const limited = createTestContext({ loginRateLimit: { windowMs: 60_000, max: 2 } });
    for (let i = 0; i < 5; i += 1) {
      const res = await request(limited.app)
        .post(`${API}/auth/login`)
        .send({ email: USERS.agent, password: TEST_DEMO_PASSWORD });
      expect(res.status).toBe(200);
    }
  });
});

describe('protected routes', () => {
  it('rejects requests without a token', async () => {
    const res = await request(ctx.app).get(`${API}/tickets`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects non-bearer schemes, tampered and wrongly signed tokens', async () => {
    const good = await ctx.token('agent');
    const forged = jwt.sign(
      { sub: 'x', role: 'admin' },
      'some-other-secret-that-is-long-enough!!',
      {
        issuer: 'trustdesk-api',
        audience: 'trustdesk-clients',
      },
    );
    for (const header of ['Basic abc', `Bearer ${good}x`, `Bearer ${forged}`]) {
      const res = await request(ctx.app).get(`${API}/tickets`).set('Authorization', header);
      expect(res.status).toBe(401);
    }
  });

  it('rejects tokens using the "none" algorithm', async () => {
    const unsigned = jwt.sign({ sub: 'x', role: 'admin' }, '', {
      algorithm: 'none',
      issuer: 'trustdesk-api',
      audience: 'trustdesk-clients',
    });
    const res = await request(ctx.app)
      .get(`${API}/tickets`)
      .set('Authorization', `Bearer ${unsigned}`);
    expect(res.status).toBe(401);
  });

  it('GET /auth/me returns the principal', async () => {
    const res = await request(ctx.app)
      .get(`${API}/auth/me`)
      .set('Authorization', `Bearer ${await ctx.token('admin')}`);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: USERS.admin, role: 'admin' });
  });

  it('revokes access immediately when a user is deactivated', async () => {
    const token = await ctx.token('manager');
    await ctx.container.db.user.update({
      where: { email: USERS.manager },
      data: { isActive: false },
    });
    const res = await request(ctx.app)
      .get(`${API}/tickets`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });
});
