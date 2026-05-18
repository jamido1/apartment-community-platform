import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { Env } from '@/config/env';
import { RequestContextService } from '@/context/request-context.service';
import * as schema from './schema';

export type DrizzleDB = PostgresJsDatabase<typeof schema>;

@Injectable()
export class DatabaseService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly client: ReturnType<typeof postgres>;
  readonly db: DrizzleDB;

  constructor(
    config: ConfigService<Env>,
    private readonly requestContext: RequestContextService,
  ) {
    const url = config.get('DATABASE_URL', { infer: true })!;
    this.client = postgres(url, {
      max: 10,
      idle_timeout: 30,
      connect_timeout: 10,
    });
    this.db = drizzle(this.client, { schema });
  }

  /**
   * Opens a transaction, sets SET LOCAL tenant context vars, then calls `callback`.
   * Every repository method that touches tenanted tables must use this wrapper so that
   * Postgres RLS policies can read current_setting('app.current_user_id') etc.
   */
  /**
   * Opens a transaction with only user context (no org context). Used by resident-side
   * endpoints where the caller has a Clerk JWT but no X-Organization-Id header.
   * RLS policies on resident tables accept either org context OR user context.
   */
  async withResidentContext<T>(userId: string, callback: (tx: DrizzleDB) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('app.current_user_id', ${userId}, true),
                   set_config('app.current_org_id', '', true)`,
      );
      return callback(tx as unknown as DrizzleDB);
    });
  }

  async withTenantContext<T>(callback: (tx: DrizzleDB) => Promise<T>): Promise<T> {
    const ctx = this.requestContext.get();
    return this.db.transaction(async (tx) => {
      // SET LOCAL makes the settings visible only within this transaction
      await tx.execute(
        sql`SELECT set_config('app.current_user_id', ${ctx.userId}, true),
                   set_config('app.current_org_id', ${ctx.organizationId}, true)`,
      );
      return callback(tx as unknown as DrizzleDB);
    });
  }

  /**
   * Opens a transaction with explicit org + user context. Used by Inngest jobs and
   * resident-side writes where the org_id is known but not in the request context.
   */
  async withOrgContext<T>(orgId: string, userId: string, callback: (tx: DrizzleDB) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('app.current_user_id', ${userId}, true),
                   set_config('app.current_org_id', ${orgId}, true)`,
      );
      return callback(tx as unknown as DrizzleDB);
    });
  }

  /**
   * Opens a transaction with a sentinel user_id of 'system' and no org context.
   * Used exclusively by Inngest background jobs that run outside any HTTP request.
   * The corresponding listing_select_system / listing_update_system RLS policies
   * on the listings table match this sentinel.  Never use for user-scoped queries.
   */
  async withSystemContext<T>(callback: (tx: DrizzleDB) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('app.current_user_id', 'system', true),
                   set_config('app.current_org_id', '', true)`,
      );
      return callback(tx as unknown as DrizzleDB);
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.db.execute(sql`SELECT 1`);
      this.logger.log('Database connection established');
    } catch (err) {
      this.logger.error('Database connectivity check failed — application cannot start');
      throw err;
    }
  }

  async onApplicationShutdown(_signal?: string): Promise<void> {
    await this.client.end({ timeout: 5 });
  }
}
