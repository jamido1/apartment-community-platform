import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { RequestContext } from './request-context';

@Injectable()
export class RequestContextService {
  private readonly storage = new AsyncLocalStorage<RequestContext>();

  /**
   * Run `callback` with `ctx` bound to the current async context tree.
   * Everything awaited inside `callback` — including downstream services —
   * can retrieve the same context via `get()`.
   */
  run<T>(ctx: RequestContext, callback: () => T): T {
    return this.storage.run(ctx, callback);
  }

  /**
   * Returns the context for the current request.
   * Throws if called outside a request (e.g. background job without explicit context).
   */
  get(): RequestContext {
    const ctx = this.storage.getStore();
    if (!ctx) {
      throw new Error(
        'RequestContext is not initialised — is this running inside an authenticated request?',
      );
    }
    return ctx;
  }

  /** Returns null when called outside a request context instead of throwing. */
  getOrNull(): RequestContext | null {
    return this.storage.getStore() ?? null;
  }
}
