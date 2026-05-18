import 'reflect-metadata';
import { vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ContextModule } from '@/context/context.module';
import { RequestContextService } from '@/context/request-context.service';
import { AuditService } from '@/audit/audit.service';
import { OrgRoleGuard } from '@/common/guards/org-role.guard';
import { BearerAuthGuard } from '@/common/guards/bearer-auth.guard';
import { ListingsController } from '@/marketplace/listings.controller';
import { PmMarketplaceController } from '@/marketplace/pm-marketplace.controller';
import { ListingsService } from '@/marketplace/listings.service';
import { MarketplaceModerationService } from '@/marketplace/marketplace-moderation.service';
import { MarketplaceRepository } from '@/marketplace/marketplace.repository';
import { MockAuthMiddleware } from './mock-auth';
import { TEST_ORG_ID, TEST_USER_ID, TEST_PROP_ID, TEST_USER2_ID, testUser } from './fixtures';

// esbuild doesn't emit design:paramtypes — patch manually
Reflect.defineMetadata('design:paramtypes', [ListingsService], ListingsController);
Reflect.defineMetadata('design:paramtypes', [MarketplaceModerationService], PmMarketplaceController);
Reflect.defineMetadata('design:paramtypes', [Reflector, RequestContextService], OrgRoleGuard);

function mockVoid() { return vi.fn().mockResolvedValue(undefined); }

export const TEST_LISTING_ID     = '00000000-0000-0000-0000-000000000200';
export const TEST_TRANSACTION_ID = '00000000-0000-0000-0000-000000000201';
export const TEST_MKT_REPORT_ID  = '00000000-0000-0000-0000-000000000202';

export const testListing = {
  id:             TEST_LISTING_ID,
  organizationId: TEST_ORG_ID,
  propertyId:     TEST_PROP_ID,
  sellerUserId:   TEST_USER_ID,
  categoryId:     null,
  type:           'for_sale',
  title:          'Test Item',
  description:    'A great item for sale',
  priceCents:     1000,
  condition:      'good',
  status:         'active',
  isSponsored:    false,
  expiresAt:      null,
  createdAt:      new Date(),
  updatedAt:      new Date(),
};

export const testTransaction = {
  id:             TEST_TRANSACTION_ID,
  organizationId: TEST_ORG_ID,
  listingId:      TEST_LISTING_ID,
  sellerUserId:   TEST_USER_ID,
  buyerUserId:    TEST_USER2_ID,
  status:         'pending',
  createdAt:      new Date(),
  updatedAt:      new Date(),
};

export const testListingReport = {
  id:                TEST_MKT_REPORT_ID,
  organizationId:    TEST_ORG_ID,
  propertyId:        TEST_PROP_ID,
  listingId:         TEST_LISTING_ID,
  reporterUserId:    TEST_USER2_ID,
  reason:            'Prohibited item',
  notes:             null,
  status:            'pending',
  reviewedByUserId:  null,
  reviewedAt:        null,
  createdAt:         new Date(),
};

function makeMarketplaceRepo() {
  return {
    findResidentOrgId:           vi.fn().mockResolvedValue(TEST_ORG_ID),
    listCategories:              vi.fn().mockResolvedValue([{ id: 'cat-1', name: 'Electronics', slug: 'electronics' }]),
    findActiveBan:               vi.fn().mockResolvedValue(null),
    findBanById:                 vi.fn().mockResolvedValue(null),
    findAcknowledgment:          vi.fn().mockResolvedValue({ userId: TEST_USER_ID, propertyId: TEST_PROP_ID, version: 1, acknowledgedAt: new Date() }),
    upsertAcknowledgment:        mockVoid(),
    createListing:               vi.fn().mockResolvedValue(testListing),
    findListingById:             vi.fn().mockResolvedValue(testListing),
    listListingsForResident:     vi.fn().mockResolvedValue([testListing]),
    listListingsForPm:           vi.fn().mockResolvedValue([testListing]),
    updateListing:               vi.fn().mockResolvedValue({ ...testListing, status: 'reserved' }),
    updateListingAsPm:           vi.fn().mockResolvedValue(testListing),
    expireListings:              vi.fn().mockResolvedValue(0),
    replaceImages:               vi.fn().mockResolvedValue([{ id: 'img-1', listingId: TEST_LISTING_ID, imageKey: 'keys/abc', position: 0 }]),
    listImages:                  vi.fn().mockResolvedValue([]),
    deleteImages:                mockVoid(),
    createReport:                vi.fn().mockResolvedValue(testListingReport),
    findReportById:              vi.fn().mockResolvedValue(testListingReport),
    listReports:                 vi.fn().mockResolvedValue([testListingReport]),
    updateReport:                vi.fn().mockResolvedValue({ ...testListingReport, status: 'reviewed' }),
    claimListingForTransaction:  vi.fn().mockResolvedValue(true),
    createTransaction:           vi.fn().mockResolvedValue(testTransaction),
    findTransactionById:         vi.fn().mockResolvedValue(testTransaction),
    listTransactionsForResident: vi.fn().mockResolvedValue([testTransaction]),
    updateTransactionStatus:     vi.fn().mockResolvedValue({ ...testTransaction, status: 'completed' }),
    createRating:                vi.fn().mockResolvedValue({ id: 'rating-1', stars: 5, comment: 'Great!' }),
    getRatingStats:              vi.fn().mockResolvedValue({ avgStars: 4.5, transactionCount: 3 }),
    findRating:                  vi.fn().mockResolvedValue(null),
    banUser:                     vi.fn().mockResolvedValue({ id: 'ban-1', bannedUserId: TEST_USER2_ID }),
    listBansForUser:             vi.fn().mockResolvedValue([]),
    liftBan:                     mockVoid(),
    countActiveWithExpiry:       vi.fn().mockResolvedValue(0),
  };
}

export type MarketplaceTestApp = {
  app: INestApplication;
  marketplaceRepo: ReturnType<typeof makeMarketplaceRepo>;
};

export async function createMarketplaceTestApp(): Promise<MarketplaceTestApp> {
  const marketplaceRepo = makeMarketplaceRepo();
  const auditMock = { log: mockVoid(), logDirect: mockVoid() };
  const configMock = { get: vi.fn().mockReturnValue(undefined) };

  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), ContextModule],
    controllers: [ListingsController, PmMarketplaceController],
    providers: [
      { provide: MarketplaceRepository, useValue: marketplaceRepo },
      { provide: AuditService, useValue: auditMock },
      { provide: ConfigService, useValue: configMock },
      { provide: Reflector, useValue: new Reflector() },
      {
        provide: ListingsService,
        useFactory: (repo: MarketplaceRepository, audit: AuditService, config: ConfigService) =>
          new ListingsService(repo, audit, config),
        inject: [MarketplaceRepository, AuditService, ConfigService],
      },
      {
        provide: MarketplaceModerationService,
        useFactory: (repo: MarketplaceRepository, audit: AuditService, ctx: RequestContextService) =>
          new MarketplaceModerationService(repo, audit, ctx),
        inject: [MarketplaceRepository, AuditService, RequestContextService],
      },
      OrgRoleGuard,
    ],
  })
    .overrideGuard(BearerAuthGuard).useValue({
      canActivate(execCtx: import('@nestjs/common').ExecutionContext): boolean {
        const req = execCtx.switchToHttp().getRequest<Request & { bearerUser?: typeof testUser }>();
        const token = req.headers.authorization?.slice(7);
        if (token === 'test-bearer-token' || token === 'test-owner-token') {
          req.bearerUser = testUser;
          return true;
        }
        return false;
      },
    })
    .compile();

  const requestContextService = moduleRef.get(RequestContextService);
  const mockMiddleware = new MockAuthMiddleware(requestContextService);

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');

  // Resident marketplace routes — BearerAuthGuard only, skip org middleware
  const residentPaths = [/^\/api\/me\/marketplace/];

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (residentPaths.some((p) => p.test(req.path))) return next();
    mockMiddleware.use(req, res as Response, next);
  });

  await app.init();
  return { app, marketplaceRepo };
}
