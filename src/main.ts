// Sentry must be initialised before any other imports so that its
// OpenTelemetry instrumentation hooks are registered first.
import * as Sentry from '@sentry/node';

if (process.env['SENTRY_DSN']) {
  Sentry.init({
    dsn: process.env['SENTRY_DSN'],
    environment: process.env['NODE_ENV'] ?? 'development',
    // Sample 10 % of traces in production; capture all in dev/test
    tracesSampleRate: process.env['NODE_ENV'] === 'production' ? 0.1 : 1.0,
  });
}

import helmet from 'helmet';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    // Buffer logs until the pino logger is attached below
    bufferLogs: true,
    // rawBody is required so webhook signature guards can access req.rawBody
    rawBody: true,
  });

  // Replace NestJS default logger with pino
  app.useLogger(app.get(Logger));

  // Security headers — must come before route registration
  app.use(helmet());

  // CORS — allow the configured frontend origins to call the API from a browser.
  // CORS_ORIGINS is a comma-separated list, e.g. http://localhost:3001,https://app.yourdomain.com
  // If unset, cross-origin browser requests are blocked (React Native is unaffected).
  const rawOrigins = process.env['CORS_ORIGINS'];
  app.enableCors({
    origin: rawOrigins ? rawOrigins.split(',').map((o) => o.trim()).filter(Boolean) : false,
    credentials: true,
  });

  // All API routes are prefixed with /api
  app.setGlobalPrefix('api');

  // Swagger UI — disabled in production
  if (process.env['NODE_ENV'] !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Apartment Community Platform API')
      .setDescription('Multi-tenant SaaS backend for property managers and residents')
      .setVersion('1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Clerk session token' },
        'clerk-jwt',
      )
      .addApiKey(
        { type: 'apiKey', name: 'X-Organization-Id', in: 'header', description: 'Active organization UUID' },
        'x-org-id',
      )
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });
  }

  // Inngest — register after app is fully wired so DI is ready
  if (process.env['INNGEST_EVENT_KEY']) {
    const { serve } = await import('inngest/express');
    const { RevokeExpiredResidentsJob } = await import('./jobs/revoke-expired-residents.job');
    const { NotificationFanoutJob } = await import('./notifications/notification-fanout.job');
    const { NotificationDeliverJob } = await import('./notifications/notification-deliver.job');
    const { AnnouncementSendJob } = await import('./announcements/announcement-send.job');
    const { AnnouncementSchedulerJob } = await import('./announcements/announcement-scheduler.job');
    const { AutoReplyJob } = await import('./messaging/jobs/auto-reply.job');
    const { ExpireListingsJob } = await import('./marketplace/jobs/expire-listings.job');
    const {
      initInngestFunctions,
      revokeExpiredResidentsFunction,
      notificationFanoutFunction,
      notificationDeliverFunction,
      announcementSendFunction,
      announcementSchedulerFunction,
      autoReplyFunction,
      expireListingsFunction,
    } = await import('./jobs/inngest.functions');
    const { inngest } = await import('./jobs/inngest.client');
    initInngestFunctions(
      app.get(RevokeExpiredResidentsJob),
      app.get(NotificationFanoutJob),
      app.get(NotificationDeliverJob),
      app.get(AnnouncementSendJob),
      app.get(AnnouncementSchedulerJob),
      app.get(AutoReplyJob),
      app.get(ExpireListingsJob),
    );
    app.use(
      '/api/inngest',
      serve({
        client: inngest,
        functions: [
          revokeExpiredResidentsFunction,
          notificationFanoutFunction,
          notificationDeliverFunction,
          announcementSendFunction,
          announcementSchedulerFunction,
          autoReplyFunction,
          expireListingsFunction,
        ],
      }),
    );
  }

  const port = process.env['PORT'] ?? 3000;
  await app.listen(port);
}

bootstrap();
