import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { verifyToken } from '@clerk/backend';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import type { Env } from '@/config/env';
import { DatabaseService } from '@/db/database.service';
import { users } from '@/db/schema';
import type { BearerUser } from './bearer-auth.guard';

/**
 * Like BearerAuthGuard but never rejects: sets req.bearerUser when a valid
 * token is present and continues regardless. Used on endpoints where auth is
 * optional (e.g. resident invitation accept — unauthenticated callers get
 * { status: 'signup_required' } instead of a 403).
 */
@Injectable()
export class OptionalBearerAuthGuard implements CanActivate {
  private readonly secretKey: string;

  constructor(
    private readonly db: DatabaseService,
    config: ConfigService<Env>,
  ) {
    this.secretKey = config.get('CLERK_SECRET_KEY', { infer: true })!;
  }

  async canActivate(execCtx: ExecutionContext): Promise<boolean> {
    const req = execCtx.switchToHttp().getRequest<Request & { bearerUser?: BearerUser }>();
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) return true; // no token — allow through

    let clerkUserId: string;
    try {
      const payload = await verifyToken(auth.slice(7), { secretKey: this.secretKey });
      clerkUserId = payload.sub;
    } catch {
      return true; // invalid token — still allow through; service will treat as unauthenticated
    }

    const [user] = await this.db.db
      .select()
      .from(users)
      .where(eq(users.clerkId, clerkUserId))
      .limit(1);
    if (user) req.bearerUser = user;

    return true;
  }
}
