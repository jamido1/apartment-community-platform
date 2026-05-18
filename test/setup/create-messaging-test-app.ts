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
import { MessagingController } from '@/messaging/messaging.controller';
import { PmMessagingController } from '@/messaging/pm-messaging.controller';
import { ConversationsService } from '@/messaging/conversations.service';
import { MessagingService } from '@/messaging/messaging.service';
import { ModerationService } from '@/messaging/moderation.service';
import { MessagingRepository } from '@/messaging/messaging.repository';
import { AblyService } from '@/messaging/ably.service';
import { MockAuthMiddleware, mockBearerAuthGuard } from './mock-auth';
import { TEST_ORG_ID, TEST_USER_ID, TEST_PROP_ID, testUser } from './fixtures';

// esbuild doesn't emit design:paramtypes — patch manually
Reflect.defineMetadata('design:paramtypes', [ConversationsService, MessagingService, ModerationService], MessagingController);
Reflect.defineMetadata('design:paramtypes', [ConversationsService, MessagingService, ModerationService], PmMessagingController);
Reflect.defineMetadata('design:paramtypes', [Reflector, RequestContextService], OrgRoleGuard);

function mockVoid() { return vi.fn().mockResolvedValue(undefined); }

export const TEST_CONV_ID = '00000000-0000-0000-0000-000000000100';
export const TEST_MSG_ID  = '00000000-0000-0000-0000-000000000101';
export const TEST_REPORT_ID = '00000000-0000-0000-0000-000000000102';

export const testConversation = {
  id: TEST_CONV_ID,
  organizationId: TEST_ORG_ID,
  propertyId: TEST_PROP_ID,
  type: 'pm_resident',
  subject: null,
  lastMessageAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date(),
};

export const testMessage = {
  id: TEST_MSG_ID,
  conversationId: TEST_CONV_ID,
  organizationId: TEST_ORG_ID,
  propertyId: TEST_PROP_ID,
  senderUserId: TEST_USER_ID,
  body: 'Hello',
  attachmentUrl: null,
  editedAt: null,
  deletedAt: null,
  createdAt: new Date(),
};

export const testReport = {
  id: TEST_REPORT_ID,
  messageId: TEST_MSG_ID,
  conversationId: TEST_CONV_ID,
  organizationId: TEST_ORG_ID,
  propertyId: TEST_PROP_ID,
  reporterUserId: TEST_USER_ID,
  reason: 'Inappropriate content',
  status: 'pending',
  reviewedByUserId: null,
  reviewedAt: null,
  createdAt: new Date(),
};

function makeMessagingRepo() {
  return {
    createConversation: vi.fn(),
    findConversationById: vi.fn(),
    listConversationsForResident: vi.fn().mockResolvedValue([]),
    listConversationsForPm: vi.fn().mockResolvedValue([]),
    findParticipant: vi.fn(),
    listParticipants: vi.fn().mockResolvedValue([]),
    updateLastRead: mockVoid(),
    createMessage: vi.fn(),
    editMessage: vi.fn(),
    softDeleteMessage: vi.fn(),
    findMessageById: vi.fn(),
    listMessages: vi.fn().mockResolvedValue([]),
    findMessagesByIds: vi.fn().mockResolvedValue([]),
    createReport: vi.fn(),
    findReportById: vi.fn(),
    listReports: vi.fn().mockResolvedValue([]),
    updateReportStatus: vi.fn(),
    createSnapshot: vi.fn(),
    findSnapshotByReportId: vi.fn(),
    countPmRepliesSince: vi.fn().mockResolvedValue(0),
    createAutoReply: mockVoid(),
  };
}

function makeAblyMock() {
  return {
    residentTokenRequest: vi.fn().mockResolvedValue({ keyName: 'test.key', ttl: 3600000, nonce: 'n', timestamp: Date.now(), capability: '{}', mac: 'm' }),
    pmTokenRequest: vi.fn().mockResolvedValue({ keyName: 'test.key', ttl: 3600000, nonce: 'n', timestamp: Date.now(), capability: '{}', mac: 'm' }),
    publishToConversation: vi.fn(),
    publishToUserInbox: vi.fn(),
    publishToPmInbox: vi.fn(),
  };
}

export type MessagingTestApp = {
  app: INestApplication;
  messagingRepo: ReturnType<typeof makeMessagingRepo>;
  auditMock: { log: ReturnType<typeof vi.fn>; logDirect: ReturnType<typeof vi.fn> };
  ablyMock: ReturnType<typeof makeAblyMock>;
};

export async function createMessagingTestApp(): Promise<MessagingTestApp> {
  const messagingRepo = makeMessagingRepo();
  const auditMock = { log: mockVoid(), logDirect: mockVoid() };
  const ablyMock = makeAblyMock();
  const configMock = { get: vi.fn().mockReturnValue(undefined) };

  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), ContextModule],
    controllers: [MessagingController, PmMessagingController],
    providers: [
      { provide: MessagingRepository, useValue: messagingRepo },
      { provide: AuditService, useValue: auditMock },
      { provide: AblyService, useValue: ablyMock },
      { provide: ConfigService, useValue: configMock },
      { provide: Reflector, useValue: new Reflector() },
      {
        provide: ConversationsService,
        useFactory: (repo: MessagingRepository, audit: AuditService, ctx: RequestContextService, ably: AblyService, config: ConfigService) =>
          new ConversationsService(repo, audit, ctx, ably, config),
        inject: [MessagingRepository, AuditService, RequestContextService, AblyService, ConfigService],
      },
      {
        provide: MessagingService,
        useFactory: (repo: MessagingRepository, ctx: RequestContextService, ably: AblyService, config: ConfigService) =>
          new MessagingService(repo, ctx, ably, config),
        inject: [MessagingRepository, RequestContextService, AblyService, ConfigService],
      },
      {
        provide: ModerationService,
        useFactory: (repo: MessagingRepository, audit: AuditService, ctx: RequestContextService) =>
          new ModerationService(repo, audit, ctx),
        inject: [MessagingRepository, AuditService, RequestContextService],
      },
      OrgRoleGuard,
    ],
  })
    .overrideGuard(BearerAuthGuard).useValue({
      canActivate(execCtx: import('@nestjs/common').ExecutionContext): boolean {
        const req = execCtx.switchToHttp().getRequest<Request & { bearerUser?: typeof testUser; bearerOrgId?: string }>();
        const token = req.headers.authorization?.slice(7);
        if (token === 'test-bearer-token' || token === 'test-owner-token' || token === 'test-staff-token') {
          req.bearerUser = testUser;
          req.bearerOrgId = TEST_ORG_ID;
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

  // Resident messaging routes — BearerAuthGuard only, skip org middleware
  const residentPaths = [
    /^\/api\/me\/conversations/,
    /^\/api\/me\/messages\//,
    /^\/api\/me\/reports\//,
    /^\/api\/me\/ably-token/,
    /^\/api\/me\/attachments\//,
    /^\/api\/ably-token/,
  ];

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (residentPaths.some((p) => p.test(req.path))) return next();
    mockMiddleware.use(req, res as Response, next);
  });

  await app.init();
  return { app, messagingRepo, auditMock, ablyMock };
}
