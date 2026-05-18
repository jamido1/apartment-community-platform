import { describe, it, expect } from 'vitest';
import { RequestContextService } from './request-context.service';
import type { RequestContext } from './request-context';

const CTX: RequestContext = {
  userId: 'user-uuid-1',
  clerkUserId: 'clerk_abc',
  organizationId: 'org-uuid-1',
  role: 'admin',
  isSystemOwner: false,
};

describe('RequestContextService', () => {
  it('returns context set by run() for synchronous calls within the callback', () => {
    const svc = new RequestContextService();
    svc.run(CTX, () => {
      expect(svc.get()).toEqual(CTX);
    });
  });

  it('propagates context through async callbacks', async () => {
    const svc = new RequestContextService();
    await new Promise<void>((resolve) => {
      svc.run(CTX, async () => {
        await Promise.resolve(); // yield to event loop
        expect(svc.get()).toEqual(CTX);
        resolve();
      });
    });
  });

  it('isolates context between concurrent async chains', async () => {
    const svc = new RequestContextService();
    const ctxA: RequestContext = { ...CTX, userId: 'user-A', organizationId: 'org-A' };
    const ctxB: RequestContext = { ...CTX, userId: 'user-B', organizationId: 'org-B' };

    const resultA = new Promise<string>((resolve) => {
      svc.run(ctxA, async () => {
        await new Promise((r) => setTimeout(r, 10));
        resolve(svc.get().userId);
      });
    });

    const resultB = new Promise<string>((resolve) => {
      svc.run(ctxB, async () => {
        await new Promise((r) => setTimeout(r, 5));
        resolve(svc.get().userId);
      });
    });

    const [a, b] = await Promise.all([resultA, resultB]);
    expect(a).toBe('user-A');
    expect(b).toBe('user-B');
  });

  it('throws when get() is called outside a run() callback', () => {
    const svc = new RequestContextService();
    expect(() => svc.get()).toThrow('RequestContext is not initialised');
  });

  it('getOrNull() returns null outside a run() callback', () => {
    const svc = new RequestContextService();
    expect(svc.getOrNull()).toBeNull();
  });

  it('getOrNull() returns the context inside a run() callback', () => {
    const svc = new RequestContextService();
    svc.run(CTX, () => {
      expect(svc.getOrNull()).toEqual(CTX);
    });
  });
});
