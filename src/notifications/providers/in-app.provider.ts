import { Injectable, Logger } from '@nestjs/common';
import type { INotificationProvider, NotificationPayload, NotificationResult } from './notification-provider.interface';

/**
 * In-app notifications are written to notification_deliveries by the repository
 * and surfaced via the /me/notifications endpoint. This provider is a no-op
 * send step — the record creation IS the delivery.
 */
@Injectable()
export class InAppProvider implements INotificationProvider {
  private readonly logger = new Logger(InAppProvider.name);

  async send(_payload: NotificationPayload): Promise<NotificationResult> {
    this.logger.debug('In-app notification delivery logged via repository — no external send needed');
    return { providerMessageId: 'in_app' };
  }
}
