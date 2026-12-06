import type { Express } from 'express';
import request from 'supertest';
import { createApp, type AppOptions } from '../../src/app.js';
import { createContainer, type Container, type ContainerOverrides } from '../../src/container.js';
import { TEST_DEMO_PASSWORD } from '../setup/testEnv.js';

export const API = '/api/v1';

export const USERS = {
  agent: 'agent@trustdesk.local',
  manager: 'manager@trustdesk.local',
  admin: 'admin@trustdesk.local',
} as const;

export type DemoRole = keyof typeof USERS;

export interface TestContext {
  app: Express;
  container: Container;
  /** Cached bearer token per demo role. */
  token(role?: DemoRole): Promise<string>;
}

export function createTestContext(
  options: AppOptions = {},
  overrides: ContainerOverrides = {},
): TestContext {
  const container = createContainer(overrides);
  const app = createApp(container, options);
  const tokens = new Map<DemoRole, string>();

  return {
    app,
    container,
    async token(role: DemoRole = 'agent') {
      const cached = tokens.get(role);
      if (cached) return cached;
      const res = await request(app)
        .post(`${API}/auth/login`)
        .send({ email: USERS[role], password: TEST_DEMO_PASSWORD });
      if (res.status !== 200) throw new Error(`login failed for ${role}: ${res.status}`);
      const token = res.body.access_token as string;
      tokens.set(role, token);
      return token;
    },
  };
}
