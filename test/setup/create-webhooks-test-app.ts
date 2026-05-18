import 'reflect-metadata';
import { vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ContextModule } from '@/context/context.module';
import { WebhooksController } from '@/webhooks/webhooks.controller';
import { WebhooksService } from '@/webhooks/webhooks.service';
import { WebhookEventsRepository } from '@/webhooks/webhook-events.repository';
import { UsersRepository } from '@/users/users.repository';
import { NotificationsRepository } from '@/notifications/notifications.repository';
import { TwilioSignatureGuard } from '@/webhooks/guards/twilio-signature.guard';
import { ResendSignatureGuard } from '@/webhooks/guards/resend-signature.guard';

// Patch paramtypes — esbuild doesn't emit design:paramtypes
Reflect.defineMetadata('design:paramtypes', [WebhooksService], WebhooksController);
Reflect.defineMetadata('design:paramtypes', [WebhookEventsRepository, UsersRepository, NotificationsRepository], WebhooksService);

const alwaysAllow = { canActivate: () => true };
const alwaysReject = {
  canActivate() { throw new UnauthorizedException('Invalid signature'); },
};

export function makeWebhookEventsRepo(isProcessed = false) {
  return {
    isProcessed: vi.fn().mockResolvedValue(isProcessed),
    record: vi.fn().mockResolvedValue(undefined),
  };
}

export type WebhooksTestApp = {
  app: INestApplication;
  eventsRepo: ReturnType<typeof makeWebhookEventsRepo>;
  usersRepo: { findUserIdsByPhone: ReturnType<typeof vi.fn> };
  notifRepo: { upsertSmsConsent: ReturnType<typeof vi.fn> };
};

export async function createWebhooksTestApp(opts: {
  guardsPass?: boolean;
  isProcessed?: boolean;
} = {}): Promise<WebhooksTestApp> {
  const { guardsPass = true, isProcessed = false } = opts;
  const eventsRepo = makeWebhookEventsRepo(isProcessed);
  const usersRepo = { findUserIdsByPhone: vi.fn().mockResolvedValue([]) };
  const notifRepo = { upsertSmsConsent: vi.fn().mockResolvedValue(undefined) };

  const guardOverride = guardsPass ? alwaysAllow : alwaysReject;

  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), ContextModule],
    controllers: [WebhooksController],
    providers: [
      { provide: WebhookEventsRepository, useValue: eventsRepo },
      { provide: UsersRepository, useValue: usersRepo },
      { provide: NotificationsRepository, useValue: notifRepo },
      WebhooksService,
    ],
  })
    .overrideGuard(TwilioSignatureGuard).useValue(guardOverride)
    .overrideGuard(ResendSignatureGuard).useValue(guardOverride)
    .compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();

  return { app, eventsRepo, usersRepo, notifRepo };
}
