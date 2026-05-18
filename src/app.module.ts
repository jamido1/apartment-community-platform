import { randomUUID } from 'crypto';
import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv } from '@/config/env';
import { ContextModule } from '@/context/context.module';
import { DatabaseModule } from '@/db/database.module';
import { AuthModule } from '@/auth/auth.module';
import { AuthMiddleware } from '@/auth/auth.middleware';
import { HealthModule } from '@/health/health.module';
import { LoggingInterceptor } from '@/common/interceptors/logging.interceptor';
import { SentryExceptionFilter } from '@/sentry/sentry.filter';
import { AuditModule } from '@/audit/audit.module';
import { OrganizationsModule } from '@/organizations/organizations.module';
import { PropertiesModule } from '@/properties/properties.module';
import { InvitationsModule } from '@/invitations/invitations.module';
import { SignupModule } from '@/signup/signup.module';
import { ResidentsModule } from '@/residents/residents.module';
import { MeModule } from '@/me/me.module';
import { JobsModule } from '@/jobs/jobs.module';
import { NotificationsModule } from '@/notifications/notifications.module';
import { WebhooksModule } from '@/webhooks/webhooks.module';
import { AnnouncementsModule } from '@/announcements/announcements.module';
import { MessagingModule } from '@/messaging/messaging.module';
import { MarketplaceModule } from '@/marketplace/marketplace.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),

    LoggerModule.forRoot({
      pinoHttp: {
        // Attach a unique UUID to every request for log correlation
        genReqId: () => randomUUID(),
        level: process.env['NODE_ENV'] === 'production' ? 'info' : 'debug',
        transport:
          process.env['NODE_ENV'] !== 'production'
            ? { target: 'pino-pretty', options: { singleLine: true, colorize: true } }
            : undefined,
        // Minimal request/response serialisation — never log bodies or auth headers.
        serializers: {
          req: (req: { method: string; url: string }) => ({
            method: req.method,
            url: req.url,
          }),
          res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
        },
      },
    }),

    ContextModule,
    DatabaseModule,
    AuthModule,
    HealthModule,
    AuditModule,
    OrganizationsModule,
    PropertiesModule,
    InvitationsModule,
    SignupModule,
    ResidentsModule,
    MeModule,
    JobsModule,
    NotificationsModule,
    WebhooksModule,
    AnnouncementsModule,
    MessagingModule,
    MarketplaceModule,
  ],

  providers: [
    // Enrich every log entry with user_id + org_id after auth middleware has run
    {
      provide: APP_INTERCEPTOR,
      useClass: LoggingInterceptor,
    },

    // Capture unexpected errors in Sentry with tenant context tags
    {
      provide: APP_FILTER,
      useClass: SentryExceptionFilter,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(AuthMiddleware)
      // These routes handle their own auth via guards (no org context required).
      .exclude(
        { path: 'health', method: RequestMethod.GET },
        { path: 'signup/organizations', method: RequestMethod.POST },
        { path: 'invitations/:token/accept', method: RequestMethod.POST },
        { path: 'admin/organizations', method: RequestMethod.POST },
        // Resident self-service — uses BearerAuthGuard, no X-Organization-Id header
        { path: 'me', method: RequestMethod.GET },
        { path: 'me/profile', method: RequestMethod.PATCH },
        { path: 'me/notification-preferences', method: RequestMethod.GET },
        { path: 'me/notification-preferences/:propertyId', method: RequestMethod.PATCH },
        { path: 'me/switch-property', method: RequestMethod.POST },
        { path: 'me/device-tokens', method: RequestMethod.POST },
        { path: 'me/device-tokens', method: RequestMethod.DELETE },
        // Resident read-receipt — uses BearerAuthGuard, no X-Organization-Id header
        { path: 'me/announcements/:broadcastId/read', method: RequestMethod.POST },
        // Resident messaging — uses BearerAuthGuard, no X-Organization-Id header
        { path: 'me/conversations', method: RequestMethod.GET },
        { path: 'me/conversations', method: RequestMethod.POST },
        { path: 'me/conversations/:id', method: RequestMethod.GET },
        { path: 'me/conversations/:id/messages', method: RequestMethod.GET },
        { path: 'me/conversations/:id/messages', method: RequestMethod.POST },
        { path: 'me/messages/:msgId', method: RequestMethod.PATCH },
        { path: 'me/messages/:msgId', method: RequestMethod.DELETE },
        { path: 'me/messages/:msgId/report', method: RequestMethod.POST },
        { path: 'me/reports/:reportId/snapshot', method: RequestMethod.POST },
        { path: 'me/ably-token', method: RequestMethod.POST },
        { path: 'me/attachments/upload-url', method: RequestMethod.POST },
        // Resident marketplace — uses BearerAuthGuard, no X-Organization-Id header
        { path: 'me/marketplace/categories', method: RequestMethod.GET },
        { path: 'me/marketplace/prohibited-items', method: RequestMethod.GET },
        { path: 'me/marketplace/prohibited-items/acknowledge', method: RequestMethod.POST },
        { path: 'me/marketplace/listings', method: RequestMethod.GET },
        { path: 'me/marketplace/listings', method: RequestMethod.POST },
        { path: 'me/marketplace/listings/:id', method: RequestMethod.GET },
        { path: 'me/marketplace/listings/:id', method: RequestMethod.PATCH },
        { path: 'me/marketplace/listings/:id', method: RequestMethod.DELETE },
        { path: 'me/marketplace/listings/:id/images', method: RequestMethod.POST },
        { path: 'me/marketplace/listings/:id/report', method: RequestMethod.POST },
        { path: 'me/marketplace/listings/:id/transactions', method: RequestMethod.POST },
        { path: 'me/marketplace/transactions', method: RequestMethod.GET },
        { path: 'me/marketplace/transactions/:transactionId', method: RequestMethod.PATCH },
        { path: 'me/marketplace/transactions/:transactionId/ratings', method: RequestMethod.POST },
        { path: 'me/marketplace/users/:userId/rating-stats', method: RequestMethod.GET },
        // Resident invitation accept — token-based, auth optional
        { path: 'resident-invitations/:token/accept', method: RequestMethod.POST },
        // Webhooks — authenticated by their own signature guards, not Clerk
        { path: 'webhooks/twilio/status', method: RequestMethod.POST },
        { path: 'webhooks/twilio/inbound', method: RequestMethod.POST },
        { path: 'webhooks/resend', method: RequestMethod.POST },
      )
      .forRoutes('*');
  }
}
