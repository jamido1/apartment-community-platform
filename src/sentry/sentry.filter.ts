import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Inject,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { BaseExceptionFilter } from '@nestjs/core';
import * as Sentry from '@sentry/node';
import { RequestContextService } from '@/context/request-context.service';

/**
 * Wraps NestJS's default exception handling to forward unexpected errors to Sentry
 * with the tenant context (user_id, org_id) attached as scope tags.
 *
 * HTTP 4xx exceptions are expected client errors and are NOT forwarded to Sentry.
 * HTTP 5xx and non-HTTP exceptions ARE forwarded.
 */
@Catch()
export class SentryExceptionFilter implements ExceptionFilter {
  constructor(
    private readonly requestContext: RequestContextService,
    @Inject(HttpAdapterHost) private readonly httpAdapterHost: HttpAdapterHost,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const isClientError =
      exception instanceof HttpException && exception.getStatus() < 500;

    if (!isClientError) {
      Sentry.withScope((scope) => {
        const ctx = this.requestContext.getOrNull();
        if (ctx) {
          scope.setUser({ id: ctx.userId });
          scope.setTag('org_id', ctx.organizationId);
          scope.setTag('role', ctx.role);
        }
        Sentry.captureException(exception);
      });
    }

    // Delegate response generation to NestJS's built-in handler
    const filter = new BaseExceptionFilter(this.httpAdapterHost.httpAdapter);
    filter.catch(exception, host);
  }
}
