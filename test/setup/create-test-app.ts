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
import { OrganizationsController } from '@/organizations/organizations.controller';
import { OrganizationsService } from '@/organizations/organizations.service';
import { OrganizationsRepository } from '@/organizations/organizations.repository';
import { PropertiesController } from '@/properties/properties.controller';
import { PropertiesService } from '@/properties/properties.service';
import { PropertiesRepository } from '@/properties/properties.repository';
import { InvitationsController } from '@/invitations/invitations.controller';
import { InvitationsService } from '@/invitations/invitations.service';
import { InvitationsRepository } from '@/invitations/invitations.repository';
import { SignupController } from '@/signup/signup.controller';
import { SignupService } from '@/signup/signup.service';
import { SignupRepository } from '@/signup/signup.repository';
import { UsersRepository } from '@/users/users.repository';
import { OrgRoleGuard } from '@/common/guards/org-role.guard';
import { BearerAuthGuard } from '@/common/guards/bearer-auth.guard';
import { SystemOwnerGuard } from '@/common/guards/system-owner.guard';
import { MockAuthMiddleware, mockBearerAuthGuard, mockSystemOwnerGuard } from './mock-auth';

// esbuild (Vitest's default transformer) does not emit emitDecoratorMetadata.
// Manually patch design:paramtypes so NestJS DI can inject into controllers and guards.
Reflect.defineMetadata('design:paramtypes', [OrganizationsService], OrganizationsController);
Reflect.defineMetadata('design:paramtypes', [PropertiesService], PropertiesController);
Reflect.defineMetadata('design:paramtypes', [InvitationsService], InvitationsController);
Reflect.defineMetadata('design:paramtypes', [SignupService], SignupController);
Reflect.defineMetadata('design:paramtypes', [Reflector, RequestContextService], OrgRoleGuard);

function mockVoid() {
  return vi.fn().mockResolvedValue(undefined);
}

function makeOrgRepo() {
  return {
    findCurrent: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    findMembership: vi.fn(),
    listTeam: vi.fn(),
    listTeamWithAssignments: vi.fn(),
    upsertMembership: vi.fn(),
    removeMembership: mockVoid(),
    replacePropertyAssignments: mockVoid(),
    findBySlug: vi.fn(),
    findByDomain: vi.fn(),
    transferOwnership: mockVoid(),
  };
}

function makePropRepo() {
  return {
    findAll: vi.fn(),
    findById: vi.fn(),
    hasAccess: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: mockVoid(),
    createUnit: vi.fn(),
    bulkCreateUnits: vi.fn(),
    incrementUnitCount: mockVoid(),
  };
}

function makeInvRepo() {
  return {
    create: vi.fn(),
    findByToken: vi.fn(),
    findById: vi.fn(),
    updateStatus: mockVoid(),
    acceptTransaction: mockVoid(),
  };
}

function makeSignupRepo() {
  return {
    findOrgsByDomain: vi.fn(),
    findOrgBySlug: vi.fn(),
    createOrgWithOwner: vi.fn(),
  };
}

function makeUsersRepo() {
  return {
    findUserByClerkId: vi.fn(),
    findUserIdsByPhone: vi.fn().mockResolvedValue([]),
  };
}

function makeAuditMock() {
  return {
    log: mockVoid(),
    logDirect: mockVoid(),
  };
}

export type TestRepos = {
  orgRepo: ReturnType<typeof makeOrgRepo>;
  propRepo: ReturnType<typeof makePropRepo>;
  invRepo: ReturnType<typeof makeInvRepo>;
  signupRepo: ReturnType<typeof makeSignupRepo>;
  usersRepo: ReturnType<typeof makeUsersRepo>;
  auditMock: ReturnType<typeof makeAuditMock>;
};

export type TestApp = { app: INestApplication } & TestRepos;

export async function createTestApp(): Promise<TestApp> {
  const orgRepo = makeOrgRepo();
  const propRepo = makePropRepo();
  const invRepo = makeInvRepo();
  const signupRepo = makeSignupRepo();
  const usersRepo = makeUsersRepo();
  const auditMock = makeAuditMock();

  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      ContextModule,
    ],
    controllers: [
      OrganizationsController,
      PropertiesController,
      InvitationsController,
      SignupController,
    ],
    providers: [
      { provide: OrganizationsRepository, useValue: orgRepo },
      { provide: PropertiesRepository, useValue: propRepo },
      { provide: InvitationsRepository, useValue: invRepo },
      { provide: SignupRepository, useValue: signupRepo },
      { provide: UsersRepository, useValue: usersRepo },
      { provide: AuditService, useValue: auditMock },
      { provide: Reflector, useValue: new Reflector() },
      {
        provide: OrganizationsService,
        useFactory: (repo: OrganizationsRepository, audit: AuditService, ctx: RequestContextService) =>
          new OrganizationsService(repo, audit, ctx),
        inject: [OrganizationsRepository, AuditService, RequestContextService],
      },
      {
        provide: PropertiesService,
        useFactory: (repo: PropertiesRepository, audit: AuditService, ctx: RequestContextService) =>
          new PropertiesService(repo, audit, ctx),
        inject: [PropertiesRepository, AuditService, RequestContextService],
      },
      {
        provide: InvitationsService,
        useFactory: (
          repo: InvitationsRepository,
          uRepo: UsersRepository,
          audit: AuditService,
          ctx: RequestContextService,
          oRepo: OrganizationsRepository,
          config: ConfigService,
        ) => new InvitationsService(repo, uRepo, audit, ctx, oRepo as never, config),
        inject: [InvitationsRepository, UsersRepository, AuditService, RequestContextService, OrganizationsRepository, ConfigService],
      },
      {
        provide: SignupService,
        useFactory: (repo: SignupRepository, uRepo: UsersRepository, audit: AuditService) =>
          new SignupService(repo, uRepo, audit),
        inject: [SignupRepository, UsersRepository, AuditService],
      },
      OrgRoleGuard,
    ],
  })
    .overrideGuard(BearerAuthGuard).useValue(mockBearerAuthGuard)
    .overrideGuard(SystemOwnerGuard).useValue(mockSystemOwnerGuard)
    .compile();

  const requestContextService = moduleRef.get(RequestContextService);
  const mockMiddleware = new MockAuthMiddleware(requestContextService);

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');

  // Apply MockAuthMiddleware to all org-scoped routes.
  // Routes handled by BearerAuthGuard or SystemOwnerGuard are excluded.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const { path, method } = req;
    const isExcluded =
      (method === 'GET' && path === '/api/health') ||
      (method === 'POST' && path === '/api/signup/organizations') ||
      (method === 'POST' && /^\/api\/invitations\/[^/]+\/accept$/.test(path)) ||
      (method === 'POST' && path === '/api/admin/organizations');

    if (isExcluded) return next();
    mockMiddleware.use(req, res as Response, next);
  });

  await app.init();

  return { app, orgRepo, propRepo, invRepo, signupRepo, usersRepo, auditMock };
}
