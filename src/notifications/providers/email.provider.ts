import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import type { Env } from '@/config/env';
import type { INotificationProvider, NotificationPayload, NotificationResult } from './notification-provider.interface';

@Injectable()
export class EmailProvider implements INotificationProvider {
  private readonly logger = new Logger(EmailProvider.name);
  private readonly resend: Resend | null = null;
  private readonly fromAddress: string;

  constructor(config: ConfigService<Env>) {
    const apiKey = config.get('RESEND_API_KEY', { infer: true });
    if (apiKey) {
      this.resend = new Resend(apiKey);
    }
    this.fromAddress = config.get('RESEND_FROM_ADDRESS', { infer: true }) ?? 'noreply@example.com';
  }

  async send(payload: NotificationPayload): Promise<NotificationResult> {
    if (!this.resend) {
      this.logger.warn('Resend not configured — email notification skipped');
      return { error: 'Resend not configured' };
    }

    try {
      const result = await this.resend.emails.send({
        from: this.fromAddress,
        to: payload.recipient,
        subject: payload.title,
        text: payload.body,
      });
      return { providerMessageId: result.data?.id };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error({ err, to: payload.recipient }, 'Resend email send failed');
      return { error: msg };
    }
  }
}
