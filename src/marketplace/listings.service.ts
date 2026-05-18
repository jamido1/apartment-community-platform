import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '@/audit/audit.service';
import type { Env } from '@/config/env';
import { MarketplaceRepository } from './marketplace.repository';
import type {
  CreateListingDto,
  UpdateListingDto,
  ListingQueryDto,
  AddListingImagesDto,
  AcknowledgeProhibitedItemsDto,
} from './dto/listing.dto';
import type { CreateListingReportDto } from './dto/report.dto';
import type {
  CreateTransactionDto,
  UpdateTransactionDto,
  TransactionQueryDto,
} from './dto/transaction.dto';
import type { CreateRatingDto } from './dto/rating.dto';
import type { Listing, ListingTransaction, Rating } from '@/db/schema';

export const PROHIBITED_ITEMS_VERSION = 1;
export const PROHIBITED_ITEMS_LIST = [
  'Weapons or firearms (including replicas)',
  'Illegal drugs or drug paraphernalia',
  'Stolen or counterfeit goods',
  'Alcohol (without applicable license)',
  'Tobacco and vaping products',
  'Animals or live pets',
  'Adult or explicit content',
  'Hazardous materials',
];

@Injectable()
export class ListingsService {
  private readonly logger = new Logger(ListingsService.name);
  private readonly ratelimit: Ratelimit | null;

  constructor(
    private readonly repo: MarketplaceRepository,
    private readonly audit: AuditService,
    config: ConfigService<Env>,
  ) {
    const redisUrl   = config.get('UPSTASH_REDIS_REST_URL',   { infer: true });
    const redisToken = config.get('UPSTASH_REDIS_REST_TOKEN', { infer: true });
    this.ratelimit =
      redisUrl && redisToken
        ? new Ratelimit({
            redis: new Redis({ url: redisUrl, token: redisToken }),
            limiter: Ratelimit.slidingWindow(10, '1 m'),
          })
        : null;
  }

  private async checkRateLimit(userId: string): Promise<void> {
    if (!this.ratelimit) return;
    const { success } = await this.ratelimit.limit(`marketplace:${userId}`);
    if (!success) throw new BadRequestException('Rate limit exceeded — please slow down');
  }

  private async requireNoActiveBan(orgId: string, userId: string): Promise<void> {
    const ban = await this.repo.findActiveBan(orgId, userId);
    if (ban) throw new ForbiddenException('You are banned from the marketplace');
  }

  private async resolveOrgId(callerId: string, propertyId: string): Promise<string> {
    // Queries resident_memberships (safe NULLIF RLS) rather than properties (broken cast RLS).
    // Returns orgId only when the caller has an active membership at this property.
    const orgId = await this.repo.findResidentOrgId(callerId, propertyId);
    if (!orgId) throw new ForbiddenException('You are not an active resident of this property');
    return orgId;
  }

  // ── Categories ─────────────────────────────────────────────────────────────

  async listCategories() {
    return this.repo.listCategories();
  }

  // ── Prohibited items ───────────────────────────────────────────────────────

  async getProhibitedItems(userId: string, propertyId: string) {
    const ack = await this.repo.findAcknowledgment(userId, propertyId);
    return {
      version: PROHIBITED_ITEMS_VERSION,
      items:   PROHIBITED_ITEMS_LIST,
      acknowledged:        !!ack,
      acknowledgedVersion: ack?.version ?? null,
      acknowledgedAt:      ack?.acknowledgedAt ?? null,
    };
  }

  async acknowledgeProhibitedItems(userId: string, dto: AcknowledgeProhibitedItemsDto): Promise<void> {
    if (dto.version !== PROHIBITED_ITEMS_VERSION) {
      throw new BadRequestException(`Current prohibited items version is ${PROHIBITED_ITEMS_VERSION}`);
    }
    await this.repo.upsertAcknowledgment(userId, dto.propertyId, dto.version);
    this.logger.log({ userId, propertyId: dto.propertyId }, 'Prohibited items acknowledged');
  }

  // ── Listings ───────────────────────────────────────────────────────────────

  async createListing(callerId: string, dto: CreateListingDto): Promise<Listing> {
    // The CreateListingSchema excludes 'sponsored' — this is caught by Zod before reaching here
    // resolveOrgId queries resident_memberships — validates active membership and resolves org in one step
    const orgId = await this.resolveOrgId(callerId, dto.propertyId);
    await this.requireNoActiveBan(orgId, callerId);
    await this.checkRateLimit(callerId);

    const ack = await this.repo.findAcknowledgment(callerId, dto.propertyId);
    if (!ack || ack.version < PROHIBITED_ITEMS_VERSION) {
      throw new HttpException(
        {
          error: {
            code:           'PROHIBITED_ITEMS_REQUIRED',
            message:        'You must acknowledge the current prohibited items policy before listing',
            currentVersion: PROHIBITED_ITEMS_VERSION,
          },
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const listing = await this.repo.createListing(orgId, callerId, {
      organizationId: orgId,
      propertyId:     dto.propertyId,
      sellerUserId:   callerId,
      categoryId:     dto.categoryId,
      type:           dto.type,
      title:          dto.title,
      description:    dto.description,
      priceCents:     dto.priceCents,
      condition:      dto.condition,
      isSponsored:    false,
      expiresAt:      dto.expiresAt ? new Date(dto.expiresAt) : undefined,
    });

    await this.audit.logDirect(orgId, callerId, 'listing.created', 'listing', listing.id, {
      type: listing.type,
      propertyId: listing.propertyId,
    });
    this.logger.log({ listingId: listing.id, orgId, callerId }, 'Listing created');
    return listing;
  }

  async getListing(_callerId: string, listingId: string): Promise<Listing> {
    const listing = await this.repo.findListingById(listingId);
    if (!listing || listing.status === 'removed') throw new NotFoundException('Listing not found');
    return listing;
  }

  async listListings(callerId: string, query: ListingQueryDto): Promise<Listing[]> {
    return this.repo.listListingsForResident(callerId, query);
  }

  async updateListing(callerId: string, listingId: string, dto: UpdateListingDto): Promise<Listing> {
    const listing = await this.repo.findListingById(listingId);
    if (!listing) throw new NotFoundException('Listing not found');
    if (listing.sellerUserId !== callerId) throw new ForbiddenException('Not your listing');
    if (['sold', 'expired', 'removed'].includes(listing.status)) {
      throw new BadRequestException(`Cannot edit a listing with status '${listing.status}'`);
    }

    const updated = await this.repo.updateListing(listingId, callerId, {
      categoryId:  dto.categoryId,
      title:       dto.title,
      description: dto.description,
      priceCents:  dto.priceCents ?? undefined,
      condition:   dto.condition ?? undefined,
      status:      dto.status,
      expiresAt:   dto.expiresAt ? new Date(dto.expiresAt) : undefined,
    });
    if (!updated) throw new NotFoundException('Listing not found');
    await this.audit.logDirect(listing.organizationId, callerId, 'listing.updated', 'listing', listingId, {
      status: dto.status,
    });
    return updated;
  }

  async removeListing(callerId: string, listingId: string): Promise<void> {
    const listing = await this.repo.findListingById(listingId);
    if (!listing) throw new NotFoundException('Listing not found');
    if (listing.sellerUserId !== callerId) throw new ForbiddenException('Not your listing');

    const updated = await this.repo.updateListing(listingId, callerId, { status: 'removed' });
    if (!updated) throw new NotFoundException('Listing not found');
    await this.audit.logDirect(listing.organizationId, callerId, 'listing.removed', 'listing', listingId);
  }

  // ── Images ─────────────────────────────────────────────────────────────────

  async addImages(callerId: string, listingId: string, dto: AddListingImagesDto) {
    const listing = await this.repo.findListingById(listingId);
    if (!listing) throw new NotFoundException('Listing not found');
    if (listing.sellerUserId !== callerId) throw new ForbiddenException('Not your listing');

    // Replace-all semantics: atomically delete existing images then insert new ones
    return this.repo.replaceImages(listing.organizationId, callerId, listingId, dto.imageKeys);
  }

  // ── Reports ────────────────────────────────────────────────────────────────

  async reportListing(callerId: string, listingId: string, dto: CreateListingReportDto) {
    await this.checkRateLimit(callerId);
    const listing = await this.repo.findListingById(listingId);
    if (!listing || listing.status === 'removed') throw new NotFoundException('Listing not found');
    if (listing.sellerUserId === callerId) {
      throw new BadRequestException('Cannot report your own listing');
    }

    const report = await this.repo.createReport(listing.organizationId, callerId, {
      organizationId:  listing.organizationId,
      propertyId:      listing.propertyId,
      listingId,
      reporterUserId:  callerId,
      reason:          dto.reason,
      notes:           dto.notes,
    });
    this.logger.log({ reportId: report.id, listingId, callerId }, 'Listing reported');
    return report;
  }

  // ── Transactions ───────────────────────────────────────────────────────────

  async createTransaction(
    callerId: string,
    listingId: string,
    dto: CreateTransactionDto,
  ): Promise<ListingTransaction> {
    await this.checkRateLimit(callerId);
    const listing = await this.repo.findListingById(listingId);
    if (!listing || listing.status !== 'active') {
      throw new NotFoundException('Listing not found or not active');
    }
    if (listing.sellerUserId === callerId) {
      throw new BadRequestException('Cannot buy your own listing');
    }
    await this.requireNoActiveBan(listing.organizationId, callerId);

    // Atomically claim the listing (active → reserved). If 0 rows returned another
    // buyer already claimed it between our check above and this write.
    const claimed = await this.repo.claimListingForTransaction(listingId, listing.sellerUserId);
    if (!claimed) throw new ConflictException('Listing is no longer available');

    const tx = await this.repo.createTransaction(listing.organizationId, callerId, {
      organizationId: listing.organizationId,
      listingId,
      sellerUserId:   listing.sellerUserId,
      buyerUserId:    dto.buyerUserId === callerId ? callerId : dto.buyerUserId,
      status:         'pending',
    });

    await this.audit.logDirect(
      listing.organizationId,
      callerId,
      'listing.transaction_created',
      'listing_transaction',
      tx.id,
      { listingId },
    );
    return tx;
  }

  async updateTransaction(
    callerId: string,
    transactionId: string,
    dto: UpdateTransactionDto,
  ): Promise<ListingTransaction> {
    const tx = await this.repo.findTransactionById(transactionId);
    if (!tx) throw new NotFoundException('Transaction not found');
    if (tx.buyerUserId !== callerId && tx.sellerUserId !== callerId) {
      throw new ForbiddenException('Not a participant in this transaction');
    }
    if (tx.status !== 'pending') {
      throw new BadRequestException(`Cannot update a transaction with status '${tx.status}'`);
    }

    const updated = await this.repo.updateTransactionStatus(transactionId, callerId, dto.status);
    if (!updated) throw new NotFoundException('Transaction not found');

    // If completed → mark listing sold; if canceled → restore listing to active
    if (dto.status === 'completed') {
      await this.repo.updateListing(tx.listingId, tx.sellerUserId, { status: 'sold' });
    } else if (dto.status === 'canceled') {
      await this.repo.updateListing(tx.listingId, tx.sellerUserId, { status: 'active' });
    }

    await this.audit.logDirect(
      tx.organizationId,
      callerId,
      'listing_transaction.status_changed',
      'listing_transaction',
      transactionId,
      { status: dto.status },
    );
    return updated;
  }

  async listTransactions(callerId: string, query: TransactionQueryDto): Promise<ListingTransaction[]> {
    return this.repo.listTransactionsForResident(callerId, query);
  }

  // ── Ratings ────────────────────────────────────────────────────────────────

  async createRating(callerId: string, transactionId: string, dto: CreateRatingDto): Promise<Rating> {
    await this.checkRateLimit(callerId);
    const tx = await this.repo.findTransactionById(transactionId);
    if (!tx) throw new NotFoundException('Transaction not found');
    if (tx.buyerUserId !== callerId && tx.sellerUserId !== callerId) {
      throw new ForbiddenException('Not a participant in this transaction');
    }
    if (tx.status !== 'completed') {
      throw new BadRequestException('Can only rate completed transactions');
    }

    const existing = await this.repo.findRating(transactionId, callerId);
    if (existing) throw new BadRequestException('You have already rated this transaction');

    const ratedUserId = tx.buyerUserId === callerId ? tx.sellerUserId : tx.buyerUserId;

    const rating = await this.repo.createRating(tx.organizationId, callerId, {
      organizationId: tx.organizationId,
      transactionId,
      raterUserId:    callerId,
      ratedUserId,
      stars:          dto.stars,
      comment:        dto.comment,
    });

    this.logger.log({ ratingId: rating.id, transactionId, callerId }, 'Rating submitted');
    return rating;
  }

  async getRatingStats(userId: string) {
    return this.repo.getRatingStats(userId);
  }

  async listMyTransactions(callerId: string, query: TransactionQueryDto) {
    return this.repo.listTransactionsForResident(callerId, query);
  }
}
