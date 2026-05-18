import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Twilio from 'twilio';
import type { Env } from '@/config/env';
import type { INotificationProvider, NotificationPayload, NotificationResult } from './notification-provider.interface';

@Injectable()
export class SmsProvider implements INotificationProvider {
  private readonly logger = new Logger(SmsProvider.name);
  private readonly client: ReturnType<typeof Twilio> | null = null;
  private readonly messagingServiceSid: string | null = null;
  private readonly fromNumber: string | null = null;

  constructor(config: ConfigService<Env>) {
    const accountSid = config.get('TWILIO_ACCOUNT_SID', { infer: true });
    const authToken = config.get('TWILIO_AUTH_TOKEN', { infer: true });

    if (accountSid && authToken) {
      this.client = Twilio(accountSid, authToken);
      this.messagingServiceSid = config.get('TWILIO_MESSAGING_SERVICE_SID', { infer: true }) ?? null;
      this.fromNumber = config.get('TWILIO_PHONE_NUMBER', { infer: true }) ?? null;
    }
  }

  async send(payload: NotificationPayload): Promise<NotificationResult> {
    if (!this.client) {
      this.logger.warn('Twilio not configured — SMS skipped');
      return { error: 'Twilio not configured' };
    }

    const body = `${payload.title}\n${payload.body}`;
    try {
      const message = await this.client.messages.create({
        body,
        to: payload.recipient,
        ...(this.messagingServiceSid
          ? { messagingServiceSid: this.messagingServiceSid }
          : { from: this.fromNumber! }),
      });
      return { providerMessageId: message.sid };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error({ err, to: payload.recipient }, 'Twilio SMS send failed');
      return { error: msg };
    }
  }
}
