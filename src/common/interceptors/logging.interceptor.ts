import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { Observable } from 'rxjs';
import { RequestContextService } from '@/context/request-context.service';

/**
 * Binds user_id and org_id from the request context into the per-request pino
 * logger so that every log entry emitted during that request carries these fields.
 * Runs after auth middleware has set the context.
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  constructor(
    @InjectPinoLogger(LoggingInterceptor.name) private readonly logger: PinoLogger,
    private readonly requestContext: RequestContextService,
  ) {}

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const ctx = this.requestContext.getOrNull();
    if (ctx) {
      this.logger.assign({ user_id: ctx.userId, org_id: ctx.organizationId });
    }
    return next.handle();
  }
}
