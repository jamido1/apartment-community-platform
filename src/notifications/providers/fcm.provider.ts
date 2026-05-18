import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as admin from 'firebase-admin';
import type { Env } from '@/config/env';
import type { INotificationProvider, NotificationPayload, NotificationResult } from './notification-provider.interface';

@Injectable()
export class FcmProvider implements INotificationProvider {
  private readonly logger = new Logger(FcmProvider.name);
  private readonly app: admin.app.App | null = null;

  constructor(config: ConfigService<Env>) {
    const projectId = config.get('FIREBASE_PROJECT_ID', { infer: true });
    const clientEmail = config.get('FIREBASE_CLIENT_EMAIL', { infer: true });
    const privateKey = config.get('FIREBASE_PRIVATE_KEY', { infer: true });

    if (projectId && clientEmail && privateKey) {
      // Avoid re-initialising if the app already exists (e.g. in test environment)
      const appName = 'apartment-community';
      try {
        this.app = admin.app(appName);
      } catch {
        this.app = admin.initializeApp(
          {
            credential: admin.credential.cert({
              projectId,
              clientEmail,
              privateKey: privateKey.replace(/\\n/g, '\n'),
            }),
          },
          appName,
        );
      }
    }
  }

  async send(payload: NotificationPayload): Promise<NotificationResult> {
    if (!this.app) {
      this.logger.warn('FCM not configured — push notification skipped');
      return { error: 'FCM not configured' };
    }

    try {
      const messageId = await admin.messaging(this.app).send({
        token: payload.recipient,
        notification: { title: payload.title, body: payload.body },
        data: payload.data,
      });
      return { providerMessageId: messageId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error({ err, token: payload.recipient }, 'FCM send failed');
      return { error: msg };
    }
  }
}
