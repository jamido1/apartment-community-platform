/**
 * Verifies that withTenantContext() opens a transaction and injects the correct
 * SET LOCAL configuration variables before invoking the callback.
 *
 * These tests do NOT require a real database. Cross-tenant RLS isolation must be
 * verified manually (or in a dedicated integration suite) after applying the
 * 0001_rls_foundation.sql migration against a live PostgreSQL instance.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '@/config/env';
import type { RequestContextService } from '@/context/request-context.service';
import type { RequestContext } from '@/context/request-context';

const { capturedExecuteSqls, mockExecute, mockTransaction } = vi.hoisted(() => {
  const capturedExecuteSqls: string[] = [];
  const mockExecute = vi.fn().mockImplementation((query: { queryChunks?: { value: string }[] }) => {
    const text = query?.queryChunks?.map((c) => c.value).join('') ?? String(query);
    capturedExecuteSqls.push(text);
    return Promise.resolve([]);
  });
  const mockTransaction = vi.fn();
  return { capturedExecuteSqls, mockExecute, mockTransaction };
});

vi.mock('postgres', () => ({ default: vi.fn(() => Object.assign(vi.fn(), { end: vi.fn() })) }));

vi.mock('drizzle-orm/postgres-js', () => ({
  drizzle: vi.fn(() => ({
    execute: mockExecute,
    transaction: mockTransaction,
  })),
}));

import { DatabaseService } from './database.service';

const CTX: RequestContext = {
  userId: 'user-uuid-abc',
  clerkUserId: 'clerk_abc',
  organizationId: 'org-uuid-xyz',
  role: 'admin',
  isSystemOwner: false,
};

function makeService() {
  const config = { get: vi.fn().mockReturnValue('postgresql://localhost/test') } as unknown as ConfigService<Env>;
  const requestContext = { get: vi.fn().mockReturnValue(CTX) } as unknown as RequestContextService;
  return new DatabaseService(config, requestContext);
}

describe('DatabaseService.withTenantContext', () => {
  let service: DatabaseService;

  beforeEach(() => {
    vi.clearAllMocks();
    capturedExecuteSqls.length = 0;
    service = makeService();
  });

  it('opens a transaction and sets both app.current_user_id and app.current_org_id', async () => {
    mockTransaction.mockImplementation(async (cb: (tx: unknown) => unknown) => {
      const txExecute = vi.fn().mockImplementation((q: unknown) => {
        capturedExecuteSqls.push(JSON.stringify(q));
        return Promise.resolve([]);
      });
      return cb({ execute: txExecute });
    });

    await service.withTenantContext(async () => 'done');

    expect(mockTransaction).toHaveBeenCalledOnce();
    const captured = capturedExecuteSqls.join(' ');
    expect(captured).toContain('app.current_user_id');
    expect(captured).toContain('app.current_org_id');
  });

  it('passes the userId and organizationId from RequestContext into the query', async () => {
    let capturedChunks: unknown[] = [];
    mockTransaction.mockImplementation(async (cb: (tx: unknown) => unknown) => {
      const txExecute = vi.fn().mockImplementation((q: { queryChunks?: unknown[] }) => {
        capturedChunks = q?.queryChunks ?? [];
        return Promise.resolve([]);
      });
      return cb({ execute: txExecute });
    });

    await service.withTenantContext(async () => undefined);

    expect(capturedChunks).toContain(CTX.userId);
    expect(capturedChunks).toContain(CTX.organizationId);
  });

  it('returns the value produced by the callback', async () => {
    mockTransaction.mockImplementation(async (cb: (tx: unknown) => unknown) =>
      cb({ execute: vi.fn().mockResolvedValue([]) }),
    );

    const result = await service.withTenantContext(async () => 42);
    expect(result).toBe(42);
  });

  it('throws if RequestContext is not set', async () => {
    const config = { get: vi.fn().mockReturnValue('postgresql://localhost/test') } as unknown as ConfigService<Env>;
    const requestContext = {
      get: vi.fn().mockImplementation(() => {
        throw new Error('RequestContext is not initialised');
      }),
    } as unknown as RequestContextService;
    const svc = new DatabaseService(config, requestContext);

    await expect(svc.withTenantContext(async () => undefined)).rejects.toThrow(
      'RequestContext is not initialised',
    );
  });
});
