import 'reflect-metadata';
import { vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { ContextModule } from '@/context/context.module';
import { RequestContextService } from '@/context/request-context.service';
import { AuditService } from '@/audit/audit.service';
import { PropertiesRepository } from '@/properties/properties.repository';
import { AnnouncementsController } from '@/announcements/announcements.controller';
import { PropertyAnnouncementsController } from '@/announcements/property-announcements.controller';
import { AnnouncementsService } from '@/announcements/announcements.service';
import { AnnouncementsRepository } from '@/announcements/announcements.repository';
import { OrgRoleGuard } from '@/common/guards/org-role.guard';
import { BearerAuthGuard } from '@/common/guards/bearer-auth.guard';
import {
  TOKENS,
  TEST_ORG_ID,
  TEST_USER_ID,
  TEST_USER2_ID,
  TEST_PROP_ID,
  testUser,
  testResidentUser,
} from './fixtures';
import { MockAuthMiddleware } from './mock-auth';

// Patch paramtypes — esbuild doesn't emit design:paramtypes
Reflect.defineMetadata('design:paramtypes', [AnnouncementsService], AnnouncementsController);
Reflect.defineMetadata('design:paramtypes', [AnnouncementsService], PropertyAnnouncementsController);
Reflect.defineMetadata('design:paramtypes', [AnnouncementsRepository, PropertiesRepository, AuditService, RequestContextService, ConfigService], AnnouncementsService);
Reflect.defineMetadata('design:paramtypes', [Reflector, RequestContextService], OrgRoleGuard);

const BROADCAST_ID = '00000000-0000-0000-0000-000000000010';

const DRAFT_BROADCAST = {
  id: BROADCAST_ID,
  organizationId: TEST_ORG_ID,
  senderUserId: TEST_USER_ID,
  title: 'Test Announcement',
  body: 'This is the body',
  imageUrl: null,
  isSponsored: false,
  sponsorLabel: null,
  channels: ['push', 'email'],
  scheduledFor: null,
  sentAt: null,
  status: 'draft',
  createdAt: new Date(),
  updatedAt: new Date(),
};

function mockVoid() {
  return vi.fn().mockResolvedValue(undefined);
}

export function makeAnnouncementsRepo() {
  return {
    createBroadcast: vi.fn().mockResolvedValue(DRAFT_BROADCAST),
    createAnnouncementBatch: vi.fn().mockResolvedValue([{ id: '00000000-0000-0000-0000-000000000020', broadcastId: BROADCAST_ID }]),
    insertUnitTargets: mockVoid(),
    findBroadcastById: vi.fn().mockResolvedValue(DRAFT_BROADCAST),
    listBroadcasts: vi.fn().mockResolvedValue([DRAFT_BROADCAST]),
    listBroadcastsForProperty: vi.fn().mockResolvedValue([DRAFT_BROADCAST]),
    cancelBroadcast: mockVoid(),
    claimBroadcastForSend: vi.fn().mockResolvedValue(true),
    claimBroadcastForSchedule: vi.fn().mockResolvedValue(true),
    getDeliveryStats: vi.fn().mockResolvedValue({ sent: 5, failed: 0, skipped: 1, pending: 0, read: 3 }),
    markRead: mockVoid(),
    findBroadcastWithAnnouncements: vi.fn(),
    findRecipients: vi.fn().mockResolvedValue([]),
    markBroadcastSent: mockVoid(),
    findDueForSend: vi.fn().mockResolvedValue([]),
  };
}

export function makePropRepo() {
  return {
    findById: vi.fn().mockResolvedValue({ id: TEST_PROP_ID, organizationId: TEST_ORG_ID }),
    findAllIds: vi.fn().mockResolvedValue([TEST_PROP_ID]),
  };
}

// Resident bearer guard: sets bearerUser from test token
const mockResidentBearerGuard = {
  canActivate(execCtx: ExecutionContext): boolean {
    const req = execCtx.switchToHttp().getRequest<Request & { bearerUser?: typeof testResidentUser }>();
    const token = req.headers.authorization?.slice(7);
    if (token === TOKENS.bearer) {
      req.bearerUser = testResidentUser;
      return true;
    }
    throw new UnauthorizedException();
  },
};

export type AnnouncementsTestApp = {
  app: INestApplication;
  announcementsRepo: ReturnType<typeof makeAnnouncementsRepo>;
  propRepo: ReturnType<typeof makePropRepo>;
  auditMock: { log: ReturnType<typeof vi.fn>; logDirect: ReturnType<typeof vi.fn> };
};

export async function createAnnouncementsTestApp(): Promise<AnnouncementsTestApp> {
  const announcementsRepo = makeAnnouncementsRepo();
  const propRepo = makePropRepo();
  const auditMock = { log: mockVoid(), logDirect: mockVoid() };

  const moduleRef = await Test.createTestingModule({
    imports: [ContextModule],
    controllers: [AnnouncementsController, PropertyAnnouncementsController],
    providers: [
      { provide: AnnouncementsRepository, useValue: announcementsRepo },
      { provide: PropertiesRepository, useValue: propRepo },
      { provide: AuditService, useValue: auditMock },
      { provide: Reflector, useValue: new Reflector() },
      { provide: ConfigService, useValue: { get: vi.fn().mockReturnValue(undefined) } },
      OrgRoleGuard,
      {
        provide: AnnouncementsService,
        useFactory: (
          repo: AnnouncementsRepository,
          pRepo: PropertiesRepository,
          audit: AuditService,
          ctx: RequestContextService,
          config: ConfigService,
        ) => new AnnouncementsService(repo, pRepo, audit, ctx, config),
        inject: [AnnouncementsRepository, PropertiesRepository, AuditService, RequestContextService, ConfigService],
      },
    ],
  })
    .overrideGuard(BearerAuthGuard).useValue(mockResidentBearerGuard)
    .compile();

  const requestContextService = moduleRef.get(RequestContextService);
  const mockMiddleware = new MockAuthMiddleware(requestContextService);

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');

  app.use((req: Request, res: Response, next: NextFunction) => {
    // Exclude resident mark-read endpoint from PM auth middleware
    if (/^\/api\/me\/announcements\//.test(req.path)) return next();
    mockMiddleware.use(req, res as Response, next);
  });

  await app.init();
  return { app, announcementsRepo, propRepo, auditMock };
}

export { BROADCAST_ID, DRAFT_BROADCAST };
