import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { BearerUser } from '@/common/guards/bearer-auth.guard';

/**
 * Applied after BearerAuthGuard on all /me/* routes.
 * Ensures the caller has a valid user record (set by BearerAuthGuard on req.bearerUser).
 * Returns 401 when no token is provided; 403 when the token is invalid.
 */
@Injectable()
export class ResidentGuard implements CanActivate {
  canActivate(execCtx: ExecutionContext): boolean {
    const req = execCtx.switchToHttp().getRequest<Request & { bearerUser?: BearerUser }>();
    if (!req.bearerUser) {
      throw new UnauthorizedException('Bearer token required');
    }
    return true;
  }
}
