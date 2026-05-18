import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { verifyToken } from '@clerk/backend';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import type { Env } from '@/config/env';
import { DatabaseService } from '@/db/database.service';
import { users } from '@/db/schema';

export type SystemUser = typeof users.$inferSelect;

@Injectable()
export class SystemOwnerGuard implements CanActivate {
  private readonly secretKey: string;

  constructor(
    private readonly db: DatabaseService,
    config: ConfigService<Env>,
  ) {
    this.secretKey = config.get('CLERK_SECRET_KEY', { infer: true })!;
  }

  async canActivate(execCtx: ExecutionContext): Promise<boolean> {
    const req = execCtx.switchToHttp().getRequest<Request & { systemUser?: SystemUser }>();
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) return false;

    let clerkUserId: string;
    try {
      const payload = await verifyToken(auth.slice(7), { secretKey: this.secretKey });
      clerkUserId = payload.sub;
    } catch {
      return false;
    }

    const [user] = await this.db.db.select().from(users).where(eq(users.clerkId, clerkUserId)).limit(1);
    if (!user?.isSystemOwner) return false;

    req.systemUser = user;
    return true;
  }
}
