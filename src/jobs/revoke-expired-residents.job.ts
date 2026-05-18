import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '@/db/database.service';
import { ResidentsRepository } from '@/residents/residents.repository';

/**
 * Daily job: revokes resident_memberships that have passed their move_out_grace_until date.
 * Runs via Inngest cron (`0 2 * * *`). Uses the raw DB handle (bypasses tenant RLS)
 * because the cron has no user/org context — it processes all tenants at once.
 */
@Injectable()
export class RevokeExpiredResidentsJob {
  private readonly logger = new Logger(RevokeExpiredResidentsJob.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly repo: ResidentsRepository,
  ) {}

  async run(): Promise<{ revoked: number }> {
    const revoked = await this.repo.revokeExpiredGracePeriods(this.db.db);
    this.logger.log({ revoked }, 'Grace-period revocation job completed');
    return { revoked };
  }
}
