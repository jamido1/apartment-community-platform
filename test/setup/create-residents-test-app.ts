import 'reflect-metadata';
import { vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { Env } from '@/config/env';
import { ContextModule } from '@/context/context.module';
import { RequestContextService } from '@/context/request-context.service';
import { AuditService } from '@/audit/audit.service';
import { PropertiesRepository } from '@/properties/properties.repository';
import { ResidentsController } from '@/residents/residents.controller';
import { ResidentsService } from '@/residents/residents.service';
import { ResidentsRepository } from '@/residents/residents.repository';
import { ResidentInvitationsController } from '@/residents/resident-invitations.controller';
import { ResidentInvitationsService } from '@/residents/resident-invitations.service';
import { ResidentInvitationsRepository } from '@/residents/resident-invitations.repository';
import { MeController } from '@/me/me.controller';
import { MeService } from '@/me/me.service';
import { MeRepository } from '@/me/me.repository';
import { OrgRoleGuard } from '@/common/guards/org-role.guard';
import { BearerAuthGuard } from '@/common/guards/bearer-auth.guard';
import { OptionalBearerAuthGuard } from '@/common/guards/optional-bearer-auth.guard';
import { ResidentGuard } from '@/me/guards/resident.guard';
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
Reflect.defineMetadata('design:paramtypes', [ResidentsService, ResidentInvitationsService], ResidentsController);
Reflect.defineMetadata('design:paramtypes', [ResidentInvitationsService], ResidentInvitationsController);
Reflect.defineMetadata('design:paramtypes', [MeService], MeController);
Reflect.defineMetadata('design:paramtypes', [Reflector, RequestContextService], OrgRoleGuard);

function mockVoid() {
  return vi.fn().mockResolvedValue(undefined);
}

export function makeResidentsRepo() {
  return {
    findAll: vi.fn().mockResolvedValue([]),
    findByIdForProperty: vi.fn(),
    createMembership: vi.fn(),
    getMembershipById: vi.fn(),
    markMovedOut: mockVoid(),
    findActiveInvitationForMembership: vi.fn().mockResolvedValue(null),
    linkInvitationToMembership: mockVoid(),
    createResidentInvitation: vi.fn(),
    revokeExpiredGracePeriods: vi.fn(),
  };
}

export function makeResidentInvRepo() {
  return {
    create: vi.fn(),
    findByToken: vi.fn(),
    findById: vi.fn(),
    updateStatus: mockVoid(),
    markSent: mockVoid(),
    findUserByClerkId: vi.fn(),
    acceptTransaction: mockVoid(),
    findMembershipByInvitationId: vi.fn(),
  };
}

export function makeMeRepo() {
  return {
    findProfile: vi.fn().mockResolvedValue(null),
    upsertProfile: vi.fn(),
    findActiveMemberships: vi.fn().mockResolvedValue([]),
    findMembership: vi.fn(),
    getNotificationPreferences: vi.fn(),
    getAllNotificationPreferences: vi.fn().mockResolvedValue([]),
    upsertNotificationPreferences: vi.fn(),
    getPropertyForMembership: vi.fn(),
  };
}

function makePropRepo() {
  return {
    findAll: vi.fn(),
    findById: vi.fn().mockResolvedValue({ id: TEST_PROP_ID, name: 'Maple Court', organizationId: TEST_ORG_ID }),
    hasAccess: vi.fn().mockResolvedValue(true),
    create: vi.fn(),
    update: vi.fn(),
    archive: mockVoid(),
    createUnit: vi.fn(),
    bulkCreateUnits: vi.fn(),
    incrementUnitCount: mockVoid(),
  };
}

// Guard that sets req.bearerUser when TOKENS.bearer or TOKENS.owner token is sent
export const mockBearerAuthGuard = {
  canActivate(execCtx: ExecutionContext): boolean {
    const req = execCtx.switchToHttp().getRequest<Request & { bearerUser?: typeof testUser }>();
    const token = req.headers.authorization?.slice(7);
    if (token === TOKENS.bearer || token === TOKENS.owner) {
      req.bearerUser = testUser;
      return true;
    }
    throw new UnauthorizedException('Missing Bearer token');
  },
};

// Optional version — always allows through, but sets bearerUser when valid token present
export const mockOptionalBearerAuthGuard = {
  canActivate(execCtx: ExecutionContext): boolean {
    const req = execCtx.switchToHttp().getRequest<Request & { bearerUser?: typeof testUser }>();
    const token = req.headers.authorization?.slice(7);
    if (token === TOKENS.bearer || token === TOKENS.owner) {
      req.bearerUser = testUser;
    }
    return true; // always allow — accept endpoint handles the unauthenticated case
  },
};

export type ResidentsTestRepos = {
  residentsRepo: ReturnType<typeof makeResidentsRepo>;
  residentInvRepo: ReturnType<typeof makeResidentInvRepo>;
  meRepo: ReturnType<typeof makeMeRepo>;
  propRepo: ReturnType<typeof makePropRepo>;
  auditMock: { log: ReturnType<typeof vi.fn>; logDirect: ReturnType<typeof vi.fn> };
};

export type ResidentsTestApp = { app: INestApplication } & ResidentsTestRepos;

export async function createResidentsTestApp(): Promise<ResidentsTestApp> {
  const residentsRepo = makeResidentsRepo();
  const residentInvRepo = makeResidentInvRepo();
  const meRepo = makeMeRepo();
  const propRepo = makePropRepo();
  const auditMock = { log: mockVoid(), logDirect: mockVoid() };

  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), ContextModule],
    controllers: [ResidentsController, ResidentInvitationsController, MeController],
    providers: [
      { provide: ResidentsRepository, useValue: residentsRepo },
      { provide: ResidentInvitationsRepository, useValue: residentInvRepo },
      { provide: MeRepository, useValue: meRepo },
      { provide: PropertiesRepository, useValue: propRepo },
      { provide: AuditService, useValue: auditMock },
      { provide: Reflector, useValue: new Reflector() },
      ResidentGuard,
      OrgRoleGuard,
      {
        provide: ResidentsService,
        useFactory: (repo: ResidentsRepository, audit: AuditService, ctx: RequestContextService, pRepo: PropertiesRepository) => {
          // Pass a no-Redis config so checkRateLimit() skips network calls in tests
          const noRedisConfig = { get: (_key: string) => undefined } as unknown as ConfigService<Env>;
          return new ResidentsService(repo, audit, ctx, pRepo, noRedisConfig);
        },
        inject: [ResidentsRepository, AuditService, RequestContextService, PropertiesRepository],
      },
      {
        provide: ResidentInvitationsService,
        useFactory: (iRepo: ResidentInvitationsRepository, rRepo: ResidentsRepository, pRepo: PropertiesRepository, audit: AuditService, ctx: RequestContextService, config: ConfigService) =>
          new ResidentInvitationsService(iRepo, rRepo, pRepo, audit, ctx, config),
        inject: [ResidentInvitationsRepository, ResidentsRepository, PropertiesRepository, AuditService, RequestContextService, ConfigService],
      },
      {
        provide: MeService,
        useFactory: (repo: MeRepository) => new MeService(repo),
        inject: [MeRepository],
      },
    ],
  })
    .overrideGuard(BearerAuthGuard).useValue(mockBearerAuthGuard)
    .overrideGuard(OptionalBearerAuthGuard).useValue(mockOptionalBearerAuthGuard)
    .compile();

  const requestContextService = moduleRef.get(RequestContextService);
  const mockMiddleware = new MockAuthMiddleware(requestContextService);

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');

  app.use((req: Request, res: Response, next: NextFunction) => {
    const { path, method } = req;
    const isExcluded =
      (method === 'POST' && /^\/api\/resident-invitations\/[^/]+\/accept$/.test(path)) ||
      path.startsWith('/api/me');

    if (isExcluded) return next();
    mockMiddleware.use(req, res as Response, next);
  });

  await app.init();
  return { app, residentsRepo, residentInvRepo, meRepo, propRepo, auditMock };
}
