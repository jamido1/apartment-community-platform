import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ListingsService, PROHIBITED_ITEMS_VERSION } from './listings.service';
import { MarketplaceRepository } from './marketplace.repository';
import { AuditService } from '@/audit/audit.service';

const ORG_ID         = '00000000-0000-0000-0000-000000000001';
const USER_ID        = '00000000-0000-0000-0000-000000000002';
const OTHER_USER_ID  = '00000000-0000-0000-0000-000000000003';
const PROP_ID        = '00000000-0000-0000-0000-000000000004';
const LISTING_ID     = '00000000-0000-0000-0000-000000000010';
const TRANSACTION_ID = '00000000-0000-0000-0000-000000000020';

const ACTIVE_LISTING = {
  id:             LISTING_ID,
  organizationId: ORG_ID,
  propertyId:     PROP_ID,
  sellerUserId:   USER_ID,
  categoryId:     null,
  type:           'for_sale' as const,
  title:          'Test Item',
  description:    'A great item',
  priceCents:     1000,
  condition:      'good' as const,
  status:         'active' as const,
  isSponsored:    false,
  expiresAt:      null,
  createdAt:      new Date(),
  updatedAt:      new Date(),
};

const COMPLETED_TX = {
  id:             TRANSACTION_ID,
  organizationId: ORG_ID,
  listingId:      LISTING_ID,
  sellerUserId:   USER_ID,
  buyerUserId:    OTHER_USER_ID,
  status:         'completed' as const,
  createdAt:      new Date(),
  updatedAt:      new Date(),
};

const ACK = {
  userId:         USER_ID,
  propertyId:     PROP_ID,
  version:        PROHIBITED_ITEMS_VERSION,
  acknowledgedAt: new Date(),
};

function makeRepo(): MarketplaceRepository {
  return {
    findResidentOrgId:           vi.fn().mockResolvedValue(ORG_ID),
    listCategories:              vi.fn().mockResolvedValue([]),
    findActiveBan:               vi.fn().mockResolvedValue(null),
    findAcknowledgment:          vi.fn().mockResolvedValue(ACK),
    upsertAcknowledgment:        vi.fn().mockResolvedValue(undefined),
    createListing:               vi.fn().mockResolvedValue(ACTIVE_LISTING),
    findListingById:             vi.fn().mockResolvedValue(ACTIVE_LISTING),
    listListingsForResident:     vi.fn().mockResolvedValue([ACTIVE_LISTING]),
    listListingsForPm:           vi.fn().mockResolvedValue([ACTIVE_LISTING]),
    updateListing:               vi.fn().mockResolvedValue({ ...ACTIVE_LISTING, status: 'reserved' }),
    updateListingAsPm:           vi.fn().mockResolvedValue(ACTIVE_LISTING),
    expireListings:              vi.fn().mockResolvedValue(0),
    replaceImages:               vi.fn().mockResolvedValue([]),
    listImages:                  vi.fn().mockResolvedValue([]),
    deleteImages:                vi.fn().mockResolvedValue(undefined),
    createReport:                vi.fn().mockResolvedValue({ id: 'report-1', listingId: LISTING_ID }),
    findReportById:              vi.fn().mockResolvedValue(null),
    listReports:                 vi.fn().mockResolvedValue([]),
    updateReport:                vi.fn().mockResolvedValue(null),
    claimListingForTransaction:  vi.fn().mockResolvedValue(true),
    createTransaction:           vi.fn().mockResolvedValue(COMPLETED_TX),
    findTransactionById:         vi.fn().mockResolvedValue(COMPLETED_TX),
    listTransactionsForResident: vi.fn().mockResolvedValue([COMPLETED_TX]),
    updateTransactionStatus:     vi.fn().mockResolvedValue(COMPLETED_TX),
    createRating:                vi.fn().mockResolvedValue({ id: 'rating-1', stars: 5 }),
    getRatingStats:              vi.fn().mockResolvedValue({ avgStars: 4.5, transactionCount: 2 }),
    findRating:                  vi.fn().mockResolvedValue(null),
    banUser:                     vi.fn().mockResolvedValue({ id: 'ban-1' }),
    findBanById:                 vi.fn().mockResolvedValue(null),
    listBansForUser:             vi.fn().mockResolvedValue([]),
    liftBan:                     vi.fn().mockResolvedValue(undefined),
    countActiveWithExpiry:       vi.fn().mockResolvedValue(0),
  } as unknown as MarketplaceRepository;
}

function makeAudit(): AuditService {
  return { log: vi.fn(), logDirect: vi.fn() } as unknown as AuditService;
}

function makeConfig(): ConfigService {
  return { get: vi.fn().mockReturnValue(undefined) } as unknown as ConfigService;
}

function makeService(repo: MarketplaceRepository) {
  return new ListingsService(repo, makeAudit(), makeConfig());
}

describe('ListingsService', () => {
  let repo: MarketplaceRepository;
  let service: ListingsService;

  beforeEach(() => {
    repo = makeRepo();
    service = makeService(repo);
  });

  // ── createListing ───────────────────────────────────────────────────────────

  describe('createListing', () => {
    const dto = {
      propertyId:  PROP_ID,
      type:        'for_sale' as const,
      title:       'Test Item',
      description: 'A great item for sale',
      priceCents:  1000,
      condition:   'good' as const,
    };

    it('creates listing when user has acknowledged prohibited items', async () => {
      const result = await service.createListing(USER_ID, dto);
      expect(result).toMatchObject({ id: LISTING_ID, status: 'active' });
      expect(repo.createListing).toHaveBeenCalledWith(ORG_ID, USER_ID, expect.objectContaining({
        organizationId: ORG_ID,
        propertyId:     PROP_ID,
        sellerUserId:   USER_ID,
        isSponsored:    false,
      }));
    });

    it('rejects when caller is not an active resident of the property (or property not found)', async () => {
      vi.spyOn(repo, 'findResidentOrgId').mockResolvedValue(null);
      await expect(service.createListing(USER_ID, dto)).rejects.toThrow(ForbiddenException);
    });

    it('rejects when user is banned', async () => {
      vi.spyOn(repo, 'findActiveBan').mockResolvedValue({ id: 'ban-1' } as never);
      await expect(service.createListing(USER_ID, dto)).rejects.toThrow(ForbiddenException);
    });

    it('rejects when prohibited items not acknowledged with structured error', async () => {
      vi.spyOn(repo, 'findAcknowledgment').mockResolvedValue(null);
      const err = await service.createListing(USER_ID, dto).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      const body = (err as { getResponse?: () => unknown }).getResponse?.() as { error: { code: string; currentVersion: number } };
      expect(body?.error?.code).toBe('PROHIBITED_ITEMS_REQUIRED');
      expect(body?.error?.currentVersion).toBe(PROHIBITED_ITEMS_VERSION);
    });

    it('rejects when acknowledgment is for older version', async () => {
      vi.spyOn(repo, 'findAcknowledgment').mockResolvedValue({
        ...ACK,
        version: PROHIBITED_ITEMS_VERSION - 1,
      });
      const err = await service.createListing(USER_ID, dto).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      const body = (err as { getResponse?: () => unknown }).getResponse?.() as { error: { code: string } };
      expect(body?.error?.code).toBe('PROHIBITED_ITEMS_REQUIRED');
    });
  });

  // ── updateListing ───────────────────────────────────────────────────────────

  describe('updateListing', () => {
    it('updates own listing successfully', async () => {
      const result = await service.updateListing(USER_ID, LISTING_ID, { title: 'Updated' });
      expect(result).toBeDefined();
      expect(repo.updateListing).toHaveBeenCalled();
    });

    it('rejects update of another user\'s listing', async () => {
      await expect(
        service.updateListing(OTHER_USER_ID, LISTING_ID, { title: 'Steal' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects update of sold listing', async () => {
      vi.spyOn(repo, 'findListingById').mockResolvedValue({ ...ACTIVE_LISTING, status: 'sold' });
      await expect(
        service.updateListing(USER_ID, LISTING_ID, { status: 'active' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when listing does not exist', async () => {
      vi.spyOn(repo, 'findListingById').mockResolvedValue(null);
      await expect(service.updateListing(USER_ID, LISTING_ID, {})).rejects.toThrow(NotFoundException);
    });
  });

  // ── removeListing ───────────────────────────────────────────────────────────

  describe('removeListing', () => {
    it('soft-deletes own listing', async () => {
      await service.removeListing(USER_ID, LISTING_ID);
      expect(repo.updateListing).toHaveBeenCalledWith(LISTING_ID, USER_ID, { status: 'removed' });
    });

    it('rejects removing another user\'s listing', async () => {
      await expect(service.removeListing(OTHER_USER_ID, LISTING_ID)).rejects.toThrow(ForbiddenException);
    });
  });

  // ── reportListing ───────────────────────────────────────────────────────────

  describe('reportListing', () => {
    it('creates a report on another user\'s listing', async () => {
      const result = await service.reportListing(OTHER_USER_ID, LISTING_ID, {
        reason: 'This item is prohibited',
      });
      expect(result).toBeDefined();
      expect(repo.createReport).toHaveBeenCalledWith(
        ORG_ID,
        OTHER_USER_ID,
        expect.objectContaining({ listingId: LISTING_ID, reporterUserId: OTHER_USER_ID }),
      );
    });

    it('rejects self-report', async () => {
      await expect(
        service.reportListing(USER_ID, LISTING_ID, { reason: 'reason' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects reporting removed listing', async () => {
      vi.spyOn(repo, 'findListingById').mockResolvedValue({ ...ACTIVE_LISTING, status: 'removed' });
      await expect(
        service.reportListing(OTHER_USER_ID, LISTING_ID, { reason: 'reason' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ── createTransaction ───────────────────────────────────────────────────────

  describe('createTransaction', () => {
    it('creates transaction and atomically claims listing as reserved', async () => {
      const result = await service.createTransaction(OTHER_USER_ID, LISTING_ID, {
        buyerUserId: OTHER_USER_ID,
      });
      expect(result).toBeDefined();
      expect(repo.claimListingForTransaction).toHaveBeenCalledWith(LISTING_ID, USER_ID);
      // updateListing should NOT be called for the reserve step — claim is atomic
      expect(repo.updateListing).not.toHaveBeenCalledWith(LISTING_ID, USER_ID, { status: 'reserved' });
    });

    it('throws ConflictException when listing is claimed by a concurrent buyer', async () => {
      vi.spyOn(repo, 'claimListingForTransaction').mockResolvedValue(false);
      await expect(
        service.createTransaction(OTHER_USER_ID, LISTING_ID, { buyerUserId: OTHER_USER_ID }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects when seller tries to buy own listing', async () => {
      await expect(
        service.createTransaction(USER_ID, LISTING_ID, { buyerUserId: USER_ID }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects when listing is not active', async () => {
      vi.spyOn(repo, 'findListingById').mockResolvedValue({ ...ACTIVE_LISTING, status: 'reserved' });
      await expect(
        service.createTransaction(OTHER_USER_ID, LISTING_ID, { buyerUserId: OTHER_USER_ID }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ── updateTransaction ───────────────────────────────────────────────────────

  describe('updateTransaction', () => {
    it('completes transaction and marks listing sold', async () => {
      vi.spyOn(repo, 'findTransactionById').mockResolvedValue({
        ...COMPLETED_TX,
        status: 'pending' as const,
      });
      await service.updateTransaction(USER_ID, TRANSACTION_ID, { status: 'completed' });
      expect(repo.updateListing).toHaveBeenCalledWith(LISTING_ID, USER_ID, { status: 'sold' });
    });

    it('cancels transaction and restores listing to active', async () => {
      vi.spyOn(repo, 'findTransactionById').mockResolvedValue({
        ...COMPLETED_TX,
        status: 'pending' as const,
      });
      await service.updateTransaction(USER_ID, TRANSACTION_ID, { status: 'canceled' });
      expect(repo.updateListing).toHaveBeenCalledWith(LISTING_ID, USER_ID, { status: 'active' });
    });

    it('rejects non-participant from updating transaction', async () => {
      const stranger = '00000000-0000-0000-0000-000000000099';
      vi.spyOn(repo, 'findTransactionById').mockResolvedValue({
        ...COMPLETED_TX,
        status: 'pending' as const,
      });
      await expect(
        service.updateTransaction(stranger, TRANSACTION_ID, { status: 'completed' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ── createRating ────────────────────────────────────────────────────────────

  describe('createRating', () => {
    it('submits rating after completed transaction', async () => {
      const result = await service.createRating(OTHER_USER_ID, TRANSACTION_ID, {
        stars: 5,
        comment: 'Great seller!',
      });
      expect(result).toBeDefined();
      expect(repo.createRating).toHaveBeenCalledWith(
        ORG_ID,
        OTHER_USER_ID,
        expect.objectContaining({ raterUserId: OTHER_USER_ID, stars: 5 }),
      );
    });

    it('rejects duplicate rating', async () => {
      vi.spyOn(repo, 'findRating').mockResolvedValue({ id: 'existing-rating' } as never);
      await expect(
        service.createRating(OTHER_USER_ID, TRANSACTION_ID, { stars: 4 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects rating on non-completed transaction', async () => {
      vi.spyOn(repo, 'findTransactionById').mockResolvedValue({
        ...COMPLETED_TX,
        status: 'pending' as const,
      });
      await expect(
        service.createRating(OTHER_USER_ID, TRANSACTION_ID, { stars: 3 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects rating from non-participant', async () => {
      const stranger = '00000000-0000-0000-0000-000000000099';
      await expect(
        service.createRating(stranger, TRANSACTION_ID, { stars: 5 }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ── acknowledgeProhibitedItems ──────────────────────────────────────────────

  describe('acknowledgeProhibitedItems', () => {
    it('upserts acknowledgment for current version', async () => {
      await service.acknowledgeProhibitedItems(USER_ID, {
        propertyId: PROP_ID,
        version:    PROHIBITED_ITEMS_VERSION,
      });
      expect(repo.upsertAcknowledgment).toHaveBeenCalledWith(
        USER_ID,
        PROP_ID,
        PROHIBITED_ITEMS_VERSION,
      );
    });

    it('rejects stale version', async () => {
      await expect(
        service.acknowledgeProhibitedItems(USER_ID, {
          propertyId: PROP_ID,
          version:    PROHIBITED_ITEMS_VERSION - 1,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── getRatingStats ──────────────────────────────────────────────────────────

  describe('getRatingStats', () => {
    it('returns public aggregate without individual row data', async () => {
      const stats = await service.getRatingStats(USER_ID);
      expect(stats).toEqual({ avgStars: 4.5, transactionCount: 2 });
      expect(repo.getRatingStats).toHaveBeenCalledWith(USER_ID);
    });
  });
});
