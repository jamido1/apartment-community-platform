import { Injectable, Logger } from '@nestjs/common';
import { NotificationsRepository } from '@/notifications/notifications.repository';
import { UsersRepository } from '@/users/users.repository';
import { WebhookEventsRepository } from './webhook-events.repository';
import type { ResendEventPayload, TwilioInboundPayload, TwilioStatusPayload } from './dto/webhook.dto';

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    private readonly events: WebhookEventsRepository,
    private readonly users: UsersRepository,
    private readonly notifications: NotificationsRepository,
  ) {}

  async handleTwilioStatus(payload: TwilioStatusPayload): Promise<{ ok: boolean }> {
    const externalId = payload['MessageSid'];
    if (!externalId) return { ok: true };

    if (await this.events.isProcessed(`twilio:${externalId}`)) {
      return { ok: true };
    }

    await this.events.record({
      externalId: `twilio:${externalId}`,
      source: 'twilio',
      eventType: 'message.status',
      payload,
    });

    return { ok: true };
  }

  /**
   * Handles inbound SMS from Twilio (e.g. STOP/START keywords).
   * STOP revokes SMS consent globally for the user's phone number.
   */
  async handleTwilioInbound(payload: TwilioInboundPayload): Promise<{ ok: boolean }> {
    const messageSid = payload['MessageSid'];
    const body = (payload['Body'] ?? '').trim().toUpperCase();
    const from = payload['From'] ?? '';

    if (!messageSid) return { ok: true };
    if (await this.events.isProcessed(`twilio-inbound:${messageSid}`)) {
      return { ok: true };
    }

    await this.events.record({
      externalId: `twilio-inbound:${messageSid}`,
      source: 'twilio',
      eventType: 'message.inbound',
      payload,
    });

    if (body === 'STOP' || body === 'STOPALL' || body === 'UNSUBSCRIBE' || body === 'CANCEL' || body === 'END' || body === 'QUIT') {
      await this.revokeSmsConsentByPhone(from);
    } else if (body === 'START' || body === 'UNSTOP' || body === 'YES') {
      await this.grantSmsConsentByPhone(from);
    }

    return { ok: true };
  }

  async handleResendEvent(svixId: string, payload: ResendEventPayload): Promise<{ ok: boolean }> {
    if (await this.events.isProcessed(`resend:${svixId}`)) {
      return { ok: true };
    }

    await this.events.record({
      externalId: `resend:${svixId}`,
      source: 'resend',
      eventType: payload.type ?? 'unknown',
      payload: payload as Record<string, unknown>,
    });

    return { ok: true };
  }

  private async revokeSmsConsentByPhone(phone: string): Promise<void> {
    this.logger.log({ phone }, 'SMS STOP received - revoking consent');
    const userIds = await this.users.findUserIdsByPhone(phone);
    if (userIds.length === 0) return;

    await Promise.all(
      userIds.map((userId) => this.notifications.upsertSmsConsent(userId, false, 'twilio_stop')),
    );
  }

  private async grantSmsConsentByPhone(phone: string): Promise<void> {
    this.logger.log({ phone }, 'SMS START received - granting consent');
    const userIds = await this.users.findUserIdsByPhone(phone);
    if (userIds.length === 0) return;

    await Promise.all(
      userIds.map((userId) => this.notifications.upsertSmsConsent(userId, true, 'twilio_start')),
    );
  }
}
