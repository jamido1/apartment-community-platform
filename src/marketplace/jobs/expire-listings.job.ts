import { Injectable, Logger } from '@nestjs/common';
import { MarketplaceRepository } from '../marketplace.repository';

@Injectable()
export class ExpireListingsJob {
  private readonly logger = new Logger(ExpireListingsJob.name);

  constructor(private readonly repo: MarketplaceRepository) {}

  async run(): Promise<{ expired: number }> {
    const now = new Date();
    const expired = await this.repo.expireListings(now);
    this.logger.log({ expired, at: now.toISOString() }, 'Expire listings job completed');
    return { expired };
  }
}
