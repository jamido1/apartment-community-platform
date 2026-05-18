import { Module } from '@nestjs/common';
import { MarketplaceRepository } from './marketplace.repository';
import { ListingsService } from './listings.service';
import { MarketplaceModerationService } from './marketplace-moderation.service';
import { ListingsController } from './listings.controller';
import { PmMarketplaceController } from './pm-marketplace.controller';
import { ExpireListingsJob } from './jobs/expire-listings.job';

@Module({
  providers: [
    MarketplaceRepository,
    ListingsService,
    MarketplaceModerationService,
    ExpireListingsJob,
  ],
  controllers: [ListingsController, PmMarketplaceController],
  exports: [ExpireListingsJob],
})
export class MarketplaceModule {}
