import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '@/config/env';

const { mockVerifyToken, mockGetUser } = vi.hoisted(() => ({
  mockVerifyToken: vi.fn(),
  mockGetUser: vi.fn(),
}));

vi.mock('@clerk/backend', () => ({
  createClerkClient: vi.fn(() => ({ users: { getUser: mockGetUser } })),
  verifyToken: mockVerifyToken,
}));

import { AuthMiddleware } from './auth.middleware';

const mockDbSelect = vi.fn();
const mockDbInsert = vi.fn();
const mockTransaction = vi.fn();
const mockDb = {
  db: {
    select: mockDbSelect,
    insert: mockDbInsert,
    transaction: mockTransaction,
  },
};

const mockRun = vi.fn();
const mockRequestContext = { run: mockRun };

function makeMiddleware() {
  const mockConfig = {
    get: vi.fn().mockReturnValue('sk_test_xxxx'),
  } as unknown as ConfigService<Env>;
  return new AuthMiddleware(
    mockConfig,
    mockDb as never,
    mockRequestContext as never,
  );
}

function makeReq(overrides: Partial<Request> = {}): Request {
  return {
    headers: { authorization: 'Bearer valid.jwt.token', 'x-organization-id': '00000000-0000-0000-0000-000000000001' },
    ...overrides,
  } as unknown as Request;
}

const fakeNext = vi.fn() as unknown as NextFunction;

describe('AuthMiddleware', () => {
  let middleware: AuthMiddleware;

  beforeEach(() => {
    vi.clearAllMocks();
    middleware = makeMiddleware();

    mockVerifyToken.mockResolvedValue({ sub: 'clerk_user_123' });

    const thenFn = vi.fn().mockImplementation((cb: (rows: unknown[]) => unknown) =>
      Promise.resolve(cb([{ id: 'user-uuid-1', clerkId: 'clerk_user_123' }])),
    );
    const limitFn = vi.fn().mockReturnValue({ then: thenFn });
    const whereFn = vi.fn().mockReturnValue({ limit: limitFn });
    const fromFn = vi.fn().mockReturnValue({ where: whereFn });
    mockDbSelect.mockReturnValue({ from: fromFn });

    const txThenFn = vi.fn().mockImplementation((cb: (rows: unknown[]) => unknown) =>
      Promise.resolve(
        cb([{ id: 'mem-1', userId: 'user-uuid-1', organizationId: '00000000-0000-0000-0000-000000000001', orgRole: 'admin', status: 'active' }]),
      ),
    );
    const txLimitFn = vi.fn().mockReturnValue({ then: txThenFn });
    const txWhereFn = vi.fn().mockReturnValue({ limit: txLimitFn });
    const txFromFn = vi.fn().mockReturnValue({ where: txWhereFn });
    const txExecuteFn = vi.fn().mockResolvedValue(undefined);
    const txSelectFn = vi.fn().mockReturnValue({ from: txFromFn });
    mockTransaction.mockImplementation((cb: (tx: unknown) => unknown) =>
      cb({ execute: txExecuteFn, select: txSelectFn }),
    );

    mockRun.mockImplementation((_ctx: unknown, cb: () => void) => cb());
  });

  it('passes 401 to next() when Authorization header is missing', async () => {
    const req = makeReq({ headers: { 'x-organization-id': '00000000-0000-0000-0000-000000000001' } });
    await middleware.use(req, {} as Response, fakeNext);
    expect(fakeNext).toHaveBeenCalledWith(expect.any(UnauthorizedException));
  });

  it('passes 401 to next() when the token fails Clerk verification', async () => {
    mockVerifyToken.mockRejectedValueOnce(new Error('token expired'));
    await middleware.use(makeReq(), {} as Response, fakeNext);
    expect(fakeNext).toHaveBeenCalledWith(expect.any(UnauthorizedException));
  });

  it('passes 403 to next() when X-Organization-Id header is missing', async () => {
    const req = makeReq({ headers: { authorization: 'Bearer valid.jwt.token' } });
    await middleware.use(req, {} as Response, fakeNext);
    expect(fakeNext).toHaveBeenCalledWith(expect.any(ForbiddenException));
  });

  it('passes 403 to next() when the user has no membership in the requested org', async () => {
    const txThenFn = vi.fn().mockImplementation((cb: (rows: unknown[]) => unknown) =>
      Promise.resolve(cb([])),
    );
    const txLimitFn = vi.fn().mockReturnValue({ then: txThenFn });
    const txWhereFn = vi.fn().mockReturnValue({ limit: txLimitFn });
    const txFromFn = vi.fn().mockReturnValue({ where: txWhereFn });
    mockTransaction.mockImplementation((cb: (tx: unknown) => unknown) =>
      cb({ execute: vi.fn().mockResolvedValue(undefined), select: vi.fn().mockReturnValue({ from: txFromFn }) }),
    );

    await middleware.use(makeReq(), {} as Response, fakeNext);
    expect(fakeNext).toHaveBeenCalledWith(expect.any(ForbiddenException));
  });

  it('calls next() with no arguments when auth succeeds', async () => {
    await middleware.use(makeReq(), {} as Response, fakeNext);
    expect(fakeNext).toHaveBeenCalledWith();
  });

  it('sets request context with correct userId, orgId, and role', async () => {
    await middleware.use(makeReq(), {} as Response, fakeNext);
    expect(mockRun).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-uuid-1',
        organizationId: '00000000-0000-0000-0000-000000000001',
        role: 'admin',
      }),
      expect.any(Function),
    );
  });

  it('provisions a new user on first login when clerk_id is not in DB', async () => {
    const thenFn = vi.fn().mockImplementation((cb: (rows: unknown[]) => unknown) =>
      Promise.resolve(cb([])),
    );
    const limitFn = vi.fn().mockReturnValue({ then: thenFn });
    const whereFn = vi.fn().mockReturnValue({ limit: limitFn });
    const fromFn = vi.fn().mockReturnValue({ where: whereFn });
    mockDbSelect.mockReturnValueOnce({ from: fromFn });

    mockGetUser.mockResolvedValue({
      emailAddresses: [{ emailAddress: 'new@test.com' }],
      firstName: 'New',
      lastName: 'User',
    });

    const returningFn = vi.fn().mockResolvedValue([{ id: 'user-uuid-new', clerkId: 'clerk_user_123' }]);
    const valuesFn = vi.fn().mockReturnValue({ returning: returningFn });
    mockDbInsert.mockReturnValue({ values: valuesFn });

    await middleware.use(makeReq(), {} as Response, fakeNext);
    expect(mockDbInsert).toHaveBeenCalled();
  });
});
