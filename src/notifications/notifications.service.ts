import { Injectable, Logger } from '@nestjs/common';
import { FcmProvider } from './providers/fcm.provider';
import { SmsProvider } from './providers/sms.provider';
import { EmailProvider } from './providers/email.provider';
import { InAppProvider } from './providers/in-app.provider';
import { NotificationsRepository } from './notifications.repository';
import type { SendNotificationDto } from './dto/notification.dto';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly repo: NotificationsRepository,
    private readonly fcm: FcmProvider,
    private readonly sms: SmsProvider,
    private readonly email: EmailProvider,
    private readonly inApp: InAppProvider,
  ) {}

  /**
   * Sends a single notification on a given channel and records the delivery outcome.
   * Called by the NotificationDeliverJob per recipient per channel.
   */
  async sendAndRecord(dto: SendNotificationDto): Promise<void> {
    // Create the delivery record in pending state first
    const delivery = await this.repo.createDelivery({
      organizationId: dto.organizationId,
      userId: dto.userId,
      channel: dto.channel,
      eventType: dto.eventType,
      payload: { title: dto.title, body: dto.body, data: dto.data ?? {} },
      status: 'pending',
      contextType: dto.contextType,
      contextId: dto.contextId,
    });

    // Check quiet hours (skip push+SMS, but not email or in_app)
    if (dto.channel === 'push' || dto.channel === 'sms') {
      const quiet = await this.repo.getQuietHours(dto.userId);
      if (quiet && this.isQuietNow(quiet.startMinute, quiet.endMinute)) {
        this.logger.debug({ userId: dto.userId, channel: dto.channel }, 'Quiet hours active — skipping');
        await this.repo.updateDeliveryStatus(delivery.id, 'skipped', {
          errorMessage: 'quiet_hours',
        });
        return;
      }
    }

    // SMS: check TCPA consent
    if (dto.channel === 'sms') {
      const hasConsent = await this.repo.hasSmsConsent(dto.userId);
      if (!hasConsent) {
        await this.repo.updateDeliveryStatus(delivery.id, 'skipped', {
          errorMessage: 'no_sms_consent',
        });
        return;
      }
    }

    const provider = this.resolveProvider(dto.channel);
    const result = await provider.send({
      title: dto.title,
      body: dto.body,
      recipient: dto.recipient,
      data: dto.data,
    });

    if (result.error) {
      await this.repo.updateDeliveryStatus(delivery.id, 'failed', {
        errorMessage: result.error,
      });
    } else {
      await this.repo.updateDeliveryStatus(delivery.id, 'sent', {
        providerMessageId: result.providerMessageId,
      });
    }
  }

  async recordDelivery(opts: {
    organizationId: string;
    userId: string;
    channel: SendNotificationDto['channel'];
    eventType: string;
    title: string;
    body: string;
    data?: Record<string, string>;
    result: { providerMessageId?: string; error?: string };
    contextType?: string;
    contextId?: string;
  }): Promise<void> {
    const delivery = await this.repo.createDelivery({
      organizationId: opts.organizationId,
      userId: opts.userId,
      channel: opts.channel,
      eventType: opts.eventType,
      payload: { title: opts.title, body: opts.body, data: opts.data ?? {} },
      status: 'pending',
      contextType: opts.contextType,
      contextId: opts.contextId,
    });
    if (opts.result.error) {
      await this.repo.updateDeliveryStatus(delivery.id, 'failed', {
        errorMessage: opts.result.error,
      });
    } else {
      await this.repo.updateDeliveryStatus(delivery.id, 'sent', {
        providerMessageId: opts.result.providerMessageId,
      });
    }
  }

  private resolveProvider(channel: SendNotificationDto['channel']) {
    switch (channel) {
      case 'push':     return this.fcm; // Android/web; iOS is handled via APNS in deliver job
      case 'sms':      return this.sms;
      case 'email':    return this.email;
      case 'in_app':   return this.inApp;
    }
  }

  private isQuietNow(startMinute: number, endMinute: number): boolean {
    const now = new Date();
    const minuteOfDay = now.getUTCHours() * 60 + now.getUTCMinutes();

    // Overnight window: start > end (e.g. 22:00–08:00)
    if (startMinute > endMinute) {
      return minuteOfDay >= startMinute || minuteOfDay < endMinute;
    }
    return minuteOfDay >= startMinute && minuteOfDay < endMinute;
  }
}
