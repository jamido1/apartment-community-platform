import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NestMiddleware,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClerkClient, verifyToken } from '@clerk/backend';
import { and, eq, sql } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { Env } from '@/config/env';
import { RequestContextService } from '@/context/request-context.service';
import type { OrgRole } from '@/context/request-context';
import { DatabaseService } from '@/db/database.service';
import { organizationMemberships, users } from '@/db/schema';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class AuthMiddleware implements NestMiddleware {
  private readonly logger = new Logger(AuthMiddleware.name);
  private readonly clerkClient: ReturnType<typeof createClerkClient>;
  private readonly clerkSecretKey: string;
  private readonly authorizedParties: string[];

  constructor(
    config: ConfigService<Env>,
    private readonly db: DatabaseService,
    private readonly requestContext: RequestContextService,
  ) {
    this.clerkSecretKey = config.get('CLERK_SECRET_KEY', { infer: true })!;
    this.clerkClient = createClerkClient({ secretKey: this.clerkSecretKey });
    const raw = config.get('CORS_ORIGINS', { infer: true });
    this.authorizedParties = raw ? raw.split(',').map((o) => o.trim()).filter(Boolean) : [];
  }

  async use(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      // ── 1. Extract and verify Clerk session token ───────────────────────────
      const token = this.extractBearerToken(req);
      if (!token) throw new UnauthorizedException('Missing Bearer token');

      let clerkUserId: string;
      try {
        const payload = await verifyToken(token, {
          secretKey: this.clerkSecretKey,
          ...(this.authorizedParties.length > 0 && { authorizedParties: this.authorizedParties }),
        });
        clerkUserId = payload.sub;
      } catch {
        throw new UnauthorizedException('Invalid or expired session token');
      }

      // ── 2. Look up or provision the internal user record ────────────────────
      // The users table has no org-scoped RLS — a user can belong to many orgs.
      let user = await this.db.db
        .select()
        .from(users)
        .where(eq(users.clerkId, clerkUserId))
        .limit(1)
        .then((rows) => rows[0] ?? null);

      if (!user) {
        user = await this.provisionUser(clerkUserId);
      }

      // ── 3. Resolve the active organization ──────────────────────────────────
      const orgId = req.headers['x-organization-id'] as string | undefined;
      if (!orgId) throw new ForbiddenException('X-Organization-Id header is required');
      if (!UUID_RE.test(orgId)) throw new BadRequestException('X-Organization-Id must be a valid UUID');

      // ── 4. Verify active membership (run within a tx to satisfy RLS) ─────────
      // We temporarily set app.current_org_id so that the RLS policy on
      // organization_memberships allows the SELECT.
      const membership = await this.db.db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT set_config('app.current_org_id', ${orgId}, true)`,
        );
        return tx
          .select()
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.userId, user!.id),
              eq(organizationMemberships.organizationId, orgId),
              eq(organizationMemberships.status, 'active'),
            ),
          )
          .limit(1)
          .then((rows) => rows[0] ?? null);
      });

      if (!membership) {
        this.logger.warn({ userId: user.id, orgId }, 'Membership check failed');
        throw new ForbiddenException('You do not have access to this organization');
      }

      // ── 5. Bind tenant context to the async context tree ────────────────────
      this.requestContext.run(
        {
          userId: user.id,
          clerkUserId,
          organizationId: orgId,
          role: membership.orgRole as OrgRole,
          isSystemOwner: user.isSystemOwner,
        },
        () => next(),
      );
    } catch (err) {
      next(err);
    }
  }

  private extractBearerToken(req: Request): string | null {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) return null;
    return auth.slice(7);
  }

  private async provisionUser(clerkUserId: string) {
    const clerkUser = await this.clerkClient.users.getUser(clerkUserId);
    const email = clerkUser.emailAddresses[0]?.emailAddress ?? '';
    const name =
      [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ') || email;

    // INSERT ... ON CONFLICT DO NOTHING handles concurrent first-login requests safely.
    await this.db.db
      .insert(users)
      .values({ clerkId: clerkUserId, email, name })
      .onConflictDoNothing();

    const [user] = await this.db.db
      .select()
      .from(users)
      .where(eq(users.clerkId, clerkUserId))
      .limit(1);

    return user!;
  }
}
