import { describe, expect, it } from 'vitest';
import { durationToSeconds } from '../../src/modules/auth/auth.service.js';
import { hashPassword, verifyPassword } from '../../src/modules/auth/password.js';

describe('durationToSeconds', () => {
  it.each([
    ['30s', 30],
    ['15m', 900],
    ['8h', 28_800],
    ['1d', 86_400],
  ])('%s -> %i', (input, expected) => {
    expect(durationToSeconds(input)).toBe(expected);
  });

  it('rejects unsupported formats', () => {
    expect(() => durationToSeconds('8 hours')).toThrow();
  });
});

describe('password hashing', () => {
  it('verifies the right password and rejects others', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).not.toContain('correct');
    expect(await verifyPassword('correct horse battery', hash)).toBe(true);
    expect(await verifyPassword('wrong', hash)).toBe(false);
  });
});
