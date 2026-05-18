import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '@/config/env';
import type { RequestContextService } from '@/context/request-context.service';

const { mockEnd, mockClient, mockExecute } = vi.hoisted(() => {
  const mockEnd = vi.fn().mockResolvedValue(undefined);
  const mockClient = Object.assign(vi.fn(), { end: mockEnd });
  const mockExecute = vi.fn().mockResolvedValue([{ '?column?': 1 }]);
  return { mockEnd, mockClient, mockExecute };
});

vi.mock('postgres', () => ({ default: vi.fn(() => mockClient) }));
vi.mock('drizzle-orm/postgres-js', () => ({
  drizzle: vi.fn(() => ({ execute: mockExecute })),
}));

import { DatabaseService } from './database.service';

function makeService(): DatabaseService {
  const mockConfig = {
    get: vi.fn().mockReturnValue('postgresql://user:pass@localhost/test'),
  } as unknown as ConfigService<Env>;
  const mockRequestContext = { get: vi.fn() } as unknown as RequestContextService;
  return new DatabaseService(mockConfig, mockRequestContext);
}

describe('DatabaseService', () => {
  let service: DatabaseService;

  beforeEach(() => {
    vi.clearAllMocks();
    mockExecute.mockResolvedValue([{ '?column?': 1 }]);
    service = makeService();
  });

  it('exposes a db instance after construction', () => {
    expect(service.db).toBeDefined();
  });

  it('onApplicationBootstrap resolves when the SELECT 1 query succeeds', async () => {
    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(mockExecute).toHaveBeenCalledOnce();
  });

  it('onApplicationBootstrap throws when the database is unreachable', async () => {
    mockExecute.mockRejectedValueOnce(new Error('connection refused'));
    const brokenService = makeService();
    await expect(brokenService.onApplicationBootstrap()).rejects.toThrow('connection refused');
  });

  it('onApplicationShutdown ends the postgres client with a 5-second timeout', async () => {
    await service.onApplicationShutdown('SIGTERM');
    expect(mockEnd).toHaveBeenCalledWith({ timeout: 5 });
  });
});
