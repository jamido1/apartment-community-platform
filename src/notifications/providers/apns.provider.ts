import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as apn from '@parse/node-apn';
import type { Env } from '@/config/env';
import type { INotificationProvider, NotificationPayload, NotificationResult } from './notification-provider.interface';

@Injectable()
export class ApnsProvider implements INotificationProvider {
  private readonly logger = new Logger(ApnsProvider.name);
  private readonly provider: apn.Provider | null = null;

  private readonly topic: string;

  constructor(config: ConfigService<Env>) {
    const keyId = config.get('APNS_KEY_ID', { infer: true });
    const teamId = config.get('APNS_TEAM_ID', { infer: true });
    const keyPath = config.get('APNS_PRIVATE_KEY_PATH', { infer: true });
    this.topic = config.get('APNS_TOPIC', { infer: true }) ?? 'com.apartmentcommunity.app';

    if (keyId && teamId && keyPath) {
      this.provider = new apn.Provider({
        token: { key: keyPath, keyId, teamId },
        production: config.get('NODE_ENV', { infer: true }) === 'production',
      });
    }
  }

  async send(payload: NotificationPayload): Promise<NotificationResult> {
    if (!this.provider) {
      this.logger.warn('APNS not configured — push notification skipped');
      return { error: 'APNS not configured' };
    }

    const note = new apn.Notification();
    note.alert = { title: payload.title, body: payload.body };
    note.payload = payload.data ?? {};
    note.topic = this.topic;

    try {
      const result = await this.provider.send(note, payload.recipient);
      if (result.failed.length > 0) {
        const err = result.failed[0]?.error ?? result.failed[0]?.response?.reason ?? 'unknown';
        this.logger.error({ err, token: payload.recipient }, 'APNS send failed');
        return { error: String(err) };
      }
      return { providerMessageId: result.sent[0]?.device };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error({ err }, 'APNS send threw');
      return { error: msg };
    }
  }
}
