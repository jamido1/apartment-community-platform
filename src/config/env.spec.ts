import { describe, it, expect } from 'vitest';
import { validateEnv } from './env';

const REQUIRED = {
  NODE_ENV: 'test',
  APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://user:pass@localhost/db',
  CLERK_SECRET_KEY: 'sk_test_xxxx',
};

describe('validateEnv', () => {
  it('accepts a valid env object', () => {
    const result = validateEnv(REQUIRED);
    expect(result.NODE_ENV).toBe('test');
    expect(result.PORT).toBe(3000);
  });

  it('coerces PORT to a number', () => {
    const result = validateEnv({ ...REQUIRED, PORT: '4000' });
    expect(result.PORT).toBe(4000);
  });

  it('defaults PORT to 3000 when not set', () => {
    const result = validateEnv(REQUIRED);
    expect(result.PORT).toBe(3000);
  });

  it('throws when DATABASE_URL is missing', () => {
    const { DATABASE_URL: _omit, ...rest } = REQUIRED;
    expect(() => validateEnv(rest)).toThrow('Environment validation failed');
  });

  it('throws when CLERK_SECRET_KEY is missing', () => {
    const { CLERK_SECRET_KEY: _omit, ...rest } = REQUIRED;
    expect(() => validateEnv(rest)).toThrow('Environment validation failed');
  });

  it('throws when APP_URL is not a valid URL', () => {
    expect(() => validateEnv({ ...REQUIRED, APP_URL: 'not-a-url' })).toThrow(
      'Environment validation failed',
    );
  });

  it('rejects unknown NODE_ENV values', () => {
    expect(() => validateEnv({ ...REQUIRED, NODE_ENV: 'staging' })).toThrow(
      'Environment validation failed',
    );
  });
});
