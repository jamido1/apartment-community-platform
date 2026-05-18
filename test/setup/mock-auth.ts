import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { RequestContextService } from '@/context/request-context.service';
import type { RequestContext } from '@/context/request-context';
import {
  TOKENS,
  TEST_ORG_ID,
  TEST_USER_ID,
  TEST_USER2_ID,
  testUser,
} from './fixtures';

const TOKEN_CTX: Record<string, RequestContext> = {
  [TOKENS.owner]: {
    userId: TEST_USER_ID,
    clerkUserId: 'clerk-owner',
    organizationId: TEST_ORG_ID,
    role: 'owner',
    isSystemOwner: false,
  },
  [TOKENS.admin]: {
    userId: TEST_USER2_ID,
    clerkUserId: 'clerk-admin',
    organizationId: TEST_ORG_ID,
    role: 'admin',
    isSystemOwner: false,
  },
  [TOKENS.staff]: {
    userId: TEST_USER2_ID,
    clerkUserId: 'clerk-staff',
    organizationId: TEST_ORG_ID,
    role: 'staff',
    isSystemOwner: false,
  },
};

@Injectable()
export class MockAuthMiddleware implements NestMiddleware {
  constructor(private readonly requestContextService: RequestContextService) {}

  use(req: Request, _res: Response, next: NextFunction): void {
    const token = req.headers.authorization?.slice(7);
    const ctx = TOKEN_CTX[token ?? ''];
    if (!ctx) {
      next(new UnauthorizedException('Missing or invalid Bearer token'));
      return;
    }
    this.requestContextService.run(ctx, () => next());
  }
}

export const mockBearerAuthGuard = {
  canActivate(execCtx: ExecutionContext): boolean {
    const req = execCtx
      .switchToHttp()
      .getRequest<Request & { bearerUser?: typeof testUser }>();
    const token = req.headers.authorization?.slice(7);
    if (token === TOKENS.bearer) {
      req.bearerUser = testUser;
      return true;
    }
    return false;
  },
};

export const mockSystemOwnerGuard = {
  canActivate(execCtx: ExecutionContext): boolean {
    const req = execCtx
      .switchToHttp()
      .getRequest<Request & { systemUser?: typeof testUser & { isSystemOwner: boolean } }>();
    const token = req.headers.authorization?.slice(7);
    if (token === TOKENS.sysOwner) {
      req.systemUser = { ...testUser, isSystemOwner: true };
      return true;
    }
    return false;
  },
};
