import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '@/audit/audit.service';
import { RequestContextService } from '@/context/request-context.service';
import { MarketplaceRepository } from './marketplace.repository';
import type { CreateSponsoredListingDto, ListingQueryDto, UpdateListingDto } from './dto/listing.dto';
import type { ListingReportQueryDto, ReviewListingReportDto } from './dto/report.dto';
import type { BanUserDto } from './dto/rating.dto';
import type { Listing } from '@/db/schema';

@Injectable()
export class MarketplaceModerationService {
  private readonly logger = new Logger(MarketplaceModerationService.name);

  constructor(
    private readonly repo: MarketplaceRepository,
    private readonly audit: AuditService,
    private readonly requestContext: RequestContextService,
  ) {}

  // ── Listings ───────────────────────────────────────────────────────────────

  async createSponsoredListing(dto: CreateSponsoredListingDto): Promise<Listing> {
    const ctx = this.requestContext.get();

    const listing = await this.repo.createListing(ctx.organizationId, ctx.userId, {
      organizationId: ctx.organizationId,
      propertyId:     dto.propertyId,
      sellerUserId:   ctx.userId,
      categoryId:     dto.categoryId,
      type:           'sponsored',
      title:          dto.title,
      description:    dto.description,
      priceCents:     dto.priceCents,
      condition:      dto.condition,
      isSponsored:    true,
      expiresAt:      dto.expiresAt ? new Date(dto.expiresAt) : undefined,
    });

    await this.audit.log('listing.sponsored_created', 'listing', listing.id, {
      propertyId: listing.propertyId,
    });
    this.logger.log({ listingId: listing.id, orgId: ctx.organizationId }, 'Sponsored listing created');
    return listing;
  }

  async listListings(query: ListingQueryDto): Promise<Listing[]> {
    return this.repo.listListingsForPm(query);
  }

  async getListing(listingId: string): Promise<Listing> {
    const listing = await this.repo.findListingById(listingId);
    if (!listing) throw new NotFoundException('Listing not found');
    const ctx = this.requestContext.get();
    if (listing.organizationId !== ctx.organizationId) throw new NotFoundException('Listing not found');
    return listing;
  }

  async moderateListing(listingId: string, dto: UpdateListingDto): Promise<Listing> {
    const ctx = this.requestContext.get();
    const listing = await this.repo.findListingById(listingId);
    if (!listing || listing.organizationId !== ctx.organizationId) {
      throw new NotFoundException('Listing not found');
    }

    const updated = await this.repo.updateListingAsPm(listingId, {
      status:      dto.status,
      title:       dto.title,
      description: dto.description,
      priceCents:  dto.priceCents ?? undefined,
      condition:   dto.condition ?? undefined,
    });
    if (!updated) throw new NotFoundException('Listing not found');

    await this.audit.log('listing.moderated', 'listing', listingId, { status: dto.status });
    this.logger.log({ listingId, orgId: ctx.organizationId, status: dto.status }, 'Listing moderated');
    return updated;
  }

  // ── Reports ────────────────────────────────────────────────────────────────

  async listReports(query: ListingReportQueryDto) {
    return this.repo.listReports(query);
  }

  async getReport(reportId: string) {
    const report = await this.repo.findReportById(reportId);
    if (!report) throw new NotFoundException('Report not found');
    const ctx = this.requestContext.get();
    if (report.organizationId !== ctx.organizationId) throw new NotFoundException('Report not found');
    return report;
  }

  async reviewReport(reportId: string, dto: ReviewListingReportDto) {
    const ctx = this.requestContext.get();
    const report = await this.repo.findReportById(reportId);
    if (!report || report.organizationId !== ctx.organizationId) {
      throw new NotFoundException('Report not found');
    }
    if (report.status !== 'pending') {
      throw new BadRequestException(`Report is already '${report.status}'`);
    }

    const updated = await this.repo.updateReport(reportId, ctx.userId, dto.status);

    if (dto.action === 'remove_listing') {
      await this.repo.updateListingAsPm(report.listingId, { status: 'removed' });
      await this.audit.log('listing.removed_by_pm', 'listing', report.listingId, { reportId });
    }

    await this.audit.log('listing_report.reviewed', 'listing_report', reportId, {
      status: dto.status,
      action: dto.action,
    });
    return updated;
  }

  // ── User bans ──────────────────────────────────────────────────────────────

  async banUser(targetUserId: string, dto: BanUserDto) {
    const ctx = this.requestContext.get();
    const ban = await this.repo.banUser({
      organizationId:   ctx.organizationId,
      bannedUserId:     targetUserId,
      bannedByUserId:   ctx.userId,
      reason:           dto.reason,
      expiresAt:        dto.expiresAt ? new Date(dto.expiresAt) : undefined,
    });
    await this.audit.log('marketplace.user_banned', 'marketplace_user_ban', ban.id, {
      targetUserId,
      reason: dto.reason,
      expiresAt: dto.expiresAt,
    });
    this.logger.log({ targetUserId, orgId: ctx.organizationId, banId: ban.id }, 'User banned from marketplace');
    return ban;
  }

  async listBansForUser(targetUserId: string) {
    const ctx = this.requestContext.get();
    return this.repo.listBansForUser(ctx.organizationId, targetUserId);
  }

  async liftBan(banId: string) {
    const ctx = this.requestContext.get();
    const ban = await this.repo.findBanById(banId);
    if (!ban || ban.organizationId !== ctx.organizationId) {
      throw new NotFoundException('Ban not found');
    }
    await this.repo.liftBan(banId);
    await this.audit.log('marketplace.ban_lifted', 'marketplace_user_ban', banId);
    this.logger.log({ banId, orgId: ctx.organizationId }, 'Marketplace ban lifted');
  }

  // ── Rating stats (public aggregate) ───────────────────────────────────────

  async getRatingStats(userId: string) {
    return this.repo.getRatingStats(userId);
  }
}
