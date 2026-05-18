import 'reflect-metadata';
import { vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import type { INestApplication, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { ContextModule } from '@/context/context.module';
import { BearerAuthGuard } from '@/common/guards/bearer-auth.guard';
import { ResidentGuard } from '@/me/guards/resident.guard';
import { DeviceTokensController } from '@/notifications/device-tokens.controller';
import { DeviceTokensService } from '@/notifications/device-tokens.service';
import { DeviceTokensRepository } from '@/notifications/device-tokens.repository';
import { AuditService } from '@/audit/audit.service';
import type { Env } from '@/config/env';
import { TOKENS, testUser } from './fixtures';

// Patch paramtypes — esbuild doesn't emit design:paramtypes
Reflect.defineMetadata('design:paramtypes', [DeviceTokensService], DeviceTokensController);
Reflect.defineMetadata('design:paramtypes', [DeviceTokensRepository, AuditService, ConfigService], DeviceTokensService);

const mockBearerAuthGuard = {
  canActivate(execCtx: ExecutionContext): boolean {
    const req = execCtx.switchToHttp().getRequest<Request & { bearerUser?: typeof testUser }>();
    const token = req.headers.authorization?.slice(7);
    if (token === TOKENS.bearer) {
      req.bearerUser = testUser;
      return true;
    }
    throw new UnauthorizedException('Missing Bearer token');
  },
};

const mockResidentGuard = {
  canActivate(execCtx: ExecutionContext): boolean {
    const req = execCtx.switchToHttp().getRequest<Request & { bearerUser?: typeof testUser }>();
    if (!req.bearerUser) throw new UnauthorizedException('Bearer token required');
    return true;
  },
};

export function makeDeviceTokensRepo() {
  return {
    upsert: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    findByUser: vi.fn().mockResolvedValue([]),
  };
}

export type DeviceTokensTestApp = {
  app: INestApplication;
  tokenRepo: ReturnType<typeof makeDeviceTokensRepo>;
  auditMock: { log: ReturnType<typeof vi.fn>; logDirect: ReturnType<typeof vi.fn> };
};

export async function createDeviceTokensTestApp(): Promise<DeviceTokensTestApp> {
  const tokenRepo = makeDeviceTokensRepo();
  const auditMock = {
    log: vi.fn().mockResolvedValue(undefined),
    logDirect: vi.fn().mockResolvedValue(undefined),
  };

  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), ContextModule],
    controllers: [DeviceTokensController],
    providers: [
      { provide: DeviceTokensRepository, useValue: tokenRepo },
      { provide: AuditService, useValue: auditMock },
      {
        provide: DeviceTokensService,
        useFactory: (repo: DeviceTokensRepository, audit: AuditService) => {
          // No-Redis config so rate limiter is null in tests
          const noRedisConfig = { get: (_key: string) => undefined } as unknown as ConfigService<Env>;
          return new DeviceTokensService(repo, audit, noRedisConfig);
        },
        inject: [DeviceTokensRepository, AuditService],
      },
    ],
  })
    .overrideGuard(BearerAuthGuard).useValue(mockBearerAuthGuard)
    .overrideGuard(ResidentGuard).useValue(mockResidentGuard)
    .compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();

  return { app, tokenRepo, auditMock };
}
