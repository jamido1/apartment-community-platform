import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  return { ...actual, sql: vi.fn(() => ({ queryChunks: [{ value: ['SELECT 1'] }] })) };
});

const mockExecute = vi.fn();

import { HealthController } from './health.controller';

function makeController() {
  return new HealthController({
    db: { execute: mockExecute },
  } as never);
}

describe('HealthController', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('returns { status: ok, db: ok } when DB responds', async () => {
    mockExecute.mockResolvedValue([{ '?column?': 1 }]);
    const result = await makeController().check();
    expect(result.status).toBe('ok');
    expect(result.db).toBe('ok');
    expect(typeof result.uptime).toBe('number');
  });

  it('throws ServiceUnavailableException when the DB query fails', async () => {
    mockExecute.mockRejectedValue(new Error('connection refused'));
    await expect(makeController().check()).rejects.toThrow(ServiceUnavailableException);
  });
});
